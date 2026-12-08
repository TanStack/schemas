import { describe, expect, it } from 'vitest'

import { price, priceDetailed, verifyExamples } from '@modelschemas/rate-card'
import type { RateCard } from '@modelschemas/rate-card'

import {
  compileFalImageTokenCard,
  silentZeroTokenCard,
} from './fal-image-token-rate.ts'
import { priceFalNamedSection } from './fal-unit-rate.ts'

const SOURCE: RateCard['source'] = {
  url: 'https://fal.ai/models/google/nano-banana-2.1/llms.txt',
  hash: 'a'.repeat(64),
  extractedAt: '2026-12-07T00:00:00.000Z',
}

const NOTES = {
  url: 'https://fal.ai/models/google/nano-banana-2.1',
  hash: 'b'.repeat(64),
}

/** llms.txt Pricing, google/nano-banana-2.1, checked 2026-12-07. */
const NANO = `## Pricing

Text/thinking tokens (per 1M): **$1.764** input, **$8.823** output.
 Image tokens (per 1M): **$1.764** input, **$35.294** output. Changing the **resolution** parameter significantly affects cost. See the description at the bottom of this page for more details on how much canonical image sizes cost.

For more details, see [fal.ai pricing](https://fal.ai/pricing).`

const NANO_EDIT = NANO.replace(
  'affects cost.',
  'affects cost; by default we use **1K**.',
)

/** Model-page article sentences, not the Pricing section. */
const NANO_PAGE = `
Google lists output images at about 1,120 tokens at 1K, 1,680 at 2K, and 3,780 at 4K.
1K is the default.
`

const NANO_EDIT_PAGE = `
Google lists output images at about 1,120 tokens at 1K, 1,680 at 2K, and 3,780 at 4K.
Each input image is about 1,120 tokens, roughly $0.002.
`

/** llms.txt Pricing, openai/gpt-image-2.6/flare, checked 2026-12-07. */
const GPT = `## Pricing

Text tokens (per 1M): **$5.00** input, **$1.25** cached, **$10.00** output.
Image tokens (per 1M): **$8.00** input, **$2.00** cached, **$30.00** output. Changing the **quality** parameter significantly affects cost; by default we use **high**.
See the description at the bottom of this page for more details on how much canonical image sizes cost. Total cost is rounded up to the closest hundredth of a cent ($0.0001.)
`

/** Model-page table, gpt-image-2.6 flare edit, checked 2026-12-07. Image output only. */
const GPT_PAGE = `
| Output size | low | medium | high | xhigh | max |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1024×768 | $0.01689 | $0.02979 | $0.03612 | $0.06420 | $0.14445 |
| **1024×1024 — square** | $0.02469 | $0.04347 | $0.05268 | $0.09366 | $0.21072 |
| 1024×1536 | $0.01992 | $0.03396 | $0.04116 | $0.07377 | $0.16464 |

The default quality is **high**.
Each reference contributes image-input tokens. Its cost depends on token usage rather than a fixed fee per uploaded image.
`

const LITE = `Text tokens (per 1M): **$0.3125** input, **$1.875** output. Image tokens (per 1M): **$0.3125** input, **$37.50** output. Output images are generated at a fixed 1K (1024x1024px)`

const NANO_PROPS = new Set(['prompt', 'resolution', 'num_images'])
const EDIT_PROPS = new Set([...NANO_PROPS, 'image_urls'])
const GPT_PROPS = new Set(['prompt', 'image_size', 'quality', 'num_images'])

describe('compileFalImageTokenCard', () => {
  it('prices nano banana output tokens from the stated resolution schedule', () => {
    const card = compileFalImageTokenCard(NANO, NANO_PROPS, SOURCE, {
      ...NOTES,
      text: NANO_PAGE,
    })
    expect(card).not.toBeNull()
    expect(card && verifyExamples(card).every((result) => result.ok)).toBe(true)
    const output = card?.inputs.image_output_tokens
    expect(output).toMatchObject({ bound: 'usage', kind: 'number' })
    expect(output && 'default' in output).toBe(false)
    expect(
      output?.kind === 'number' && output.estimate?.inputs.resolution,
    ).toMatchObject({
      default: '1K',
      values: ['1K', '2K', '4K'],
    })
    // Unstated text and thinking stay 0 and are named as defaults, not a $0 total.
    const priced = card && priceDetailed(card, { num_images: 1 })
    expect(priced && priced.amount).toBeCloseTo((1120 * 35.294) / 1e6, 8)
    expect(priced?.estimated).toEqual(['image_output_tokens'])
    expect(priced?.defaulted).toContain('text_input_tokens')
    expect(priced?.defaulted).not.toContain('image_output_tokens')
    const fourK =
      card && priceDetailed(card, { resolution: '4K', num_images: 2 })
    expect(fourK && fourK.amount).toBeCloseTo((2 * 3780 * 35.294) / 1e6, 8)
    // A supplied usage count wins over the estimate.
    expect(
      card &&
        price(
          card,
          {},
          {
            text_input_tokens: 0,
            text_output_tokens: 0,
            image_input_tokens: 0,
            image_output_tokens: 1_000_000,
          },
        ),
    ).toBeCloseTo(35.294, 8)
  })

  it('estimates edit input images from the stated per-image token count', () => {
    const card = compileFalImageTokenCard(NANO_EDIT, EDIT_PROPS, SOURCE, {
      ...NOTES,
      url: 'https://fal.ai/models/google/nano-banana-2.1/edit',
      text: NANO_EDIT_PAGE,
    })
    const input = card?.inputs.image_input_tokens
    expect(input?.kind === 'number' && input.estimate).toBeTruthy()
    const priced =
      card &&
      priceDetailed(card, {
        resolution: '1K',
        num_images: 1,
        image_urls: ['https://example.com/a.png', 'https://example.com/b.png'],
      })
    expect(priced && priced.amount).toBeCloseTo(
      (1120 * 35.294 + 2 * 1120 * 1.764) / 1e6,
      8,
    )
    expect(priced?.estimated).toEqual([
      'image_input_tokens',
      'image_output_tokens',
    ])
  })

  it('does not invent a token count the page does not state', () => {
    const lite = compileFalImageTokenCard(LITE, NANO_PROPS, SOURCE)
    expect(lite?.inputs.image_output_tokens).toMatchObject({
      kind: 'number',
      bound: 'usage',
    })
    expect(lite?.inputs.image_output_tokens).not.toHaveProperty('default')
    expect(lite?.inputs.image_output_tokens).not.toHaveProperty('estimate')
    expect(
      () => lite && priceDetailed(lite, { num_images: 1, resolution: '1K' }),
    ).toThrow(/required/)

    const gpt = compileFalImageTokenCard(GPT, GPT_PROPS, SOURCE)
    expect(gpt?.inputs.image_output_tokens).not.toHaveProperty('default')
    expect(gpt?.inputs.text_cached_tokens).toMatchObject({ kind: 'number' })
    expect(gpt && verifyExamples(gpt).every((result) => result.ok)).toBe(true)
  })

  it('estimates GPT image output from the stated size and quality table', () => {
    const card = compileFalImageTokenCard(GPT, GPT_PROPS, SOURCE, {
      ...NOTES,
      url: 'https://fal.ai/models/openai/gpt-image-2.6/flare/edit',
      text: GPT_PAGE,
    })
    expect(card && verifyExamples(card).every((result) => result.ok)).toBe(true)
    // The table is image output only, before the stated $0.0001 round-up.
    const priced =
      card &&
      priceDetailed(card, {
        image_size: { width: 1024, height: 1024 },
        num_images: 1,
      })
    expect(priced?.estimated).toEqual(['image_output_tokens'])
    expect(priced?.defaulted).toContain('quality')
    expect(priced && priced.amount).toBeCloseTo(0.0527, 8)
    const low =
      card &&
      priceDetailed(card, {
        image_size: { width: 1024, height: 768 },
        quality: 'low',
      })
    expect(low && low.amount).toBeCloseTo(0.0169, 8)
    // A size the table does not list is not guessed.
    expect(
      () =>
        card &&
        priceDetailed(card, { image_size: { width: 512, height: 512 } }),
    ).toThrow(/cannot be estimated/)
  })

  it('leaves chat token sections and per-image rates to the other compilers', () => {
    expect(
      compileFalImageTokenCard(
        '- **Price**: $0.01 per 1000 output tokens',
        new Set(),
        SOURCE,
      ),
    ).toBeNull()
    expect(
      compileFalImageTokenCard(
        'Your request will cost **$0.08** per image.',
        new Set(),
        SOURCE,
      ),
    ).toBeNull()
    const seed = priceFalNamedSection(
      'Your request will cost **$0.0001** per 1000 units. For inputs under 128k tokens, the units per input token is 1. For inputs of over 128k tokens, 2 units will be charged per token. Similarly, each output token costs 4 units, provided the total output length (reasoning + output) is under 128k tokens, and 8 units per token otherwise.',
      new Set(),
      SOURCE,
    )
    expect(seed?.inputs.input_tokens).toBeTruthy()
    expect(seed?.inputs.image_output_tokens).toBeUndefined()
    expect(
      priceFalNamedSection(NANO, NANO_PROPS, SOURCE, {
        ...NOTES,
        text: NANO_PAGE,
      })?.inputs.image_output_tokens,
    ).toMatchObject({ kind: 'number' })
  })
})

describe('silentZeroTokenCard', () => {
  it('matches a stored image card whose token levers all default to 0', () => {
    const card = compileFalImageTokenCard(LITE, new Set(), SOURCE)
    expect(card).not.toBeNull()
    expect(silentZeroTokenCard(card)).toBe(false)
    if (!card) return
    const zeroed: RateCard = {
      ...card,
      inputs: Object.fromEntries(
        Object.entries(card.inputs).map(([name, input]) => [
          name,
          input.kind === 'number' ? { ...input, default: 0 } : input,
        ]),
      ),
    }
    expect(silentZeroTokenCard(zeroed)).toBe(true)
    expect(
      silentZeroTokenCard({
        ...zeroed,
        inputs: {
          input_tokens: {
            param: 'input_tokens',
            bound: 'usage',
            kind: 'number',
          },
          output_tokens: {
            param: 'output_tokens',
            bound: 'usage',
            kind: 'number',
          },
        },
      }),
    ).toBe(false)
  })
})
