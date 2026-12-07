import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { price } from '@modelschemas/rate-card'

import {
  compileSeedAudio15Card,
  parseSeedAudio15Rates,
} from './byteplus-audio-generation.ts'

const SOURCE = { url: 'https://x', hash: 'h', extractedAt: '2026-12-04' }

// The "Audio generation models" section of the live page, 2026-12-07.
const SECTION = readFileSync(
  new URL(
    './fixtures/byteplus-audio-generation-pricing.md.txt',
    import.meta.url,
  ),
  'utf8',
)

function section(): string {
  return SECTION
}

describe('Seed Audio 1.5 card', () => {
  const card = compileSeedAudio15Card(parseSeedAudio15Rates(section()), SOURCE)

  it('bills one minute of the named task', () => {
    expect(
      price(card, {}, { duration_ms: 60_000, task: 'text-to-audio' }),
    ).toBeCloseTo(0.15, 10)
    expect(
      price(card, {}, { duration_ms: 60_000, task: 'audio-track-separation' }),
    ).toBeCloseTo(0.05, 10)
    expect(
      price(
        card,
        {},
        { duration_ms: 60_000, task: 'multimodal-reference-with-video' },
      ),
    ).toBeCloseTo(0.9, 10)
  })

  it('refuses a price when the task is omitted', () => {
    expect(() => price(card, {}, { duration_ms: 60_000 })).toThrow()
  })

  it('throws when the section or a task row is missing', () => {
    expect(() => parseSeedAudio15Rates('## Chat models\n')).toThrow(
      /Audio generation models/,
    )
    expect(() =>
      parseSeedAudio15Rates(section().replace('usage.duration_ms', 'tokens')),
    ).toThrow(/duration_ms/)
    expect(() =>
      parseSeedAudio15Rates(
        section().replace('| ^^ | Audio track separation | $0.05 |\n', ''),
      ),
    ).toThrow(/missing audio-track-separation/)
    expect(() =>
      parseSeedAudio15Rates(section().replace('(per minute)', '(per second)')),
    ).toThrow(/per minute/)
    expect(() =>
      parseSeedAudio15Rates(section().replace('$0.90', 'TBD')),
    ).toThrow(/unreadable row/)
  })
})
