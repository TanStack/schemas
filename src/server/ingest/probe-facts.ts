/**
 * Live probes in the Worker (issue #717). The probe cron picks chat rows of
 * probe-enabled providers, sends one minimal request per check, reads the
 * response with the pure `classifyProbeResponse`, and appends what it saw
 * to `probe_observations`: one row per fact the check can state
 * (`CHECK_FACTS`), so one `off` request is two rows. Nothing else writes
 * that table, and nothing updates or deletes a row.
 *
 * Serving: a value is served only once the two newest decided
 * observations, from separate runs, agree. The models poll reads the
 * served facts (`loadServedProbeFacts`) and fills only empty facts on the
 * exact model and route observed (`withProbedFacts`).
 *
 * A failed request (`probeFailure`: key, billing, quota, timeout, 5xx) is
 * appended too, reported as `ingest_failed`, and retried on a later firing:
 * it is not the provider stating nothing, so it never waits the weekly cycle.
 */
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm'

import type { Db } from '#/db/index.ts'
import { cacheMeta, models, probeObservations } from '#/db/schema.ts'
import {
  azureDeploymentMap,
  azureKeyAttempt,
} from '#/server/providers/probes/azure.ts'
import {
  CHECK_FACTS,
  chatProbeUrl,
  classifyProbeResponse,
  probeBody,
  probeChecks,
  probeFailure,
  redactKey,
  sendProbe,
} from '#/server/providers/probes/chat-completions.ts'
import type {
  ChatCompletionsProbe,
  ProbeCheck,
} from '#/server/providers/probes/chat-completions.ts'
import { chatProbeFor, chatProbes } from '#/server/providers/probes/index.ts'
import {
  probeIsStale,
  sameProbeValue,
} from '#/server/providers/probes/types.ts'
import type {
  ProbedFact,
  ProbeValue,
  ServedProbeFact,
} from '#/server/providers/probes/types.ts'
import { errorMessage } from '#/server/errors.ts'
import { resolveSchemaEndpointId } from '#/server/schema-binding.ts'
import {
  captureIngestEvents,
  ingestFailedEvent,
  noteIngest,
  runIngestScope,
} from './ingest-signals.ts'
import type { Activity } from '#/db/schema.ts'

/** Hourly at :07, its own invocation, after the :00 models poll. */
export const PROBE_CRON = '7 * * * *'
/**
 * One `PROBE_CRON` interval. Two agreeing observations must be at least
 * this far apart (`observed_at` is the firing's scheduled time).
 */
export const PROBE_RUN_GAP_SECONDS = 3_600
/** Hard cap on provider requests per cron invocation (all providers). */
export const PROBE_REQUEST_BUDGET = 12
/** Hard cap on requests to one provider per cron invocation. */
export const PROBE_PROVIDER_BUDGET = 4
/** The slow cycle: a fact whose last attempt is this old is probed again. */
export const REVERIFY_AFTER_DAYS = 7

const MESSAGE_MAX = 1_000
const DAY_SECONDS = 86_400

type Observation = typeof probeObservations.$inferSelect

type ObservationKey = Pick<
  Observation,
  'providerId' | 'rawId' | 'route' | 'fact'
>

function keyOf(row: ObservationKey): string {
  return [row.providerId, row.rawId, row.route, row.fact].join('\u0000')
}

function day(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 10)
}

function newestFirst(a: Observation, b: Observation): number {
  return b.observedAt - a.observedAt || b.id - a.id
}

/**
 * The two observations that decide a fact: the newest decided one and the
 * newest decided one at least `PROBE_RUN_GAP_SECONDS` older. Served when
 * both exist and agree. The gap, not the run id, keeps two overlapping
 * invocations (one moment) from counting as two runs.
 */
function decidingPair(
  history: Array<Observation>,
): [Observation, Observation | undefined] | null {
  const decided = history.filter((row) => row.value !== null).sort(newestFirst)
  const newest = decided[0]
  if (!newest) return null
  return [
    newest,
    decided.find(
      (row) => row.observedAt <= newest.observedAt - PROBE_RUN_GAP_SECONDS,
    ),
  ]
}

function groupByKey(rows: Array<Observation>): Map<string, Array<Observation>> {
  const groups = new Map<string, Array<Observation>>()
  for (const row of rows) {
    const key = keyOf(row)
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return groups
}

/**
 * The facts the catalog serves, and the ids of the observations behind
 * them. A provider no longer on the probe list serves nothing.
 */
export function servedProbeFacts(rows: Array<Observation>): {
  served: Array<ServedProbeFact>
  servingIds: Set<number>
} {
  const served: Array<ServedProbeFact> = []
  const servingIds = new Set<number>()
  for (const history of groupByKey(rows).values()) {
    const pair = decidingPair(history)
    const probe = pair && chatProbeFor(pair[0].providerId)
    if (!pair || !probe || !pair[1]) continue
    const [newest, previous] = pair
    if (!sameProbeValue(newest.value, previous.value)) continue
    const value = newest.value
    if (value === null) continue
    served.push({
      provider: newest.providerId,
      model: newest.rawId,
      route: newest.route,
      fact: newest.fact as ProbedFact,
      value,
      verifiedAt: day(newest.observedAt),
      sourceUrl: probe.url,
    })
    servingIds.add(newest.id).add(previous.id)
  }
  return { served, servingIds }
}

/** One provider's served facts, for the models poll. */
export async function loadServedProbeFacts(
  db: Db,
  providerId: string,
): Promise<Array<ServedProbeFact>> {
  if (!chatProbeFor(providerId)) return []
  const rows = await db
    .select()
    .from(probeObservations)
    .where(
      and(
        eq(probeObservations.providerId, providerId),
        isNotNull(probeObservations.value),
      ),
    )
  return servedProbeFacts(rows).served
}

/** Served facts older than `PROBE_STALE_DAYS`, per provider. Reads every decided row. */
export async function staleProbeCounts(
  db: Db,
  now: Date,
): Promise<Map<string, number>> {
  const rows = await db
    .select()
    .from(probeObservations)
    .where(isNotNull(probeObservations.value))
  const counts = new Map<string, number>()
  for (const fact of servedProbeFacts(rows).served) {
    if (!probeIsStale(fact.verifiedAt, now)) continue
    counts.set(fact.provider, (counts.get(fact.provider) ?? 0) + 1)
  }
  return counts
}

const STALE_PROBES_KEY = 'probe:stale-served:v1'

/**
 * Stores `staleProbeCounts` in one `cache_meta` row (`last_error` is the
 * JSON). The probe cron runs it, so `GET /v1/status` reads one row and
 * never the observations.
 */
export async function recordStaleProbes(db: Db, now: number): Promise<void> {
  const lastError = JSON.stringify(
    Object.fromEntries(await staleProbeCounts(db, new Date(now * 1000))),
  )
  await db
    .insert(cacheMeta)
    .values({ key: STALE_PROBES_KEY, fetchedAt: now, staleTime: 0, lastError })
    .onConflictDoUpdate({
      target: cacheMeta.key,
      set: { fetchedAt: now, lastError },
    })
}

/** The stored counts. No row yet (before the first probe firing) is none stale. */
export async function readStaleProbes(db: Db): Promise<Map<string, number>> {
  const [row] = await db
    .select()
    .from(cacheMeta)
    .where(eq(cacheMeta.key, STALE_PROBES_KEY))
  const counts = new Map<string, number>()
  if (!row?.lastError) return counts
  const stored: unknown = JSON.parse(row.lastError)
  if (!isRecord(stored)) throw new Error('probe: stale-served row is not a map')
  for (const [provider, n] of Object.entries(stored)) {
    if (typeof n === 'number') counts.set(provider, n)
  }
  return counts
}

/** Admin audit: every observation, newest first, marked when it is served. */
export async function readProbeObservations(
  db: Db,
  providerId: string,
  rawId?: string,
): Promise<Array<Omit<Observation, 'id'> & { id: number; served: boolean }>> {
  const all = await db
    .select()
    .from(probeObservations)
    .where(eq(probeObservations.providerId, providerId))
  const { servingIds } = servedProbeFacts(all)
  return all
    .filter((row) => rawId === undefined || row.rawId === rawId)
    .sort(newestFirst)
    .map((row) => ({ ...row, served: servingIds.has(row.id) }))
}

interface ProbeRow {
  providerId: string
  rawId: string
  activity: Activity | null
  capabilities: unknown
  schemaEndpointId: string | null
  maxOutput: number | null
  reasoning: unknown
  requestMap: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** True when the stored row has nothing for the fact a check can state. */
function factIsEmpty(row: ProbeRow, fact: ProbedFact): boolean {
  if (fact === 'maxOutput') return row.maxOutput === null
  if (fact === 'replayReasoningContent') {
    return (
      !isRecord(row.requestMap) || row.requestMap.replayReasoningContent == null
    )
  }
  if (fact === 'reasoning.mandatory') {
    return (
      isRecord(row.reasoning) &&
      row.reasoning.mode === 'effort' &&
      row.reasoning.mandatory === null
    )
  }
  if (fact === 'reasoning.efforts') {
    // Not a row that states it takes an off value: `none` would be
    // accepted there, a billed 2xx that lists nothing.
    return (
      isRecord(row.reasoning) &&
      row.reasoning.mode === 'effort' &&
      row.reasoning.mandatory !== false &&
      !(Array.isArray(row.reasoning.efforts) && row.reasoning.efforts.length)
    )
  }
  return false
}

export type ProbeReason = 'new' | 'confirm' | 'reverify' | 'retry'

export interface PlannedProbe {
  probe: ChatCompletionsProbe
  rawId: string
  /** Value of `model` on the wire. The catalog id when there is no map. */
  wireModel: string
  check: ProbeCheck
  reason: ProbeReason
  /** Each fact's newest decided value before this run, for the disagreement log. */
  priors: Partial<Record<ProbedFact, ProbeValue>>
}

// Confirm first: it is bounded by the decided, unserved values, and
// behind a long `new` backlog nothing would ever be served.
const REASON_TIER: Record<ProbeReason, number> = {
  confirm: 0,
  new: 1,
  reverify: 2,
  retry: 3,
}

/** Why one fact of a row is due now, or null. `at` is its newest attempt. */
function dueReason(
  row: ProbeRow,
  fact: ProbedFact,
  seen: Array<Observation> | undefined,
  now: number,
): { reason: ProbeReason; at: number } | null {
  if (!seen) return factIsEmpty(row, fact) ? { reason: 'new', at: 0 } : null
  const latest = [...seen].sort(newestFirst)[0]!
  const at = latest.observedAt
  const pair = decidingPair(seen)
  const servedNow =
    pair !== null &&
    pair[1] !== undefined &&
    sameProbeValue(pair[0].value, pair[1].value)
  if (probeFailure(latest.status)) {
    // The request failed: it says nothing about the model, so it does
    // not wait the weekly cycle. Not on the same firing, though.
    if (at > now - PROBE_RUN_GAP_SECONDS) return null
    if (pair === null && !factIsEmpty(row, fact)) return null
    return { reason: 'retry', at }
  }
  if (latest.value !== null && !servedNow) {
    // Too soon to count as a second run: confirm on a later firing.
    if (at > now - PROBE_RUN_GAP_SECONDS) return null
    return { reason: 'confirm', at }
  }
  if (at > now - REVERIFY_AFTER_DAYS * DAY_SECONDS) return null
  if (pair === null && !factIsEmpty(row, fact)) return null
  return { reason: 'reverify', at }
}

/**
 * Which probes this invocation sends, in order, under both caps:
 * - `confirm`: the newest attempt was decided but is not served yet, and
 *   is at least `PROBE_RUN_GAP_SECONDS` old;
 * - `new`: the row's fact is empty and it has no observation at all;
 * - `reverify`: the newest attempt is `REVERIFY_AFTER_DAYS` old, oldest
 *   first (an undecided fact only while the row still lacks it);
 * - `retry`: the newest attempt was a failed request (`probeFailure`), on
 *   an earlier firing. Last, so a request that keeps failing starves nothing.
 * New and confirm interleave providers so one provider cannot starve the
 * rest. The rest is the backlog for the next invocation. A check that
 * states several facts is sent once, for the most urgent of them.
 */
export function planProbes(
  rows: Array<ProbeRow>,
  observations: Array<Observation>,
  probes: Array<ChatCompletionsProbe>,
  now: number,
): { planned: Array<PlannedProbe>; backlog: number } {
  const byProvider = new Map(probes.map((probe) => [probe.provider, probe]))
  const history = groupByKey(observations)
  const candidates: Array<PlannedProbe & { order: number }> = []
  const rank = new Map<string, number>()
  const nextRank = (reason: ProbeReason, provider: string) => {
    const key = `${reason}\u0000${provider}`
    const value = rank.get(key) ?? 0
    rank.set(key, value + 1)
    return value
  }
  for (const row of rows) {
    const probe = byProvider.get(row.providerId)
    if (!probe) continue
    const route = resolveSchemaEndpointId({
      providerId: row.providerId,
      rawId: row.rawId,
      activity: row.activity,
      capabilities: row.capabilities,
      schemaEndpointId: row.schemaEndpointId,
    })
    // Exact route only: a fact observed on another route binds nothing.
    if (route !== probe.route) continue
    const mapped = probe.deployments?.get(row.rawId)
    // A deployment map probes only the rawIds it states. The wire name
    // is the deployment; the observation stays on the catalog rawId.
    if (probe.deployments && mapped === undefined) continue
    const wireModel = mapped ?? row.rawId
    for (const check of probeChecks(probe)) {
      const priors: PlannedProbe['priors'] = {}
      let due: { reason: ProbeReason; at: number } | null = null
      for (const fact of CHECK_FACTS[check]) {
        const seen = history.get(
          keyOf({ providerId: row.providerId, rawId: row.rawId, route, fact }),
        )
        const prior = seen && decidingPair(seen)?.[0].value
        if (prior != null) priors[fact] = prior
        const reason = dueReason(row, fact, seen, now)
        if (
          reason &&
          (!due || REASON_TIER[reason.reason] < REASON_TIER[due.reason])
        ) {
          due = reason
        }
      }
      if (!due) continue
      const { reason } = due
      candidates.push({
        probe,
        rawId: row.rawId,
        wireModel,
        check,
        reason,
        priors,
        order:
          reason === 'new' || reason === 'confirm'
            ? nextRank(reason, probe.provider)
            : due.at,
      })
    }
  }
  candidates.sort(
    (a, b) =>
      REASON_TIER[a.reason] - REASON_TIER[b.reason] || a.order - b.order,
  )
  const planned: Array<PlannedProbe> = []
  const perProvider = new Map<string, number>()
  for (const { order: _order, ...candidate } of candidates) {
    if (planned.length >= PROBE_REQUEST_BUDGET) break
    const used = perProvider.get(candidate.probe.provider) ?? 0
    if (used >= PROBE_PROVIDER_BUDGET) continue
    perProvider.set(candidate.probe.provider, used + 1)
    planned.push(candidate)
  }
  return { planned, backlog: candidates.length - planned.length }
}

export interface ProbeDeps {
  db: Db
  secrets: object
  now?: () => number
  fetch?: typeof fetch
  probes?: Array<ChatCompletionsProbe>
}

export interface ProbeRunOutcome {
  runId: string
  sent: number
  decided: number
  undecided: number
  /** Requests that failed (`probeFailure`); each is an `ingest_failed`. */
  failed: number
  disagreed: number
  backlog: number
  skipped: Array<{ provider: string; reason: string }>
}

function log(entry: Record<string, unknown>): void {
  console.log(JSON.stringify({ job: 'probe', ...entry }))
}

/** One cron invocation: plan under the caps, send, append observations. */
export async function runProbes(deps: ProbeDeps): Promise<ProbeRunOutcome> {
  const now = deps.now?.() ?? Math.floor(Date.now() / 1000)
  const fetcher = deps.fetch ?? fetch
  const outcome: ProbeRunOutcome = {
    runId: crypto.randomUUID(),
    sent: 0,
    decided: 0,
    undecided: 0,
    failed: 0,
    disagreed: 0,
    backlog: 0,
    skipped: [],
  }
  const keys = new Map<string, string>()
  const active: Array<ChatCompletionsProbe> = []
  for (const probe of deps.probes ?? chatProbes) {
    if (probe.gateway) {
      outcome.skipped.push({
        provider: probe.provider,
        reason: 'gateway: no captured response shows its own wording',
      })
      continue
    }
    const raw = (deps.secrets as Record<string, unknown>)[probe.keyEnv]
    const key = typeof raw === 'string' ? raw.trim() : ''
    if (!key) {
      outcome.skipped.push({
        provider: probe.provider,
        reason: `${probe.keyEnv} is not set`,
      })
      continue
    }
    const located = chatProbeUrl(probe, deps.secrets)
    if ('skip' in located) {
      outcome.skipped.push({ provider: probe.provider, reason: located.skip })
      continue
    }
    let resolved: ChatCompletionsProbe = { ...probe, url: located.url }
    if (probe.deploymentList || probe.deploymentsEnv) {
      const origin = new URL(located.url).origin
      const mapped = await azureDeploymentMap(
        origin,
        key,
        probe.keyHeader,
        deps.secrets,
        probe.deploymentsEnv,
        fetcher,
      )
      if ('skip' in mapped) {
        outcome.skipped.push({ provider: probe.provider, reason: mapped.skip })
        continue
      }
      if ('failed' in mapped) {
        outcome.failed++
        const message = redactKey(mapped.failed.message, key)
        console.error(
          JSON.stringify({
            job: 'probe',
            provider: probe.provider,
            status: mapped.failed.status,
            failed: message,
          }),
        )
        noteIngest(
          ingestFailedEvent(
            'probe',
            probe.provider,
            message,
            mapped.failed.url,
          ),
        )
        continue
      }
      resolved = {
        ...resolved,
        deployments: mapped.deployments,
        ...(mapped.keyHeader ? { keyHeader: mapped.keyHeader } : {}),
      }
    }
    keys.set(probe.provider, key)
    active.push(resolved)
  }
  for (const skip of outcome.skipped)
    log({ skip: skip.provider, reason: skip.reason })
  if (active.length === 0) return outcome

  const providerIds = active.map((probe) => probe.provider)
  const [rows, observations] = await Promise.all([
    deps.db
      .select({
        providerId: models.providerId,
        rawId: models.rawId,
        activity: models.activity,
        capabilities: models.capabilities,
        schemaEndpointId: models.schemaEndpointId,
        maxOutput: models.maxOutput,
        reasoning: models.reasoning,
        requestMap: models.requestMap,
      })
      .from(models)
      .where(
        and(
          inArray(models.providerId, providerIds),
          eq(models.activity, 'chat'),
          isNull(models.deprecatedAt),
        ),
      ),
    deps.db
      .select()
      .from(probeObservations)
      .where(inArray(probeObservations.providerId, providerIds)),
  ])
  const { planned, backlog } = planProbes(rows, observations, active, now)
  outcome.backlog = backlog

  // Providers whose key, billing or quota failed: no more requests this run.
  const stopped = new Set<string>()
  for (const { probe, rawId, wireModel, check, reason, priors } of planned) {
    if (stopped.has(probe.provider)) {
      outcome.backlog++
      continue
    }
    const key = keys.get(probe.provider)!
    const body = probeBody(check, wireModel, probe.tokensParam)
    outcome.sent++
    // Only Azure's v1 route is documented with both headers. A pinned
    // header, or any other provider, is one request.
    const attempt = probe.endpointEnv
      ? await azureKeyAttempt(probe.keyHeader, (header) =>
          sendProbe(probe.url, body, key, fetcher, header),
        )
      : {
          result: await sendProbe(
            probe.url,
            body,
            key,
            fetcher,
            probe.keyHeader,
          ),
          keyHeader: probe.keyHeader ?? ('bearer' as const),
          retried: false,
        }
    if (attempt.retried && attempt.keyHeader !== probe.keyHeader) {
      outcome.sent++
      probe.keyHeader = attempt.keyHeader
    }
    const { status, text } = attempt.result
    const result = classifyProbeResponse(
      check,
      status,
      text,
      probe.mandatoryRule,
    )
    const decided = 'facts' in result
    const facts = decided ? result.facts : []
    const message = redactKey(
      decided ? result.message : result.undecided,
      key,
    ).slice(0, MESSAGE_MAX)
    await deps.db.insert(probeObservations).values(
      CHECK_FACTS[check].map((fact) => ({
        runId: outcome.runId,
        providerId: probe.provider,
        rawId,
        route: probe.route,
        fact,
        value: facts.find((stated) => stated.fact === fact)?.value ?? null,
        status,
        message,
        observedAt: now,
      })),
    )
    const entry = {
      provider: probe.provider,
      model: rawId,
      check,
      reason,
      status,
    }
    const failure = probeFailure(status)
    if (failure) {
      outcome.failed++
      if (failure === 'account') stopped.add(probe.provider)
      console.error(JSON.stringify({ job: 'probe', ...entry, failed: message }))
      noteIngest(
        ingestFailedEvent(
          'probe',
          probe.provider,
          `${rawId} ${check}: ${message}`,
          probe.url,
        ),
      )
      continue
    }
    if (!decided) {
      outcome.undecided++
      log({ ...entry, undecided: message })
      continue
    }
    outcome.decided++
    const changed = facts.filter(
      ({ fact, value }) =>
        priors[fact] !== undefined && !sameProbeValue(priors[fact], value),
    )
    if (changed.length > 0) {
      outcome.disagreed++
      for (const { fact, value } of changed) {
        console.warn(
          JSON.stringify({
            job: 'probe',
            ...entry,
            fact,
            disagreement: `observed ${JSON.stringify(value)}, previous ${JSON.stringify(priors[fact])}; not served until two newer observations agree`,
          }),
        )
      }
      continue
    }
    log({ ...entry, facts })
  }
  return outcome
}

/**
 * The cron entry. A failure part way (D1, say) is logged and reported as
 * `ingest_failed` (job `probe`), then rethrown so the invocation fails;
 * the rest of the plan is the next firing's backlog. Ends by storing the
 * stale count `/v1/status` serves (`recordStaleProbes`).
 */
export async function runProbeCron(
  deps: ProbeDeps & { posthogKey?: string },
): Promise<ProbeRunOutcome> {
  return runIngestScope(async () => {
    try {
      const outcome = await runProbes(deps)
      await recordStaleProbes(
        deps.db,
        deps.now?.() ?? Math.floor(Date.now() / 1000),
      )
      return outcome
    } catch (error) {
      const message = errorMessage(error)
      console.error(JSON.stringify({ job: 'probe', error: message }))
      noteIngest(ingestFailedEvent('probe', '*', message))
      throw error
    } finally {
      await captureIngestEvents(deps.posthogKey)
    }
  })
}
