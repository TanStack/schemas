import { describe, expect, it } from 'vitest'

import { compileTokenCard, price, priceDetailed } from '@modelschemas/rate-card'
import type { RateCard } from '@modelschemas/rate-card'
import { rateCardSchema } from '@modelschemas/rate-card/schema'

import { requestSchemaPropertyNames } from './fact-sources.ts'
import { parseGeminiPricing } from './gemini-pricing.ts'
import {
  clipSeconds,
  parseOmniEstimateDefaults,
  parseVideoOutputBilling,
  withVideoOutputEstimate,
} from './gemini-video-estimate.ts'

const FOOTNOTE_12 =
  'Billing is based on total output token consumption, calculated at a rate of 5,792 tokens per second of 720p video. Under Standard pricing ($12.00 per 1M tokens), this equates to an effective price of approximately $0.07 per second (~$0.70 for a 10s clip, ~$1.04 for a 15s clip; $0.023/s for 360p at 1,931 tokens/s; $0.104/s for 1080p with upsampling at 8,688 tokens/s; and $0.209/s for 4K with upsampling at 17,376 tokens/s).'

const FOOTNOTE_11 =
  'Billing is based on total output token consumption, calculated at a rate of 5,792 tokens per second of 720p video (approximately $0.10 per second).'

const GUIDE = `When you don't set the duration, the model defaults to 10 seconds.
The default resolution is 720p.`

function tokenCard(): RateCard {
  const card = compileTokenCard(
    {
      input_tokens: 1.5e-6,
      output_tokens: 9e-6,
      video_output_tokens: 12e-6,
    },
    [],
    {
      url: 'https://aistudio.google.com/docs/pricing.md',
      hash: 'c'.repeat(64),
      extractedAt: '2026-11-16T00:00:00.000Z',
    },
  )
  if (card === null) throw new Error('token card did not compile')
  return card
}

function estimated(
  footnote = FOOTNOTE_12,
  seconds = clipSeconds(3, 15),
  guide = GUIDE,
): RateCard {
  const billing = parseVideoOutputBilling(footnote)
  if (billing.status !== 'rates') throw new Error(billing.status)
  return withVideoOutputEstimate(tokenCard(), {
    tokensPerSecond: billing.tokensPerSecond,
    seconds,
    defaults: parseOmniEstimateDefaults(guide),
    source: {
      url: 'https://aistudio.google.com/docs/pricing.md',
      hash: 'd'.repeat(64),
    },
  })
}

const section = (id: string, footnote: string) => `## Omni

*[\`${id}\`](/docs/models/${id})*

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

${footnote}
`

describe('gemini video output estimate (#765)', () => {
  it('reads tokens per second by resolution, with 4K spelled 4k', () => {
    const billing = parseVideoOutputBilling(FOOTNOTE_12)
    expect(billing).toMatchObject({
      status: 'rates',
      tokensPerSecond: {
        '720p': 5792,
        '360p': 1931,
        '1080p': 8688,
        '4k': 17376,
      },
    })
    expect(parseVideoOutputBilling(FOOTNOTE_11)).toMatchObject({
      tokensPerSecond: { '720p': 5792 },
    })
    expect(
      parseVideoOutputBilling('Input price is $1.50 per 1M tokens.'),
    ).toEqual({ status: 'none' })
    expect(
      parseVideoOutputBilling(
        'calculated at a rate of tokens per second of 720p video',
      ),
    ).toEqual({ status: 'unreadable' })
  })

  it('prices a 10s 720p clip at the published video-output amount', () => {
    const card = estimated()
    expect(rateCardSchema.safeParse(card).success).toBe(true)
    expect(card.inputs.video_output_tokens).not.toHaveProperty('default')
    expect(card.inputs.input_tokens).toMatchObject({ default: 0 })
    expect(card.inputs.output_tokens).toMatchObject({ default: 0 })
    // 5792 * 10 * $12 / 1M = $0.69504. The guide's defaults fill the request.
    const priced = priceDetailed(card)
    expect(priced.amount).toBeCloseTo(0.69504, 5)
    expect(priced.estimated).toEqual(['video_output_tokens'])
    expect(priced.defaulted).toEqual(
      expect.arrayContaining([
        'input_tokens',
        'output_tokens',
        'duration',
        'resolution',
      ]),
    )
    expect(
      priceDetailed(card, { duration: '15s', resolution: '4k' }).amount,
    ).toBeCloseTo(15 * 17376 * 12e-6, 5)
    // A supplied token count wins, and price() never estimates.
    expect(
      priceDetailed(card, {}, { video_output_tokens: 1000 }).estimated,
    ).toEqual([])
    expect(() => price(card)).toThrow(/required/)
    // 1.1 states 720p only, and its page stops at 10s.
    const oneOne = estimated(FOOTNOTE_11, clipSeconds(3, 10))
    expect(() =>
      priceDetailed(oneOne, { duration: '10s', resolution: '1080p' }),
    ).toThrow(/cannot be estimated/)
    expect(priceDetailed(oneOne).amount).toBeCloseTo(10 * 5792 * 12e-6, 5)
  })

  it('keeps a required duration when the guide states no default in range', () => {
    const card = estimated(FOOTNOTE_12, clipSeconds(3, 8), 'No defaults here.')
    const duration = card.inputs.video_output_tokens
    expect(
      duration?.kind === 'number' && duration.estimate?.inputs.duration,
    ).not.toHaveProperty('default')
    expect(() => priceDetailed(card)).toThrow(/cannot be estimated/)
    expect(
      priceDetailed(card, { duration: '3s', resolution: '720p' }).amount,
    ).toBeCloseTo(3 * 5792 * 12e-6, 5)
  })

  it('omits an id whose footnote mentions tokens per second but does not parse', () => {
    const ok = parseGeminiPricing(section('gemini-omni-1.2-flash', FOOTNOTE_12))
    expect(
      ok.get('gemini-omni-1.2-flash')?.videoOutput?.tokensPerSecond,
    ).toMatchObject({
      '720p': 5792,
      '4k': 17376,
    })
    expect(ok.get('gemini-omni-1.2-flash')?.base.video_output_tokens).toBe(
      12e-6,
    )
    const broken = parseGeminiPricing(
      section(
        'gemini-omni-1.2-flash',
        'calculated at a rate of tokens per second of 720p video',
      ),
    )
    expect(broken.has('gemini-omni-1.2-flash')).toBe(false)
    const plain = parseGeminiPricing(
      section('gemini-2.5-flash', 'No video footnote.'),
    )
    expect(plain.get('gemini-2.5-flash')?.videoOutput).toBeUndefined()
  })

  it('promotes duration and resolution only from response_format', () => {
    const names = requestSchemaPropertyNames({
      properties: {
        model: { type: 'string' },
        response_format: { $ref: '#/$defs/VideoResponseFormat' },
        generationConfig: { properties: { duration: { type: 'string' } } },
      },
      $defs: {
        VideoResponseFormat: {
          properties: {
            duration: { type: 'string', enum: ['3s', '15s'] },
            resolution: { type: 'string', enum: ['720p', '4k'] },
          },
        },
      },
    })
    expect([...names].sort()).toEqual(
      [
        'duration',
        'generationConfig',
        'model',
        'resolution',
        'response_format',
      ].sort(),
    )
    expect(
      requestSchemaPropertyNames({
        properties: {
          generationConfig: { properties: { duration: { type: 'string' } } },
        },
      }).has('duration'),
    ).toBe(false)
  })
})
