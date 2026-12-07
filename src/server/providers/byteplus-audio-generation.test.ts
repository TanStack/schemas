import { describe, expect, it } from 'vitest'

import { price } from '@modelschemas/rate-card'

import {
  compileSeedAudio15Card,
  parseSeedAudio15Rates,
} from './byteplus-audio-generation.ts'

const SOURCE = { url: 'https://x', hash: 'h', extractedAt: '2026-12-04' }

function section(extra = ''): string {
  return [
    '## Audio generation models',
    '',
    'Billed on usage.duration_ms.',
    'Audio track separation is billed separately for each output track.',
    'A composite track counts as one output track.',
    '',
    '| Model name | Task | Online inference |',
    '| --- | --- | --- |',
    '| dola-seed-audio-1-5 | Text-to-audio | $0.15 |',
    '| ^^ | Multimodal reference-to-audio (input without video) | $0.15 |',
    '| ^^ | Multimodal reference-to-audio (input with video) | $0.90 |',
    '| ^^ | Video translation and dubbing | $0.60 |',
    '| ^^ | Audio track separation | $0.05 |',
    extra,
    '',
  ].join('\n')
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
  })
})
