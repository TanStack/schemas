import { describe, expect, it } from 'vitest'
import { env } from 'cloudflare:test'
import { and, eq } from 'drizzle-orm'

import { getDb } from '#/db/index.ts'
import { models } from '#/db/schema.ts'
import { takeIngestEvents } from '#/server/ingest/ingest-signals.ts'
import { pollProviderModels } from '#/server/ingest/poll-models.ts'
import {
  PROBE_PROVIDER_BUDGET,
  PROBE_RUN_GAP_SECONDS,
  PROBE_REQUEST_BUDGET,
  REVERIFY_AFTER_DAYS,
  loadServedProbeFacts,
  planProbes,
  readProbeObservations,
  readStaleProbes,
  recordStaleProbes,
  runProbes,
  servedProbeFacts,
  staleProbeCounts,
} from '#/server/ingest/probe-facts.ts'
import type { SyncDeps } from '#/server/ingest/sync.ts'
import { provider as azure } from '#/server/providers/adapters/azure.ts'
import { provider as groq } from '#/server/providers/adapters/groq.ts'
import type { ChatCompletionsProbe } from '#/server/providers/probes/chat-completions.ts'
import { chatProbeFor } from '#/server/providers/probes/index.ts'
import type { ModelInfo } from '#/server/providers/types.ts'

const KEY = 'gsk_test_0123456789abcdefKEYEND'
const DAY = 86_400
const T0 = 1_795_000_000

const groqProbe = chatProbeFor('groq')!

function pollDeps(now: number): SyncDeps {
  return { db: getDb(env), kv: env.SCHEMA_CACHE, secrets: {}, now: () => now }
}

function poll(now: number, listed: Array<ModelInfo>) {
  return pollProviderModels(pollDeps(now), {
    ...groq,
    listModels: async () => ({ models: listed }),
  })
}

/** A Groq-worded 400 per check; `limit` is the cap the limits check states. */
function groqStub(limit: number, sent: Array<Record<string, unknown>>) {
  return async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string) as Record<string, unknown>
    sent.push(body)
    const message =
      body.max_tokens === 1
        ? `'messages.1' : for 'role:assistant' the following must be satisfied[('messages.1' : property 'reasoning_content' is unsupported)] key=${KEY}`
        : `\`max_tokens\` must be less than or equal to \`${limit}\`, the maximum value for \`max_tokens\` is less than the \`context_window\` for this model`
    return Response.json({ error: { message } }, { status: 400 })
  }
}

function run(now: number, limit: number, sent: Array<Record<string, unknown>>) {
  return runProbes({
    db: getDb(env),
    secrets: { GROQ_API_KEY: KEY },
    now: () => now,
    fetch: groqStub(limit, sent),
    probes: [groqProbe],
  })
}

async function storedMaxOutput(rawId: string) {
  const [row] = await getDb(env)
    .select({ maxOutput: models.maxOutput, factSources: models.factSources })
    .from(models)
    .where(and(eq(models.providerId, 'groq'), eq(models.rawId, rawId)))
  return row!
}

describe('probe cron (#717)', () => {
  it('probes new rows, serves only after two agreeing runs, un-serves on disagreement', async () => {
    const listed: Array<ModelInfo> = [
      { rawId: 'lab/fresh', activity: 'chat' },
      { rawId: 'lab/stated', activity: 'chat', maxOutput: 8192 },
      { rawId: 'lab/embed', activity: 'embeddings' },
    ]
    await poll(T0, listed)

    // Run 1: first appearance. Only the row with an empty fact is probed.
    const sent: Array<Record<string, unknown>> = []
    const first = await run(T0, 65536, sent)
    const limits = sent.filter((body) => body.max_tokens === 10_000_000)
    expect(limits.map((body) => body.model)).toEqual(['lab/fresh'])
    expect(sent.some((body) => body.model === 'lab/embed')).toBe(false)
    expect(first.decided).toBe(sent.length)
    const stored = await readProbeObservations(getDb(env), 'groq', 'lab/fresh')
    expect(stored.every((row) => !row.message.includes(KEY))).toBe(true)
    expect(stored.every((row) => !row.served)).toBe(true)
    // One observation is stored, not served.
    expect(await loadServedProbeFacts(getDb(env), 'groq')).toEqual([])
    // An overlapping invocation a minute later sends nothing: too soon to
    // be a second run.
    const overlap: Array<Record<string, unknown>> = []
    await run(T0 + 60, 65536, overlap)
    expect(overlap).toEqual([])
    await poll(T0 + 120, listed)
    expect((await storedMaxOutput('lab/fresh')).maxOutput).toBeNull()

    // Run 2, a separate run: confirms, so the value is served.
    const confirm: Array<Record<string, unknown>> = []
    await run(T0 + 3_600, 65536, confirm)
    expect(confirm.length).toBeGreaterThan(0)
    const served = await loadServedProbeFacts(getDb(env), 'groq')
    expect(served).toContainEqual({
      provider: 'groq',
      model: 'lab/fresh',
      route: 'openai/v1/chat/completions',
      fact: 'maxOutput',
      value: 65536,
      verifiedAt: new Date((T0 + 3_600) * 1000).toISOString().slice(0, 10),
      sourceUrl: groqProbe.url,
    })
    await poll(T0 + 3_700, listed)
    const filled = await storedMaxOutput('lab/fresh')
    expect(filled.maxOutput).toBe(65536)
    expect(filled.factSources).toMatchObject({
      maxOutput: { derivation: 'probe-verified', sourceUrl: groqProbe.url },
    })
    // Stated value kept; the probe never touched that row.
    expect((await storedMaxOutput('lab/stated')).maxOutput).toBe(8192)

    // Docs win: a listing that states the fact replaces nothing with the probe.
    await poll(T0 + 3_800, [{ ...listed[0]!, maxOutput: 4096 }, listed[1]!])
    expect((await storedMaxOutput('lab/fresh')).maxOutput).toBe(4096)

    // Served facts are not re-probed until the slow cycle.
    const quiet: Array<Record<string, unknown>> = []
    await run(T0 + 7_200, 65536, quiet)
    expect(quiet).toEqual([])

    // Re-verify after REVERIFY_AFTER_DAYS: a disagreeing value un-serves.
    const later = T0 + (REVERIFY_AFTER_DAYS + 1) * DAY
    const reverify: Array<Record<string, unknown>> = []
    const disagree = await run(later, 32768, reverify)
    expect(reverify.some((body) => body.max_tokens === 10_000_000)).toBe(true)
    expect(disagree.disagreed).toBe(1)
    const after = await loadServedProbeFacts(getDb(env), 'groq')
    expect(after.find((fact) => fact.fact === 'maxOutput')).toBeUndefined()

    // Two newer agreeing observations serve the new value.
    await run(later + 3_600, 32768, [])
    const again = await loadServedProbeFacts(getDb(env), 'groq')
    expect(again.find((fact) => fact.fact === 'maxOutput')?.value).toBe(32768)

    // Stale count: served facts older than 90 days, from the table.
    const stale = await staleProbeCounts(
      getDb(env),
      new Date((later + 3_600 + 91 * DAY) * 1000),
    )
    expect(stale.get('groq')).toBe(again.length)
    expect(
      (await staleProbeCounts(getDb(env), new Date(later * 1000))).get('groq'),
    ).toBeUndefined()
    // `/v1/status` reads the row the cron stores, not the observations.
    expect((await readStaleProbes(getDb(env))).get('groq')).toBeUndefined()
    await recordStaleProbes(getDb(env), later + 3_600 + 91 * DAY)
    expect((await readStaleProbes(getDb(env))).get('groq')).toBe(again.length)
  })

  it('reports a failed request, stops the provider, and retries on the next firing', async () => {
    await poll(T0, [
      { rawId: 'lab/a', activity: 'chat' },
      { rawId: 'lab/b', activity: 'chat' },
    ])
    takeIngestEvents()
    const sent: Array<Record<string, unknown>> = []
    const denied = await runProbes({
      db: getDb(env),
      secrets: { GROQ_API_KEY: KEY },
      now: () => T0,
      fetch: async (_url: RequestInfo | URL, init?: RequestInit) => {
        sent.push(JSON.parse(init?.body as string) as Record<string, unknown>)
        return Response.json(
          { error: { message: 'Invalid API Key' } },
          { status: 401 },
        )
      },
      probes: [groqProbe],
    })
    // A key failure is not walked through the backlog: one request, then stop.
    expect(sent).toHaveLength(1)
    expect(denied).toMatchObject({ sent: 1, failed: 1, undecided: 0 })
    expect(denied.backlog).toBeGreaterThan(0)
    expect(takeIngestEvents()).toMatchObject([
      {
        event: 'ingest_failed',
        properties: { job: 'probe', providerId: 'groq' },
      },
    ])
    // The next firing sends the same check again: not parked for a week.
    const retried: Array<Record<string, unknown>> = []
    const next = await run(T0 + PROBE_RUN_GAP_SECONDS, 65536, retried)
    expect(next.failed).toBe(0)
    expect(retried).toContainEqual(sent[0])
  })

  it('skips a missing key and a gateway without sending anything', async () => {
    const sent: Array<Record<string, unknown>> = []
    const fetch = groqStub(1, sent)
    const missing = await runProbes({
      db: getDb(env),
      secrets: {},
      fetch,
      probes: [groqProbe],
    })
    expect(missing.skipped).toEqual([
      { provider: 'groq', reason: 'GROQ_API_KEY is not set' },
    ])
    const gateway = await runProbes({
      db: getDb(env),
      secrets: { LLMGATEWAY_API_KEY: KEY },
      fetch,
      probes: [chatProbeFor('llmgateway')!],
    })
    expect(gateway.skipped[0]?.reason).toMatch(/^gateway/)
    expect(sent).toEqual([])
    expect(missing.sent + gateway.sent).toBe(0)
  })
})

describe('planProbes', () => {
  const probes: Array<ChatCompletionsProbe> = ['a', 'b', 'c', 'd', 'e'].map(
    (provider) => ({
      provider,
      url: `https://${provider}.example/v1/chat/completions`,
      route: 'v1/chat/completions',
      keyEnv: 'K',
      checks: ['limits', 'replay'],
    }),
  )
  const row = (
    providerId: string,
    rawId: string,
    route = 'v1/chat/completions',
  ) => ({
    providerId,
    rawId,
    activity: 'chat' as const,
    capabilities: null,
    schemaEndpointId: route,
    maxOutput: null,
    reasoning: null,
    requestMap: { replayReasoningContent: false },
  })

  it('caps each invocation and each provider, and interleaves providers', () => {
    const rows = probes.flatMap((probe) =>
      Array.from({ length: 10 }, (_, i) => row(probe.provider, `m${i}`)),
    )
    const { planned, backlog } = planProbes(rows, [], probes, T0)
    expect(planned).toHaveLength(PROBE_REQUEST_BUDGET)
    expect(backlog).toBe(50 - PROBE_REQUEST_BUDGET)
    const per = new Map<string, number>()
    for (const p of planned)
      per.set(p.probe.provider, (per.get(p.probe.provider) ?? 0) + 1)
    for (const n of per.values())
      expect(n).toBeLessThanOrEqual(PROBE_PROVIDER_BUDGET)
    // Round robin: the first five are one per provider.
    expect(new Set(planned.slice(0, 5).map((p) => p.probe.provider)).size).toBe(
      5,
    )
  })

  it('binds only the exact route', () => {
    const { planned } = planProbes(
      [row('a', 'm', 'v1/responses')],
      [],
      probes,
      T0,
    )
    expect(planned).toEqual([])
  })

  it('re-verifies the oldest observation first', () => {
    const obs = (rawId: string, observedAt: number, id: number) => ({
      id,
      runId: `r${id}`,
      providerId: 'a',
      rawId,
      route: 'v1/chat/completions',
      fact: 'maxOutput',
      value: null,
      status: 200,
      message: '200: a 2xx states nothing',
      observedAt,
    })
    const { planned } = planProbes(
      [row('a', 'newer'), row('a', 'older'), row('a', 'recent')],
      [
        obs('newer', T0 - 10 * DAY, 1),
        obs('older', T0 - 30 * DAY, 2),
        obs('recent', T0 - DAY, 3),
      ],
      probes,
      T0,
    )
    expect(planned.map((p) => [p.rawId, p.reason])).toEqual([
      ['older', 'reverify'],
      ['newer', 'reverify'],
    ])
  })

  it('retries a failed request on a later firing, after everything else', () => {
    const failed = (observedAt: number) => ({
      id: 1,
      runId: 'r1',
      providerId: 'a',
      rawId: 'failed',
      route: 'v1/chat/completions',
      fact: 'maxOutput',
      value: null,
      status: 429,
      message: '429: rate limit or quota',
      observedAt,
    })
    const rows = [row('a', 'failed'), row('a', 'fresh')]
    const plan = (observedAt: number) =>
      planProbes(rows, [failed(observedAt)], probes, T0).planned.map((p) => [
        p.rawId,
        p.reason,
      ])
    expect(plan(T0 - PROBE_RUN_GAP_SECONDS)).toEqual([
      ['fresh', 'new'],
      ['failed', 'retry'],
    ])
    // The same firing never re-sends it.
    expect(plan(T0 - 60)).toEqual([['fresh', 'new']])
  })

  it('plans the off check for an effort row with no level list (#850)', () => {
    const off: Array<ChatCompletionsProbe> = [
      { ...probes[0]!, mandatoryRule: 'openai', checks: ['off'] },
    ]
    const effort = (rawId: string, reasoning: Record<string, unknown>) => ({
      ...row('a', rawId),
      maxOutput: 1,
      reasoning: { mode: 'effort', ...reasoning },
    })
    const { planned } = planProbes(
      [
        // `mandatory` is stated by the docs; the list alone is missing.
        effort('no-list', { mandatory: true }),
        effort('unstated', { mandatory: null, efforts: ['low'] }),
        effort('complete', { mandatory: true, efforts: ['low'] }),
        // Takes an off value: `none` would be a billed 2xx.
        effort('takes-none', { mandatory: false }),
      ],
      [],
      off,
      T0,
    )
    // One request per row, though the check states two facts.
    expect(planned.map((p) => [p.rawId, p.check, p.reason])).toEqual([
      ['no-list', 'off', 'new'],
      ['unstated', 'off', 'new'],
    ])
  })

  const decided = (
    providerId: string,
    rawId: string,
    observedAt: number,
    id: number,
    value: number,
  ) => ({
    id,
    runId: `run-${id}`,
    providerId,
    rawId,
    route: 'v1/chat/completions',
    fact: 'maxOutput',
    value,
    status: 400,
    message: 'stated',
    observedAt,
  })

  it('plans a confirm before any new backlog', () => {
    const three = probes.slice(0, 3)
    const rows = three.flatMap((probe) =>
      Array.from({ length: 5 }, (_, i) => row(probe.provider, `m${i}`)),
    )
    rows.push(row('c', 'waiting'))
    const { planned } = planProbes(
      rows,
      [decided('c', 'waiting', T0 - PROBE_RUN_GAP_SECONDS, 1, 4096)],
      three,
      T0,
    )
    expect(planned[0]).toMatchObject({
      rawId: 'waiting',
      reason: 'confirm',
      check: 'limits',
    })
  })

  it('serves two agreeing observations only a cron interval apart', () => {
    const close = servedProbeFacts([
      decided('groq', 'm', T0, 1, 4096),
      decided('groq', 'm', T0 + PROBE_RUN_GAP_SECONDS - 1, 2, 4096),
    ])
    expect(close.served).toEqual([])
    const apart = servedProbeFacts([
      decided('groq', 'm', T0, 1, 4096),
      decided('groq', 'm', T0 + PROBE_RUN_GAP_SECONDS, 2, 4096),
    ])
    expect(apart.served).toHaveLength(1)
    expect(apart.servingIds).toEqual(new Set([1, 2]))
  })
})

describe('reasoning efforts from the off check (#850)', () => {
  it('records both facts of one refusal and fills the level list', async () => {
    const rawId = 'lab/effort-no-list'
    const listed: Array<ModelInfo> = [
      {
        rawId,
        activity: 'chat',
        maxOutput: 8192,
        reasoning: { mode: 'effort', mandatory: true },
      },
    ]
    const sent: Array<Record<string, unknown>> = []
    const send = (now: number, list: string) =>
      runProbes({
        db: getDb(env),
        secrets: { GROQ_API_KEY: KEY },
        now: () => now,
        fetch: async (_url, init) => {
          sent.push(JSON.parse(init?.body as string) as Record<string, unknown>)
          return Response.json(
            {
              error: { message: `\`reasoning_effort\` must be one of ${list}` },
            },
            { status: 400 },
          )
        },
        probes: [{ ...groqProbe, checks: ['off'] }],
      })
    const reasoning = async () => {
      const [stored] = await getDb(env)
        .select({ reasoning: models.reasoning, sources: models.factSources })
        .from(models)
        .where(and(eq(models.providerId, 'groq'), eq(models.rawId, rawId)))
      return stored!
    }
    const mine = (bodies: Array<Record<string, unknown>>) =>
      bodies.filter((body) => body.model === rawId)
    const t = T0 + 400 * DAY
    await poll(t, listed)

    expect((await send(t, '`low`, `medium`, or `high`')).disagreed).toBe(0)
    expect(mine(sent)).toHaveLength(1)
    const rows = await readProbeObservations(getDb(env), 'groq', rawId)
    expect(
      Object.fromEntries(rows.map((row) => [row.fact, row.value])),
    ).toEqual({
      'reasoning.efforts': ['low', 'medium', 'high'],
      'reasoning.mandatory': true,
    })
    expect(rows).toHaveLength(2)

    // A second run that lists other levels disagrees: nothing is served.
    const other = await send(t + 3_600, '`low` or `high`')
    expect(other.disagreed).toBe(1)
    const unserved = await loadServedProbeFacts(getDb(env), 'groq')
    expect(
      unserved.filter((fact) => fact.model === rawId).map((fact) => fact.fact),
    ).toEqual(['reasoning.mandatory'])

    // Two agreeing lists serve it, and the poll fills the empty list.
    await send(t + 7_200, '`low` or `high`')
    await poll(t + 7_300, listed)
    const filled = await reasoning()
    expect(filled.reasoning).toEqual({
      mode: 'effort',
      mandatory: true,
      efforts: ['low', 'high'],
    })
    expect(filled.sources).toMatchObject({
      efforts: { derivation: 'probe-verified', sourceUrl: groqProbe.url },
    })
    expect(mine(sent)).toHaveLength(3)
  })
})

function requestUrl(url: RequestInfo | URL): string {
  if (typeof url === 'string') return url
  if (url instanceof URL) return url.href
  return url.url
}

describe('azure probe (#877)', () => {
  const ENDPOINT = 'https://contoso.openai.azure.com/'
  const CHAT = 'https://contoso.openai.azure.com/openai/v1/chat/completions'
  const probe = { ...chatProbeFor('azure')!, checks: ['limits' as const] }

  function limitsBody() {
    return JSON.stringify({
      error: {
        message: 'This model supports at most 16384 completion tokens',
      },
    })
  }

  it('skips a missing endpoint and sends nothing', async () => {
    const sent: Array<string> = []
    const outcome = await runProbes({
      db: getDb(env),
      secrets: {
        AZURE_OPENAI_API_KEY: KEY,
        AZURE_OPENAI_DEPLOYMENTS: 'my-deploy=gpt-4o-mini',
      },
      fetch: (url) => {
        sent.push(requestUrl(url))
        return Promise.resolve(new Response(''))
      },
      probes: [probe],
    })
    expect(outcome.skipped).toEqual([
      { provider: 'azure', reason: 'AZURE_OPENAI_ENDPOINT is not set' },
    ])
    expect(sent).toEqual([])
    expect(outcome.sent).toBe(0)
  })

  it('retries a bearer 401 on the v1 route with api-key', async () => {
    await pollProviderModels(
      { db: getDb(env), kv: env.SCHEMA_CACHE, secrets: {}, now: () => T0 },
      {
        ...azure,
        listModels: async () => ({
          models: [
            {
              rawId: 'gpt-4o',
              activity: 'chat',
              schemaEndpointId: 'chat/completions',
              maxOutput: null,
            },
          ],
        }),
      },
    )
    const headers: Array<string> = []
    const outcome = await runProbes({
      db: getDb(env),
      secrets: {
        AZURE_OPENAI_API_KEY: KEY,
        AZURE_OPENAI_ENDPOINT: ENDPOINT,
        AZURE_OPENAI_DEPLOYMENTS: 'deploy-4o=gpt-4o',
      },
      now: () => T0,
      fetch: (_url, init) => {
        const header = new Headers(init?.headers)
        const authorization = header.get('authorization')
        headers.push(authorization ?? `api-key`)
        if (authorization) {
          return Promise.resolve(new Response('no', { status: 401 }))
        }
        return Promise.resolve(
          new Response(limitsBody(), {
            status: 400,
            headers: { 'content-type': 'application/json' },
          }),
        )
      },
      probes: [probe],
    })
    expect(headers).toEqual([`Bearer ${KEY}`, 'api-key'])
    expect(outcome).toMatchObject({ sent: 2, decided: 1, failed: 0 })
  })

  it('sends the deployment name and serves the catalog rawId', async () => {
    await pollProviderModels(
      { db: getDb(env), kv: env.SCHEMA_CACHE, secrets: {}, now: () => T0 },
      {
        ...azure,
        listModels: async () => ({
          models: [
            {
              rawId: 'gpt-4o-mini',
              activity: 'chat',
              schemaEndpointId: 'chat/completions',
              maxOutput: null,
            },
          ],
        }),
      },
    )
    const sent: Array<{ url: string; model: unknown }> = []
    const probeAt = (now: number) =>
      runProbes({
        db: getDb(env),
        secrets: {
          AZURE_OPENAI_API_KEY: KEY,
          AZURE_OPENAI_ENDPOINT: ENDPOINT,
          AZURE_OPENAI_DEPLOYMENTS: 'my-deploy=gpt-4o-mini',
        },
        now: () => now,
        fetch: (url, init) => {
          const body = JSON.parse(init?.body as string) as Record<
            string,
            unknown
          >
          sent.push({ url: requestUrl(url), model: body.model })
          return Promise.resolve(
            new Response(limitsBody(), {
              status: 400,
              headers: { 'content-type': 'application/json' },
            }),
          )
        },
        probes: [probe],
      })
    const first = await probeAt(T0)
    expect(first.decided).toBe(1)
    expect(sent).toEqual([{ url: CHAT, model: 'my-deploy' }])
    expect(
      (await readProbeObservations(getDb(env), 'azure', 'gpt-4o-mini')).map(
        (row) => row.rawId,
      ),
    ).toContain('gpt-4o-mini')
    await probeAt(T0 + PROBE_RUN_GAP_SECONDS)
    const served = await loadServedProbeFacts(getDb(env), 'azure')
    expect(served).toContainEqual({
      provider: 'azure',
      model: 'gpt-4o-mini',
      route: 'chat/completions',
      fact: 'maxOutput',
      value: 16384,
      verifiedAt: new Date((T0 + PROBE_RUN_GAP_SECONDS) * 1000)
        .toISOString()
        .slice(0, 10),
      sourceUrl: chatProbeFor('azure')!.url,
    })
    await pollProviderModels(
      {
        db: getDb(env),
        kv: env.SCHEMA_CACHE,
        secrets: {},
        now: () => T0 + PROBE_RUN_GAP_SECONDS + 60,
      },
      {
        ...azure,
        listModels: async () => ({
          models: [
            {
              rawId: 'gpt-4o-mini',
              activity: 'chat',
              schemaEndpointId: 'chat/completions',
              maxOutput: null,
            },
          ],
        }),
      },
    )
    const [row] = await getDb(env)
      .select({ maxOutput: models.maxOutput, factSources: models.factSources })
      .from(models)
      .where(
        and(eq(models.providerId, 'azure'), eq(models.rawId, 'gpt-4o-mini')),
      )
    expect(row?.maxOutput).toBe(16384)
    expect(row?.factSources).toMatchObject({
      maxOutput: { derivation: 'probe-verified' },
    })
  })

  it('does not treat a deployment id as the model when the list states none', async () => {
    const sent: Array<string> = []
    const outcome = await runProbes({
      db: getDb(env),
      secrets: { AZURE_OPENAI_API_KEY: KEY, AZURE_OPENAI_ENDPOINT: ENDPOINT },
      fetch: (url, init) => {
        sent.push(`${init?.method ?? 'GET'} ${requestUrl(url)}`)
        return Promise.resolve(Response.json({ data: [{ id: 'gpt-4o-mini' }] }))
      },
      probes: [probe],
    })
    expect(outcome.skipped).toEqual([
      { provider: 'azure', reason: 'deployments list states no model id' },
    ])
    expect(sent.some((line) => line.startsWith('POST'))).toBe(false)
    expect(outcome.sent).toBe(0)
  })
})
