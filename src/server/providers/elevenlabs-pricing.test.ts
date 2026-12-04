import { cardParams, price, priceDetailed } from '@modelschemas/rate-card'
import { describe, expect, it } from 'vitest'

import { parseStoredRateCard } from '../rate-card.ts'
import {
  ELEVENLABS_ISOLATOR_ID,
  compileElevenLabsCards,
  parseElevenLabsPrices,
} from './elevenlabs-pricing.ts'

const SOURCE = {
  url: 'https://elevenlabs.io/pricing/api',
  hash: 'a'.repeat(64),
  extractedAt: '2026-12-04T00:00:00.000Z',
}

/** Product-card headlines in the shape the 2026-12-04 page publishes. */
const CARDS = [
  'v4 Text to Speech New $0.08 Price per 1K characters Get started',
  'v4 Turbo Text to Speech New $0.04 Price per 1K characters Get started',
  'v3 Text to Speech $0.08 Price per 1K characters Get started',
  'v3 Conversational Text to Speech $0.04 Price per 1K characters Get started',
  'v2 Multilingual Text to Speech $0.08 Price per 1K characters Get started',
  'Flash / Turbo Text to Speech $0.04 Price per 1K characters Get started',
  'Scribe v3 Speech to Text New $0.20 Price per hour Get started',
  'Scribe v3 Live Speech to Text New $0.22 Price per hour Get started',
  'Scribe v2 Speech to Text $0.20 Price per hour Get started',
  'Scribe v2 Medical Speech to Text $0.20 Price per hour Get started',
  'Scribe v2 Realtime Speech to Text $0.22 Price per hour Get started',
  'Music Music Generation $0.15 Price per minute Get started',
  'Voice Isolator Audio Processing $0.12 Price per minute Get started',
  'Voice Changer Audio Processing $0.12 Price per minute Get started',
  'Sound Effects Audio Generation $0.12 Price per minute Get started',
].join(' ')

const FAQ = [
  'The Text to Speech API costs $0.08 per 1,000 characters on Eleven v4 , v3, and Multilingual v2, and $0.04 on Eleven v4 Turbo, v3 Conversational, and Flash and Turbo models.',
  'Batch transcription with Scribe v3, Scribe v2 or Scribe v2 Medical costs $0.20 per hour. Realtime with Scribe v3 Live or Scribe v2 Realtime costs $0.22 per hour.',
  'Eleven Music is $0.15 per minute plus $1.50 per finetune. Sound Effects, Voice Changer and Voice Isolator are each $0.12 per minute.',
].join(' ')

const PAGE = `${CARDS} ${FAQ} Files up to 500MB/1 hour long $0.08~$0.08/minute`

function cardsFrom(page: string) {
  return compileElevenLabsCards(page, SOURCE)
}

describe('elevenlabs prices', () => {
  const cards = cardsFrom(PAGE)

  it('bills the published unit on each lever', () => {
    expect(price(cards.music_v2_5!, { music_length_ms: 60_000 })).toBeCloseTo(
      0.15,
      6,
    )
    expect(price(cards.eleven_v3!, {}, { characters: 1000 })).toBeCloseTo(
      0.08,
      6,
    )
    expect(
      price(cards.eleven_v3_conversational!, {}, { characters: 1000 }),
    ).toBeCloseTo(0.04, 6)
    expect(
      price(cards.eleven_flash_v2_5!, {}, { characters: 1000 }),
    ).toBeCloseTo(0.04, 6)
    expect(price(cards.scribe_v2!, {}, { seconds: 3600 })).toBeCloseTo(0.2, 6)
    expect(price(cards.scribe_v2_realtime!, {}, { seconds: 3600 })).toBeCloseTo(
      0.22,
      6,
    )
    expect(
      price(cards.eleven_multilingual_sts_v2!, {}, { seconds: 60 }),
    ).toBeCloseTo(0.12, 6)
    expect(
      price(cards.eleven_text_to_sound_v2!, { duration_seconds: 60 }),
    ).toBeCloseTo(0.12, 6)
    expect(parseStoredRateCard(cards.eleven_v3)).not.toBeNull()
    expect(parseStoredRateCard(cards[ELEVENLABS_ISOLATOR_ID])).not.toBeNull()
  })

  it('binds music and sound effects to the request, and text and audio to usage', () => {
    expect(cardParams(cards.music_v2_5!).request).toEqual(['music_length_ms'])
    expect(cardParams(cards.eleven_text_to_sound_v3!).request).toEqual([
      'duration_seconds',
    ])
    expect(cardParams(cards.eleven_v3!).usage).toEqual(['characters'])
    expect(cardParams(cards.scribe_v2!).usage).toEqual(['seconds'])
    expect(cardParams(cards.eleven_english_sts_v2!).usage).toEqual(['seconds'])
  })

  it('estimates the isolator at the published one-hour file cap', () => {
    const card = cards[ELEVENLABS_ISOLATOR_ID]!
    const held = priceDetailed(card, {}, {})
    expect(held.estimated).toEqual(['seconds'])
    expect(held.amount).toBeCloseTo(7.2, 6)
    const billed = priceDetailed(card, {}, { seconds: 60 })
    expect(billed.estimated).toEqual([])
    expect(billed.amount).toBeCloseTo(0.12, 6)
  })

  it('still prices the isolator per second when the file cap is unstated', () => {
    const card = cardsFrom(`${CARDS} ${FAQ}`)[ELEVENLABS_ISOLATOR_ID]!
    expect(card.inputs.seconds).not.toHaveProperty('estimate')
    expect(price(card, {}, { seconds: 60 })).toBeCloseTo(0.12, 6)
  })

  it('leaves voice design and unnamed speech models unpriced', () => {
    expect(cards.eleven_ttv_v3).toBeUndefined()
    expect(cards.eleven_multilingual_ttv_v2).toBeUndefined()
    expect(cards.scribe_v1).toBeUndefined()
    expect(cards.eleven_monolingual_v1).toBeUndefined()
    expect(cards.eleven_multilingual_v1).toBeUndefined()
    expect(cards.eleven_english_sts_v1).toBeUndefined()
  })

  it('refuses the old FAQ summary that is not a product price', () => {
    const summary =
      'Text to Speech $0.08 per 1,000 characters (multilingual models) or $0.04 (Flash/Turbo). Speech to Text $0.22 per hour.'
    expect(() => parseElevenLabsPrices(summary)).toThrow(/product card/)
  })

  it('refuses a page that drops a priced product', () => {
    expect(() => parseElevenLabsPrices(FAQ)).toThrow(/product card/)
  })

  it('refuses a product card that disagrees with the FAQ', () => {
    const conflict = PAGE.replace(
      'v3 Text to Speech $0.08',
      'v3 Text to Speech $0.10',
    )
    expect(() => parseElevenLabsPrices(conflict)).toThrow(/disagrees/)
  })

  it('refuses an unreadable isolator file cap', () => {
    expect(() =>
      parseElevenLabsPrices(PAGE.replace('500MB/1 hour', '500MB/0 hour')),
    ).toThrow(/file cap/)
  })
})
