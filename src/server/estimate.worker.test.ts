import { beforeAll, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:test'

import { compileTokenCard, evaluateCard } from '@modelschemas/rate-card'
import type { RateCard } from '@modelschemas/rate-card'

import { ESTIMATE_CASES } from '../../packages/rate-card/src/fixtures/estimate-cases.ts'
import { GPT_4O } from '../../packages/rate-card/src/fixtures/gpt-4o.ts'
import { getDb } from '../db/index.ts'
import type { Db } from '../db/index.ts'
import { models, providers } from '../db/schema.ts'
import { estimateCost, parseEstimateBody } from './estimate.ts'
import type { EstimateResult } from './estimate.ts'
import { anthropicModelPricing } from './providers/anthropic-pricing.ts'
import {
  compileModelPricingCard,
  parseModelPricing,
} from './providers/openai-model-docs.ts'
import {
  compilePeriodCard,
  compileSeedanceCard,
} from './providers/byteplus-pricing.ts'
import { ANTHROPIC_PRICING_PAGE } from './providers/fixtures/anthropic-pricing.ts'
import { parseStoredRateCard } from './rate-card.ts'

const NOW = 1_781_150_000
let db: Db

const ASTRA_PAGE = `# m

## Pricing

### Text tokens

| Metric | Price | Unit |
| --- | ---: | --- |
| Input | $8 | 1M tokens |
| Cached input | $0.4 | 1M tokens |
| Cache writes | $10 | 1M tokens |
| Output | $40 | 1M tokens |

- The cache write price is for 30 minutes of retention. A 12-hour cache write costs $20 per million tokens for short-context requests at Standard pricing.
- For requests with more than 272K input tokens, input and cache rates double and output costs 1.5 times the short-context rate for the full request.
`

function astraCard(): RateCard {
  const pricing = parseModelPricing(ASTRA_PAGE)
  const card = pricing && compileModelPricingCard(pricing, GPT_4O.source)
  if (!card) throw new Error('gpt-6.2-astra card did not compile')
  return card
}

beforeAll(async () => {
  db = getDb(env)
  await db.insert(providers).values({
    id: 'est-openai',
    displayName: 'Estimate OpenAI',
    specSourceUrl: 'https://example.com/o.json',
  })
  await db.insert(models).values([
    {
      id: 'est-openai-gpt-4o',
      providerId: 'est-openai',
      rawId: 'gpt-4o',
      activity: 'chat',
      displayName: 'GPT-4o',
      pricing: GPT_4O,
      firstSeenAt: NOW,
      lastSeenAt: NOW,
    },
    {
      id: 'est-openai-kimi-k3',
      providerId: 'est-openai',
      rawId: 'kimi-k3',
      activity: 'chat',
      pricing: compileTokenCard(
        { input_tokens: 20 / 1e6, output_tokens: 100 / 1e6 },
        [],
        GPT_4O.source,
        { currency: 'CNY' },
      ),
      firstSeenAt: NOW,
      lastSeenAt: NOW,
    },
    {
      id: 'est-openai-gpt-5',
      providerId: 'est-openai',
      rawId: 'gpt-5',
      activity: 'chat',
      pricing: compileTokenCard(
        {
          input_tokens: 1.25 / 1e6,
          cache_read_tokens: 0.125 / 1e6,
          output_tokens: 10 / 1e6,
        },
        [],
        GPT_4O.source,
      ),
      firstSeenAt: NOW,
      lastSeenAt: NOW,
    },
    {
      id: 'est-openai-gpt-6-2-astra',
      providerId: 'est-openai',
      rawId: 'gpt-6.2-astra',
      activity: 'chat',
      pricing: astraCard(),
      firstSeenAt: NOW,
      lastSeenAt: NOW,
    },
    {
      id: 'est-openai-free',
      providerId: 'est-openai',
      rawId: 'free',
      activity: 'chat',
      firstSeenAt: NOW,
      lastSeenAt: NOW,
    },
  ])
  await db.insert(providers).values({
    id: 'est-byteplus',
    displayName: 'Estimate BytePlus',
    specSourceUrl: 'https://example.com/b.json',
  })
  await db.insert(models).values({
    id: 'est-byteplus-seedance',
    providerId: 'est-byteplus',
    rawId: 'seedance-1-0-pro-250528',
    activity: 'video',
    pricing: compileSeedanceCard(
      { default: { '*': { all: 2.5 } } },
      GPT_4O.source,
      {
        model: { fps: 24, dims: { '1080p': { '16:9': { w: 1920, h: 1088 } } } },
        url: 'https://example.com/guide',
        hash: 'b'.repeat(64),
      },
    ),
    firstSeenAt: NOW,
    lastSeenAt: NOW,
  })
  await db.insert(providers).values({
    id: 'est-deepseek',
    displayName: 'Estimate DeepSeek',
    specSourceUrl: 'https://example.com/deepseek.json',
  })
  await db.insert(models).values({
    id: 'est-deepseek-flash',
    providerId: 'est-deepseek',
    rawId: 'deepseek-flash',
    activity: 'chat',
    pricing: compilePeriodCard(
      {
        periods: {
          off_peak: {
            input_tokens: 0.15e-6,
            cache_read_tokens: 0.003e-6,
            output_tokens: 0.6e-6,
          },
          peak: {
            input_tokens: 0.3e-6,
            cache_read_tokens: 0.006e-6,
            output_tokens: 1.2e-6,
          },
        },
      },
      GPT_4O.source,
    ),
    firstSeenAt: NOW,
    lastSeenAt: NOW,
  })
  await db.insert(providers).values({
    id: 'est-anthropic',
    displayName: 'Estimate Anthropic',
    specSourceUrl: 'https://example.com/anthropic.json',
  })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(ANTHROPIC_PRICING_PAGE)),
  )
  try {
    const pricingFor = await anthropicModelPricing()
    for (const [rawId, displayName] of [
      ['claude-opus-5-5', 'Claude Opus 5.5'],
      ['claude-fable-5-1', 'Claude Fable 5.1'],
    ] as const) {
      const pricing = parseStoredRateCard(pricingFor(displayName).pricing)
      expect(pricing?.inputs.cache_read_tokens).toBeDefined()
      await db.insert(models).values({
        id: `est-anthropic-${rawId}`,
        providerId: 'est-anthropic',
        rawId,
        displayName,
        activity: 'chat',
        pricing,
        firstSeenAt: NOW,
        lastSeenAt: NOW,
      })
    }
  } finally {
    vi.unstubAllGlobals()
  }
})

describe('parseEstimateBody', () => {
  it('requires provider and model, and objects for request/usage', () => {
    expect(parseEstimateBody(null)).toBeNull()
    expect(parseEstimateBody({ provider: 'openai' })).toBeNull()
    expect(
      parseEstimateBody({ provider: 'openai', model: 'gpt-4o', request: [] }),
    ).toBeNull()
    expect(
      parseEstimateBody({
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input_tokens: 1 },
      }),
    ).toEqual({
      provider: 'openai',
      model: 'gpt-4o',
      usage: { input_tokens: 1 },
    })
  })
})

describe('estimateCost', () => {
  it.each([
    ['claude-opus-5-5', 0.2],
    ['claude-fable-5-1', 0.25],
  ])(
    'prices cache reads for %s from docs-derived cards',
    async (model, usd) => {
      const outcome = await estimateCost(db, {
        provider: 'est-anthropic',
        model,
        usage: {
          input_tokens: 0,
          output_tokens: 0,
          cache_read_tokens: 1_000_000,
        },
      })
      expect(outcome).toMatchObject({ ok: true, result: { usd } })
    },
  )

  it.each([
    [
      'Responses',
      {
        input_tokens: 12_000,
        input_tokens_details: { cached_tokens: 4000 },
        output_tokens: 800,
        output_tokens_details: { reasoning_tokens: 0 },
        total_tokens: 12_800,
      },
    ],
    [
      'Chat',
      {
        prompt_tokens: 12_000,
        prompt_tokens_details: { cached_tokens: 4000, audio_tokens: 0 },
        completion_tokens: 800,
        total_tokens: 12_800,
      },
    ],
  ])(
    'prices native OpenAI %s usage with cached tokens counted once',
    async (_, usage) => {
      const outcome = await estimateCost(db, {
        provider: 'est-openai',
        model: 'gpt-5',
        usage,
      })
      // 8000 × 1.25/M + 4000 × 0.125/M + 800 × 10/M, not 0.0235.
      expect(outcome).toMatchObject({
        ok: true,
        result: { defaulted: ['service_tier'] },
      })
      if (outcome.ok && 'amount' in outcome.result) {
        expect(outcome.result.amount).toBeCloseTo(0.0185, 10)
      }
    },
  )

  it('prices gpt-6.2-astra 12-hour cache writes from request.ttl (#745)', async () => {
    const usage = {
      input_tokens: 0,
      output_tokens: 0,
      cache_write_tokens: 200_000,
    }
    const opted = await estimateCost(db, {
      provider: 'est-openai',
      model: 'gpt-6.2-astra',
      request: { ttl: '12h' },
      usage,
    })
    // 200k short-context tokens at the stated $20 per million.
    expect(opted).toMatchObject({ ok: true, result: { currency: 'USD' } })
    if (opted.ok && 'amount' in opted.result) {
      expect(opted.result.amount).toBeCloseTo(4, 10)
      expect(opted.result.defaulted).not.toContain('ttl')
    }
    const assumed = await estimateCost(db, {
      provider: 'est-openai',
      model: 'gpt-6.2-astra',
      usage,
    })
    if (assumed.ok && 'amount' in assumed.result) {
      expect(assumed.result.amount).toBeCloseTo(2, 10)
      expect(assumed.result.defaulted).toContain('ttl')
    }
  })

  it.each([
    ['claude-opus-5-5', 0.2],
    ['claude-fable-5-1', 0.25],
  ])('prices native Anthropic cache reads for %s', async (model, usd) => {
    const outcome = await estimateCost(db, {
      provider: 'est-anthropic',
      model,
      usage: {
        input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 1_000_000,
        output_tokens: 0,
        service_tier: 'standard',
      },
    })
    expect(outcome).toMatchObject({ ok: true, result: { usd } })
  })

  it('returns 422 mixed_usage for native fields beside card levers', async () => {
    const outcome = await estimateCost(db, {
      provider: 'est-openai',
      model: 'gpt-5',
      usage: {
        input_tokens: 12_000,
        input_tokens_details: { cached_tokens: 4000 },
        output_tokens: 800,
        cache_read_tokens: 4000,
      },
    })
    expect(outcome).toMatchObject({
      ok: false,
      status: 422,
      code: 'mixed_usage',
    })
  })

  it('prices a stored token card', async () => {
    const outcome = await estimateCost(db, {
      provider: 'est-openai',
      model: 'gpt-4o',
      request: { model: 'gpt-4o', messages: [], max_tokens: 400 },
      usage: { input_tokens: 1200, output_tokens: 400 },
    })
    expect(outcome).toEqual({
      ok: true,
      result: {
        amount: 0.007,
        currency: 'USD',
        usd: 0.007,
        cardSource: GPT_4O.source,
        estimated: [],
        defaulted: ['cache_read_tokens'],
        ignored: ['model', 'messages', 'max_tokens'],
      },
    })
  })

  it('prices a yuan card in CNY, with no usd', async () => {
    const outcome = await estimateCost(db, {
      provider: 'est-openai',
      model: 'kimi-k3',
      usage: { input_tokens: 1_000_000, output_tokens: 500_000 },
    })
    // ¥20 in + ¥100 out per 1M: 20 + 50. Not converted.
    expect(outcome).toEqual({
      ok: true,
      result: {
        amount: 70,
        currency: 'CNY',
        cardSource: GPT_4O.source,
        estimated: [],
        defaulted: ['service_tier'],
        ignored: [],
      },
    })
  })

  it('returns 422 unknown_usage_key for a usage key the card does not read', async () => {
    const outcome = await estimateCost(db, {
      provider: 'est-anthropic',
      model: 'claude-opus-5-5',
      usage: {
        input_tokens: 12_000,
        output_tokens: 800,
        cache_hits: 4000,
      },
    })
    expect(outcome).toMatchObject({
      ok: false,
      status: 422,
      code: 'unknown_usage_key',
    })
    if (!outcome.ok) {
      expect(outcome.message).toContain(
        'usage.cache_hits: not read by this card; it reads',
      )
      expect(outcome.message).toContain('usage.cache_read_tokens')
      expect(outcome.message).toContain('usage.input_tokens')
    }
  })

  it('returns 404 unknown_model when the model is missing', async () => {
    const outcome = await estimateCost(db, {
      provider: 'est-openai',
      model: 'nope',
    })
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(outcome.status).toBe(404)
      expect(outcome.code).toBe('unknown_model')
    }
  })

  it('returns 404 unknown_pricing when the model has no card', async () => {
    const outcome = await estimateCost(db, {
      provider: 'est-openai',
      model: 'free',
    })
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(outcome.status).toBe(404)
      expect(outcome.code).toBe('unknown_pricing')
      expect(outcome.message).toContain('GET /v1/models/est-openai/free')
    }
  })

  it('prices both periods when a DeepSeek estimate omits pricing_period', async () => {
    const outcome = await estimateCost(db, {
      provider: 'est-deepseek',
      model: 'deepseek-flash',
      usage: { input_tokens: 1_000_000, output_tokens: 0 },
    })
    if (!outcome.ok || !('byInput' in outcome.result)) {
      throw new Error(JSON.stringify(outcome))
    }
    expect(outcome.result.byInput.input).toBe('pricing_period')
    expect(outcome.result.byInput.values.off_peak?.amount).toBeCloseTo(0.15, 9)
    expect(outcome.result.byInput.values.peak?.amount).toBeCloseTo(0.3, 9)
  })

  it('refuses a DeepSeek estimate with an unknown pricing_period', async () => {
    const outcome = await estimateCost(db, {
      provider: 'est-deepseek',
      model: 'deepseek-flash',
      usage: {
        input_tokens: 1_000_000,
        output_tokens: 0,
        pricing_period: 'night',
      },
    })
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(outcome.message).toContain('pricing_period')
      expect(outcome.message).toContain('night')
    }
  })

  it('returns 422 unbound_input naming the missing lever', async () => {
    const outcome = await estimateCost(db, {
      provider: 'est-openai',
      model: 'gpt-4o',
    })
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(outcome.status).toBe(422)
      expect(outcome.code).toBe('unbound_input')
      expect(outcome.message).toContain('usage.input_tokens')
    }
  })

  it('labels an estimated price and names both ways to supply it', async () => {
    const body = { provider: 'est-byteplus', model: 'seedance-1-0-pro-250528' }
    // Seedance 1.0 Pro usage table: 1080p 16:9 10 s = 489600 tokens.
    const estimated = await estimateCost(db, {
      ...body,
      request: { resolution: '1080p', ratio: '16:9', duration: 10 },
    })
    expect(estimated).toMatchObject({
      ok: true,
      result: { usd: 1.224, estimated: ['completion_tokens'] },
    })
    const billed = await estimateCost(db, {
      ...body,
      usage: { completion_tokens: 489_600 },
    })
    expect(billed).toMatchObject({
      ok: true,
      result: { usd: 1.224, estimated: [] },
    })
    const neither = await estimateCost(db, {
      ...body,
      request: { resolution: '1080p', duration: 10 },
    })
    expect(neither).toMatchObject({ ok: false, code: 'unbound_input' })
    if (!neither.ok) {
      expect(neither.message).toContain('requires usage.completion_tokens')
      expect(neither.message).toContain('ratio (ratio): required')
    }
    // A draft's tokens are not what the formula gives: no estimate.
    const draft = await estimateCost(db, {
      ...body,
      request: {
        resolution: '1080p',
        ratio: '16:9',
        duration: 10,
        draft: true,
      },
    })
    expect(draft).toMatchObject({ ok: false, code: 'unbound_input' })
  })
})

// The shared cases (packages/rate-card/src/fixtures/estimate-cases.ts) run
// the route's path: JSON body → parseEstimateBody → estimateCost → JSON.
// Each must match evaluateCard on amount, currency, and estimated.
describe('POST /v1/estimate conformance with evaluateCard', () => {
  beforeAll(async () => {
    await db.insert(providers).values({
      id: 'conformance',
      displayName: 'Conformance',
      specSourceUrl: 'https://example.com/c.json',
    })
    await db.insert(models).values(
      ESTIMATE_CASES.map((c, i) => ({
        id: `conformance-case-${i}`,
        providerId: 'conformance',
        rawId: `case-${i}`,
        activity: 'chat' as const,
        pricing: c.card,
        firstSeenAt: NOW,
        lastSeenAt: NOW,
      })),
    )
  })

  it.each(ESTIMATE_CASES.map((c, i) => [c.name, c, i] as const))(
    '%s',
    async (_, c, i) => {
      const body = parseEstimateBody(
        JSON.parse(
          JSON.stringify({
            provider: 'conformance',
            model: `case-${i}`,
            request: c.request,
            usage: c.usage,
          }),
        ),
      )
      if (!body) throw new Error('body did not parse')
      const outcome = await estimateCost(db, body)
      if ('error' in c.expected) {
        expect(outcome).toMatchObject({
          ok: false,
          status: 422,
          code: c.expected.apiError,
        })
        return
      }
      if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.message}`)
      if (!('amount' in outcome.result)) throw new Error('unexpected range')
      const { amount, currency, estimated } = JSON.parse(
        JSON.stringify(outcome.result),
      ) as EstimateResult
      expect({ amount, currency, estimated }).toEqual(
        evaluateCard(c.card, { request: c.request, usage: c.usage }),
      )
    },
  )
})

describe('estimateCost on a routed id (#406)', () => {
  const card = (input: number, output: number) =>
    compileTokenCard(
      { input_tokens: input / 1e6, output_tokens: output / 1e6 },
      [],
      GPT_4O.source,
    )
  const range = (routes: Array<string>) => ({
    currency: 'USD',
    routes: routes.map((model) => ({
      model,
      pricing: { currency: 'USD', per: 'token' as const },
    })),
    inputPerMillion: { min: 0, max: 0 },
  })
  const row = (
    rawId: string,
    extra: Partial<typeof models.$inferInsert> = {},
  ): typeof models.$inferInsert => ({
    id: `est-gw-${rawId.replaceAll('/', '-')}`,
    providerId: 'est-gw',
    rawId,
    activity: 'chat',
    firstSeenAt: NOW,
    lastSeenAt: NOW,
    ...extra,
  })

  beforeAll(async () => {
    await db.insert(providers).values({
      id: 'est-gw',
      displayName: 'Estimate gateway',
      specSourceUrl: 'https://example.com/g.json',
    })
    await db
      .insert(models)
      .values([
        row('oss', { pricingRange: range(['a/oss', 'b/oss', 'c/oss']) }),
        row('a/oss', { pricing: card(0.15, 0.75) }),
        row('b/oss', { pricing: card(0.35, 0.6) }),
        row('c/oss', { pricing: card(0.05, 2) }),
        row('gap', { pricingRange: range(['a/gap', 'b/gap']) }),
        row('a/gap', { pricing: card(1, 1) }),
        row('b/gap'),
      ])
  })

  it('returns min and max over every route, naming each', async () => {
    const outcome = await estimateCost(db, {
      provider: 'est-gw',
      model: 'oss',
      usage: { input_tokens: 1_000_000, output_tokens: 100_000 },
    })
    if (!outcome.ok || !('min' in outcome.result)) {
      throw new Error(JSON.stringify(outcome))
    }
    const { min, max, routes, currency } = outcome.result
    expect(currency).toBe('USD')
    expect(routes).toEqual(['a/oss', 'b/oss', 'c/oss'])
    // a: 0.15 + 0.075, b: 0.35 + 0.06, c: 0.05 + 0.2
    expect(min.model).toBe('a/oss')
    expect(min.amount).toBeCloseTo(0.225, 10)
    expect(max.model).toBe('b/oss')
    expect(max.amount).toBeCloseTo(0.41, 10)
  })

  it('prices inline route cards and names each end by provider (#451)', async () => {
    await db.insert(models).values(
      row('qwen', {
        pricingRange: {
          currency: 'USD',
          routes: [
            {
              model: 'deepinfra',
              provider: 'deepinfra',
              card: { ...(card(0.09, 0.55) as RateCard), examples: [] as [] },
              pricing: { currency: 'USD', per: 'token' },
            },
            {
              model: 'vertex',
              provider: 'vertex',
              card: { ...(card(0.22, 0.88) as RateCard), examples: [] as [] },
              pricing: { currency: 'USD', per: 'token' },
            },
          ],
          inputPerMillion: { min: 0.09, max: 0.22 },
        },
      }),
    )
    const outcome = await estimateCost(db, {
      provider: 'est-gw',
      model: 'qwen',
      usage: { input_tokens: 1_000_000, output_tokens: 0 },
    })
    if (!outcome.ok || !('min' in outcome.result)) {
      throw new Error(JSON.stringify(outcome))
    }
    expect(outcome.result.routes).toEqual(['deepinfra', 'vertex'])
    expect(outcome.result.min.model).toBe('deepinfra')
    expect(outcome.result.min.amount).toBeCloseTo(0.09, 10)
    expect(outcome.result.max.model).toBe('vertex')
    expect(outcome.result.max.amount).toBeCloseTo(0.22, 10)
  })

  it('refuses when a route has no card', async () => {
    const outcome = await estimateCost(db, {
      provider: 'est-gw',
      model: 'gap',
      usage: { input_tokens: 1, output_tokens: 1 },
    })
    expect(outcome).toMatchObject({
      ok: false,
      status: 404,
      code: 'unknown_pricing',
    })
    if (!outcome.ok) expect(outcome.message).toContain('est-gw/b/gap')
  })
})

describe('estimateCost with one required choice missing (#450)', () => {
  const periods = {
    off_peak: { input_tokens: 0.3 / 1e6, output_tokens: 1.2 / 1e6 },
    peak: { input_tokens: 0.6 / 1e6, output_tokens: 2.4 / 1e6 },
  }
  const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000 }
  const row = (rawId: string, pricing: RateCard) => ({
    id: `est-period-${rawId}`,
    providerId: 'est-period',
    rawId,
    activity: 'chat' as const,
    pricing,
    firstSeenAt: NOW,
    lastSeenAt: NOW,
  })

  beforeAll(async () => {
    const period = compilePeriodCard({ periods }, GPT_4O.source)
    await db.insert(providers).values({
      id: 'est-period',
      displayName: 'Estimate period',
      specSourceUrl: 'https://example.com/p.json',
    })
    await db.insert(models).values([
      row('deepseek', period),
      row('two-choices', {
        ...period,
        inputs: {
          ...period.inputs,
          input_video: { param: 'input_video', kind: 'boolean' },
        },
      }),
      // A cache-read rate off-peak only: peak cannot price the call.
      row(
        'peak-gap',
        compilePeriodCard(
          {
            periods: {
              off_peak: { ...periods.off_peak, cache_read_tokens: 0.1 / 1e6 },
              peak: periods.peak,
            },
          },
          GPT_4O.source,
        ),
      ),
    ])
  })

  const estimate = (model: string, u: Record<string, unknown>) =>
    estimateCost(db, { provider: 'est-period', model, usage: u })

  it('prices each value when pricing_period is missing', async () => {
    const outcome = await estimate('deepseek', usage)
    if (!outcome.ok || !('byInput' in outcome.result)) {
      throw new Error(JSON.stringify(outcome))
    }
    const { currency, byInput } = outcome.result
    expect(currency).toBe('USD')
    expect(byInput.input).toBe('pricing_period')
    expect(Object.keys(byInput.values)).toEqual(['off_peak', 'peak'])
    expect(byInput.values.off_peak?.amount).toBeCloseTo(1.5, 10)
    expect(byInput.values.peak?.amount).toBeCloseTo(3, 10)
    expect(byInput.values.peak).toMatchObject({
      estimated: [],
      ignored: [],
      cardSource: GPT_4O.source,
    })
  })

  it('returns one result when pricing_period is supplied', async () => {
    const outcome = await estimate('deepseek', {
      ...usage,
      pricing_period: 'peak',
    })
    if (!outcome.ok || !('amount' in outcome.result)) {
      throw new Error(JSON.stringify(outcome))
    }
    expect(outcome.result.amount).toBeCloseTo(3, 10)
  })

  it('refuses two missing choices, naming both and their values', async () => {
    const outcome = await estimate('two-choices', usage)
    expect(outcome).toMatchObject({ ok: false, code: 'unbound_input' })
    if (!outcome.ok) {
      expect(outcome.message).toContain(
        'usage.pricing_period (off_peak | peak)',
      )
      expect(outcome.message).toContain('request.input_video (true | false)')
    }
  })

  it('refuses a missing quantity even with a choice missing', async () => {
    const outcome = await estimate('deepseek', { input_tokens: 1 })
    expect(outcome).toMatchObject({ ok: false, code: 'unbound_input' })
    if (!outcome.ok) expect(outcome.message).toContain('usage.output_tokens')
  })

  it('refuses the whole estimate when one value cannot be priced', async () => {
    const outcome = await estimate('peak-gap', {
      ...usage,
      cache_read_tokens: 1000,
    })
    expect(outcome).toMatchObject({ ok: false, code: 'missing_key' })
    if (!outcome.ok) {
      expect(outcome.message).toContain('usage.pricing_period = "peak"')
    }
  })
})
