import { describe, expect, it } from 'vitest'

import { price, priceDetailed } from '@modelschemas/rate-card'
import type { RateCard, RateCardEstimate } from '@modelschemas/rate-card'
import { rateCardSchema } from '@modelschemas/rate-card/schema'

import { compileFalUnitCard } from './fal-unit-rate.ts'
import {
  SYNC_BILLING_URL,
  loadFalMinutesDocs,
  syncCutOffMethod,
  withMinutesEstimate,
} from './fal-minutes-estimate.ts'

const PAGE = `# Billing

With \`sync_mode: "cut_off"\`, the processed duration is the shorter of the video and audio tracks. Billing uses that processed duration, rather than charging for the discarded part of the longer track. For example, a 10-second video with 30 seconds of audio processes and bills 10 seconds.

Other modes are not described.
`

const SECTION = '- **Price**: $8 per minutes'
const SOURCE: RateCardEstimate['source'] = {
  url: SYNC_BILLING_URL,
  hash: 'a'.repeat(64),
}

function unitCard(): RateCard {
  const card = compileFalUnitCard(SECTION, new Set(), {
    url: 'https://fal.ai/models/fal-ai/sync-lipsync/v3/llms.txt',
    hash: 'b'.repeat(64),
    extractedAt: '2026-09-23T10:00:10.000Z',
  })
  if (card === null) throw new Error('unit card did not compile')
  return card
}

const SYNC_MODE = {
  type: 'string',
  enum: ['cut_off', 'loop', 'bounce', 'silence', 'remap'],
  default: 'cut_off',
}
const LIPSYNC = {
  video_url: { type: 'string' },
  audio_url: { type: 'string' },
  sync_mode: SYNC_MODE,
}

describe('withMinutesEstimate (#765)', () => {
  it('reads the cut_off shorter-track sentence and hashes it', async () => {
    expect(syncCutOffMethod(PAGE)).toMatch(/shorter of the video and audio/)
    expect(() => syncCutOffMethod('billed per frame')).toThrow(/cut_off/)
    const docs = await loadFalMinutesDocs((url) =>
      Promise.resolve(url === SYNC_BILLING_URL ? PAGE : null),
    )
    expect(docs.source.url).toBe(SYNC_BILLING_URL)
    expect(docs.source.hash).toMatch(/^[0-9a-f]{64}$/)
    await expect(
      loadFalMinutesDocs(() => Promise.resolve(null)),
    ).rejects.toThrow(/404/)
  })

  it('estimates minutes as the shorter track divided by 60', () => {
    const card = withMinutesEstimate(unitCard(), SECTION, LIPSYNC, SOURCE)
    expect(rateCardSchema.safeParse(card).success).toBe(true)
    // 10s video + 30s audio bills 10 seconds: $8 * 10/60.
    expect(
      priceDetailed(card, { video_duration: 10, audio_duration: 30 }),
    ).toMatchObject({ amount: 8 * (10 / 60), estimated: ['minutes'] })
    expect(
      priceDetailed(card, { video_duration: 30, audio_duration: 10 }).amount,
    ).toBeCloseTo(8 * (10 / 60))
    // The schema default is cut_off, so an omitted mode still estimates.
    expect(
      priceDetailed(card, {
        video_duration: 10,
        audio_duration: 30,
        sync_mode: 'cut_off',
      }).amount,
    ).toBeCloseTo(8 * (10 / 60))
    // loop has no published length. The billed minutes still win.
    expect(() =>
      priceDetailed(card, {
        video_duration: 10,
        audio_duration: 30,
        sync_mode: 'loop',
      }),
    ).toThrow(/cannot be estimated/)
    expect(priceDetailed(card, {}, { minutes: 1 })).toMatchObject({
      amount: 8,
      estimated: [],
    })
    expect(() => price(card)).toThrow(/required/)
  })

  it('uses the only track when the schema has one media URL', () => {
    const card = withMinutesEstimate(
      unitCard(),
      SECTION,
      { video_url: { type: 'string' } },
      SOURCE,
    )
    expect(card.inputs.minutes).toMatchObject({
      estimate: {
        inputs: { video_duration: { param: 'video_duration' } },
      },
    })
    expect(priceDetailed(card, { video_duration: 30 }).amount).toBeCloseTo(
      8 * 0.5,
    )
    const audio = withMinutesEstimate(
      unitCard(),
      SECTION,
      { audio_url: { type: 'string' } },
      SOURCE,
    )
    expect(priceDetailed(audio, { audio_duration: 15 }).amount).toBeCloseTo(
      8 * 0.25,
    )
  })

  it('drops the estimate without cut_off, a duration field, or media URLs', () => {
    const stored = withMinutesEstimate(unitCard(), SECTION, LIPSYNC, SOURCE)
    expect(
      withMinutesEstimate(
        stored,
        SECTION,
        { video_url: {}, audio_url: {}, sync_mode: { enum: ['loop'] } },
        SOURCE,
      ),
    ).toEqual(unitCard())
    expect(
      withMinutesEstimate(
        stored,
        SECTION,
        { ...LIPSYNC, duration: {} },
        SOURCE,
      ),
    ).toEqual(unitCard())
    expect(withMinutesEstimate(stored, SECTION, {}, SOURCE)).toEqual(unitCard())
    expect(
      withMinutesEstimate(
        stored,
        '- **Price**: $8 per minutes of input video',
        LIPSYNC,
        SOURCE,
      ),
    ).toEqual(unitCard())
  })

  it('leaves a card that is not a lone minutes lever untouched', () => {
    const card = unitCard()
    card.inputs.seconds = { param: 'seconds', kind: 'number', bound: 'usage' }
    expect(withMinutesEstimate(card, SECTION, LIPSYNC, SOURCE)).toBe(card)
  })
})
