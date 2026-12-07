import { describe, expect, it } from 'vitest'

import { priceDetailed, verifyExamples } from '@modelschemas/rate-card'
import type { RateCard } from '@modelschemas/rate-card'

import {
  compileFalUnitCard,
  parseFalUnitRate,
  priceFalNamedSection,
  usdAmounts,
} from './fal-unit-rate.ts'

const SOURCE: RateCard['source'] = {
  url: 'https://fal.ai/models/fal-ai/x/llms.txt',
  hash: 'a'.repeat(64),
  extractedAt: '2026-09-21T06:00:00.000Z',
}

function compile(section: string, properties: Array<string> = []) {
  return compileFalUnitCard(section, new Set(properties), SOURCE)
}

describe('usdAmounts', () => {
  it('reads plain, bold, and suffix-$ spellings', () => {
    expect(usdAmounts('$0.04')).toEqual([0.04])
    expect(usdAmounts('$**0.04**')).toEqual([0.04])
    expect(usdAmounts('**0.17** $')).toEqual([0.17])
    expect(usdAmounts('**$0.08** per image')).toEqual([0.08])
  })

  it('ignores zeros and sections with no price', () => {
    expect(usdAmounts('- **Price**: $0 per compute seconds')).toEqual([])
    expect(usdAmounts('See [fal.ai pricing](https://fal.ai/pricing).')).toEqual(
      [],
    )
  })
})

describe('parseFalUnitRate', () => {
  it('reads the common FAL price line', () => {
    expect(parseFalUnitRate('- **Price**: $0.04 per megapixels')).toMatchObject(
      { amount: 0.04, count: 1, param: 'megapixels' },
    )
    expect(
      parseFalUnitRate('- **Price**: $0.05 per 1000 characters'),
    ).toMatchObject({ amount: 0.05, count: 1000, param: 'characters' })
    expect(parseFalUnitRate('- **Price**: $0 per compute seconds')).toBeNull()
  })

  it('reads prose rates, slashes, and bold money', () => {
    expect(
      parseFalUnitRate('Your request will cost **$0.08** per image.'),
    ).toMatchObject({ amount: 0.08, param: 'images' })
    expect(
      parseFalUnitRate('it will cost **$0.045/sec** of generated video.'),
    ).toMatchObject({ amount: 0.045, param: 'seconds' })
    expect(parseFalUnitRate('- **Price**: $**0.04** per images')).toMatchObject(
      { amount: 0.04, param: 'images' },
    )
    expect(
      parseFalUnitRate('- **Price**: **0.17** $ per second'),
    ).toMatchObject({ amount: 0.17, param: 'seconds' })
    expect(
      parseFalUnitRate(
        'Generation will cost **$0.025** per output video second.',
      ),
    ).toMatchObject({ amount: 0.025, param: 'video_seconds' })
  })

  it('ignores the "for $1.00 you can run this N times" restatement', () => {
    expect(
      parseFalUnitRate(
        'Your request will cost **$0.039** per image. For **$1.00**, you can run this model **25 times.**',
      ),
    ).toMatchObject({ amount: 0.039, param: 'images' })
  })

  it('refuses anything with more than one rate, or an unknown unit', () => {
    expect(
      parseFalUnitRate(
        'Video costs **$0.025** per second at **480p**, and **$0.08** per second at **1080p**.',
      ),
    ).toBeNull()
    expect(
      parseFalUnitRate(
        'Your request will cost **$0.08** per image. If web search is used, an additional $0.015 will be charged.',
      ),
    ).toBeNull()
    expect(parseFalUnitRate('- **Price**: $0.02 per widgets')).toBeNull()
    expect(parseFalUnitRate('- **Price**: $0.02 per ')).toBeNull()
  })

  it('refuses a rate with a multiplier clause, but not a size (#764)', () => {
    expect(
      parseFalUnitRate(
        'Your request will cost $0.0003 per output second. Thinking-enabled requests run at 2×.',
      ),
    ).toBeNull()
    expect(
      parseFalUnitRate('$0.01 per image. HD requests are billed at 1.5x.'),
    ).toBeNull()
    expect(
      parseFalUnitRate('- **Price**: $0.05 per images\n\nOutput is 1920x1080.'),
    ).toMatchObject({ amount: 0.05, param: 'images' })
  })
})

describe('compileFalUnitCard', () => {
  it('synthesizes a one-unit example that verifies against the quote', () => {
    const card = compile('- **Price**: $0.04 per megapixels')
    expect(card).not.toBeNull()
    if (!card) return
    expect(card.examples).toEqual([
      {
        params: { megapixels: 1 },
        usd: 0.04,
        quote: '- **Price**: $0.04 per megapixels',
      },
    ])
    expect(card.inputs.megapixels).toMatchObject({ bound: 'usage' })
    expect(verifyExamples(card).every((result) => result.ok)).toBe(true)
  })

  it('prices the quoted denominator, not one of it', () => {
    const card = compile('- **Price**: $0.05 per 1000 characters')
    expect(card?.examples[0]).toMatchObject({
      params: { characters: 1000 },
      usd: 0.05,
    })
    expect(card && verifyExamples(card).every((r) => r.ok)).toBe(true)
  })

  it('binds to the request only when the endpoint really has that field', () => {
    expect(
      compile('- **Price**: $0.04 per images', ['images'])?.inputs.images,
    ).toMatchObject({ bound: 'request' })
    expect(
      compile('- **Price**: $0.04 per images', ['prompt'])?.inputs.images,
    ).toMatchObject({ bound: 'usage' })
  })

  it('estimates generated seconds from request duration, including its default (#763)', () => {
    const section =
      'Your request will cost **$0.0002** per second of generated audio. For **$1** you can generate 5,000 seconds (approximately 83.33 minutes) of music from lyrics.'
    const card = compileFalUnitCard(
      section,
      new Set(['prompt', 'duration']),
      SOURCE,
      new Map([['duration', 60]]),
    )
    expect(card?.inputs.seconds).toMatchObject({
      param: 'seconds',
      bound: 'usage',
      kind: 'number',
      estimate: {
        inputs: {
          duration: {
            param: 'duration',
            kind: 'number',
            bound: 'request',
            default: 60,
          },
        },
        value: { var: 'duration' },
        source: { url: SOURCE.url, hash: SOURCE.hash },
      },
    })
    expect(card && verifyExamples(card).every((result) => result.ok)).toBe(true)
    if (!card) return
    expect(priceDetailed(card, {}, {})).toMatchObject({
      amount: 0.012,
      estimated: ['seconds'],
      defaulted: ['duration'],
    })
    expect(priceDetailed(card, { duration: 10 }, {})).toMatchObject({
      amount: 0.002,
      estimated: ['seconds'],
      defaulted: [],
    })
    expect(priceDetailed(card, {}, { seconds: 5 })).toMatchObject({
      amount: 0.001,
      estimated: [],
    })
  })

  it('leaves a per-second rate the request duration does not describe as usage', () => {
    const card = compile('it will cost **$0.045/sec** of gpu time.', [
      'duration',
    ])
    expect(card?.inputs.seconds).toMatchObject({ bound: 'usage' })
    expect(
      card?.inputs.seconds?.kind === 'number' && card.inputs.seconds.estimate,
    ).toBeUndefined()
  })

  it('returns null for stubs and multi-rate tables', () => {
    expect(compile('- **Price**: $0 per compute seconds')).toBeNull()
    expect(
      compile(
        'Video costs **$0.025** per second at **480p**, and **$0.08** per second at **1080p**.',
      ),
    ).toBeNull()
  })
})

describe('priceFalNamedSection', () => {
  it('writes a card when the section names one dollar amount', () => {
    const card = priceFalNamedSection(
      '- **Price**: $0.3 per requests',
      new Set<string>(),
      SOURCE,
    )
    expect(card?.examples[0]).toMatchObject({
      params: { requests: 1 },
      usd: 0.3,
    })
    expect(card && verifyExamples(card).every((result) => result.ok)).toBe(true)
  })

  it('stays null when the section names no price', () => {
    const none = [
      '',
      'For more details, see [fal.ai pricing](https://fal.ai/pricing).',
      '- **Price**: $0 per compute seconds',
      '- **Price**: $0.00 per images',
    ]
    for (const section of none) {
      expect(priceFalNamedSection(section, new Set(), SOURCE)).toBeNull()
    }
  })

  it('does not invent a card for a named price with no single unit', () => {
    expect(
      priceFalNamedSection(
        'Your request will cost **$0.02** per image for 480p or **$0.03** per image for 720p.',
        new Set(),
        SOURCE,
      ),
    ).toBeNull()
    expect(
      priceFalNamedSection('- **Price**: $0.01 per widgets', new Set(), SOURCE),
    ).toBeNull()
  })
})
