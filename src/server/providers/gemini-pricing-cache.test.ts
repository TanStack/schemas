import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'

import { priceDetailed } from '@modelschemas/rate-card'
import { rateCardSchema } from '@modelschemas/rate-card/schema'

import { GEMINI_DEPRECATIONS_URL } from './gemini-bindings.ts'
import { GEMINI_PRICING_URL, geminiModelPricing } from './gemini-pricing.ts'
import {
  GEMINI_OMNI_GUIDE_URL,
  GEMINI_OMNI_MODEL_PAGE_URL,
} from './gemini-video-estimate.ts'
import { docsCacheKey, docsRun } from './model-facts.ts'

const pricing = `## Omni
*[\`gemini-omni-1.2-flash\`](/docs/models/gemini-omni-flash)*
{% hr /%}
{% table %}
  * Feature
  * Free Tier
  * Paid Tier, per 1M tokens in USD
  ---
  * Input price
  * Not available
  * $1.50 (text / image / video)
  ---
  * Output price
  * Not available
  * $9.00 (text)<br>$12.00 (video)
{% /table %}
Billing is based on 5,792 tokens per second of 720p video.
`
const page = readFileSync(
  new URL('./fixtures/gemini-omni-flash.md.txt', import.meta.url),
  'utf8',
)

afterEach(() => vi.unstubAllGlobals())

it('keeps Omni pricing estimates across validated cold and warm docs caches', async () => {
  const store = new Map<string, string>()
  const kv = {
    get: (key: string) => Promise.resolve(store.get(key) ?? null),
    put: (key: string, value: string) => {
      store.set(key, value)
      return Promise.resolve()
    },
  } as KVNamespace
  const pages: Record<string, string> = {
    [GEMINI_PRICING_URL]: pricing,
    [GEMINI_DEPRECATIONS_URL]:
      'This page lists the known deprecation schedules',
    [GEMINI_OMNI_MODEL_PAGE_URL]: page,
    [GEMINI_OMNI_GUIDE_URL]:
      'The model defaults to 10 seconds. The default resolution is 720p.',
  }
  const fetchMock = vi.fn((input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input)
    const body = pages[url]
    return Promise.resolve(
      body === undefined
        ? new Response('missing', { status: 500 })
        : new Response(body),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  for (let run = 0; run < 2; run++) {
    const failures = docsRun()
    const lookup = await geminiModelPricing(kv, failures)
    const card = rateCardSchema.parse(lookup('gemini-omni-1.2-flash').pricing)
    expect(failures.failed).toBe(0)
    expect(priceDetailed(card).amount).toBeCloseTo(0.69504, 5)
  }
  expect(fetchMock).toHaveBeenCalledTimes(4)
  expect(
    store.has(docsCacheKey(`${GEMINI_OMNI_MODEL_PAGE_URL}#pricing-clips`)),
  ).toBe(true)
  expect(
    store.has(docsCacheKey(`${GEMINI_OMNI_GUIDE_URL}#pricing-defaults`)),
  ).toBe(true)
})

const flash = `## Flash
*[\`gemini-2.5-flash\`](/docs/models/gemini)
{% hr /%}
{% table %}
  * Feature
  * Free Tier
  * Paid Tier, per 1M tokens in USD
  ---
  * Input price
  * Not available
  * $0.30 (text)
  ---
  * Output price
  * Not available
  * $2.50 (text)
{% /table %}
`

it('omits Omni when the model page fails and still prices other rows', async () => {
  const pages: Record<string, string> = {
    [GEMINI_PRICING_URL]: `${pricing}\n${flash}`,
    [GEMINI_DEPRECATIONS_URL]:
      'This page lists the known deprecation schedules',
    [GEMINI_OMNI_GUIDE_URL]:
      'The model defaults to 10 seconds. The default resolution is 720p.',
  }
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input)
      const body = pages[url]
      return Promise.resolve(
        body === undefined
          ? new Response('missing', { status: 500 })
          : new Response(body),
      )
    }),
  )
  const failures = docsRun()
  const lookup = await geminiModelPricing(undefined, failures)
  expect(lookup('gemini-omni-1.2-flash')).toEqual({})
  expect(lookup('gemini-2.5-flash').pricing).toBeDefined()
  expect(failures.failed).toBe(1)
})

it('estimates Omni without defaults when only the guide fails', async () => {
  const pages: Record<string, string> = {
    [GEMINI_PRICING_URL]: pricing,
    [GEMINI_DEPRECATIONS_URL]:
      'This page lists the known deprecation schedules',
    [GEMINI_OMNI_MODEL_PAGE_URL]: page,
  }
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input)
      const body = pages[url]
      return Promise.resolve(
        body === undefined
          ? new Response('missing', { status: 500 })
          : new Response(body),
      )
    }),
  )
  const failures = docsRun()
  const lookup = await geminiModelPricing(undefined, failures)
  const card = rateCardSchema.parse(lookup('gemini-omni-1.2-flash').pricing)
  const duration = card.inputs.video_output_tokens
  expect(
    duration?.kind === 'number' && duration.estimate?.inputs.duration,
  ).not.toHaveProperty('default')
  expect(() => priceDetailed(card)).toThrow(/cannot be estimated/)
  expect(
    priceDetailed(card, { duration: '10s', resolution: '720p' }).amount,
  ).toBeCloseTo(0.69504, 5)
  expect(failures.failed).toBe(1)
})
