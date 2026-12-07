import { describe, expect, it } from 'vitest'

import { price, priceDetailed } from '@modelschemas/rate-card'

import type { ByteplusDoc } from './byteplus-pricing.ts'
import { pricingContent } from './byteplus-pricing.ts'
import { docFixtureHtml } from './fixtures/byteplus-doc.ts'
import {
  compileSeedAudioCard,
  compileTts3Card,
  parseSeedAsrRate,
  parseSeedAudioCap,
  parseSeedAudioRate,
  parseSpeechRates,
  parseTts3Rate,
} from './byteplus-speech-pricing.ts'
import asrPricing from './fixtures/byteplus-asr-pricing.json'
import audioPricing from './fixtures/byteplus-audio-pricing.json'

// The two billing pages' `curDoc.Content`, read 2026-11-17.
const audioDoc = audioPricing as unknown as ByteplusDoc
const asrDoc = asrPricing as unknown as ByteplusDoc
/** The `original_duration` line of the API page, as its op reads. */
const apiDoc: ByteplusDoc = {
  data: {
    '0': {
      ops: [
        {
          insert:
            "Duration of the model's original output audio (in seconds). This is also the duration used for billing, with a maximum of 120s.\n",
        },
      ],
    },
  },
}

const SOURCE = { url: 'https://x', hash: 'h', extractedAt: '2026-11-17' }

describe('byteplus speech pricing pages', () => {
  it('reads Seed Audio 1.0 at $0.15 per minute', () => {
    expect(parseSeedAudioRate(audioDoc)).toBe(0.0025)
  })

  it('reads each ASR mode and picks fast mode for seed-asr', () => {
    expect(parseSpeechRates(asrDoc).map((rate) => rate.label)).toEqual([
      'Streaming ASR',
      'Audio File ASR',
      'Audio File ASR Fast Mode',
    ])
    // $0.36 per hour.
    expect(parseSeedAsrRate(asrDoc)).toBe(0.0001)
  })

  it('reads the 120 second billing maximum off the API page', () => {
    expect(parseSeedAudioCap(apiDoc)).toBe(120)
  })

  it('throws rather than pricing a page it cannot read', () => {
    expect(() => parseSeedAudioRate(asrDoc)).toThrow(/3 price tables/)
    expect(() => parseSeedAsrRate(audioDoc)).toThrow(/0 "Audio File ASR Fast/)
    expect(() => parseSeedAudioCap(audioDoc)).toThrow(/maximum of Ns/)
    const perMonth = JSON.parse(
      JSON.stringify(audioDoc).replace('minute\\n', 'month\\n'),
    ) as ByteplusDoc
    expect(() => parseSeedAudioRate(perMonth)).toThrow(/unreadable/)
  })
})

const TTS3_RULES = [
  'Each Chinese character counts as two',
  'Each English or Greek letter, punctuation mark, special symbol, space, or carriage return counts as one character',
  'Speech Synthesis Markup Language (SSML) characters count toward billing',
  'Audio tag characters also count toward billing at USD 20 / million characters',
]

function ttsBillingDoc(
  blocks: Array<string | Array<Array<string>>>,
): ByteplusDoc {
  return JSON.parse(
    pricingContent(docFixtureHtml(blocks), 'tts fixture'),
  ) as ByteplusDoc
}

function tts3Fixture(
  rate = '$20',
  rules: Array<string> = TTS3_RULES,
): ByteplusDoc {
  return ttsBillingDoc([
    'TTS 3.0 Pricing',
    [
      ['Payment', 'Fee (USD)', 'Unit'],
      ['Pay-as-you-go', rate, 'USD / million characters'],
    ],
    'TTS 2.0 Pricing',
    [
      ['Payment', 'Package', 'Fee (USD)', 'Unit', 'Valid Period'],
      ['Pay-as-you-go', '-', '$30', 'USD / million characters', '-'],
    ],
    ...rules,
  ])
}

describe('TTS 3.0 card', () => {
  it('reads the 3.0 pay-as-you-go row and ignores the 2.0 row', () => {
    expect(parseTts3Rate(tts3Fixture())).toBe(20)
  })

  it('bills a million characters at the published rate', () => {
    const card = compileTts3Card(20, SOURCE)
    expect(price(card, {}, { characters: 1_000_000 })).toBe(20)
    expect(price(card, {}, { characters: 2 })).toBe(0.00004)
  })

  it('throws when the 3.0 table or a character rule is missing', () => {
    expect(() =>
      parseTts3Rate(
        ttsBillingDoc([
          'TTS 2.0 Pricing',
          [
            ['Payment', 'Fee (USD)', 'Unit'],
            ['Pay-as-you-go', '$30', 'USD / million characters'],
          ],
          ...TTS3_RULES,
        ]),
      ),
    ).toThrow(/0 TTS 3.0/)
    expect(() =>
      parseTts3Rate(tts3Fixture('$20', TTS3_RULES.slice(0, 3))),
    ).toThrow(/no longer states/)
  })
})

describe('Seed Audio card', () => {
  const card = compileSeedAudioCard(
    0.0025,
    { seconds: 120, url: 'https://api', hash: 'c' },
    SOURCE,
  )

  it('bills the seconds the response reports', () => {
    expect(price(card, {}, { original_duration: 60 })).toBeCloseTo(0.15, 12)
  })

  it('labels the 120 second maximum as an estimate when none are given', () => {
    const held = priceDetailed(card, {}, {})
    expect(held.estimated).toEqual(['original_duration'])
    expect(held.amount).toBeCloseTo(0.3, 12)
  })
})
