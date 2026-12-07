import { describe, expect, it } from 'vitest'

import { price, priceDetailed } from '@modelschemas/rate-card'
import type { RateCard } from '@modelschemas/rate-card'
import { rateCardSchema } from '@modelschemas/rate-card/schema'

import {
  FAL_IMAGE_SIZE_PRESETS_URL,
  FAL_MEGAPIXEL_METHOD_URL,
  loadFalMegapixelDocs,
  withMegapixelEstimate,
  withSizePresets,
} from './fal-megapixel-estimate.ts'
import { compileFalUnitCard } from './fal-unit-rate.ts'
import { METHOD_PAGE, PRESETS_PAGE } from './fixtures/fal-megapixel-docs.ts'

const pages = (method = METHOD_PAGE) =>
  loadFalMegapixelDocs((url) =>
    Promise.resolve(
      url === FAL_IMAGE_SIZE_PRESETS_URL
        ? PRESETS_PAGE
        : url === FAL_MEGAPIXEL_METHOD_URL
          ? method
          : null,
    ),
  )

const NAMES = [
  'square_hd',
  'square',
  'portrait_4_3',
  'portrait_16_9',
  'landscape_4_3',
  'landscape_16_9',
]
const sizeSchema = (dflt: unknown, names = NAMES) => ({
  default: dflt,
  anyOf: [{ $ref: '#/$defs/ImageSize' }, { enum: names, type: 'string' }],
})
const NUM_IMAGES = { type: 'integer', default: 1, minimum: 1, maximum: 4 }

const SECTION = '- **Price**: $0.012 per megapixels'
function unitCard(): RateCard {
  const card = compileFalUnitCard(SECTION, new Set(), {
    url: 'https://fal.ai/models/fal-ai/flux-2/llms.txt',
    hash: 'a'.repeat(64),
    extractedAt: '2026-12-07T00:00:00.000Z',
  })
  if (card === null) throw new Error('unit card did not compile')
  return card
}

describe('withMegapixelEstimate (#760)', () => {
  it('estimates megapixels from image_size and num_images', async () => {
    const card = withMegapixelEstimate(
      unitCard(),
      SECTION,
      { image_size: sizeSchema('landscape_4_3'), num_images: NUM_IMAGES },
      await pages(),
    )
    expect(rateCardSchema.safeParse(card).success).toBe(true)
    // No request: the schema's own defaults, 1024x768 rounds up to 1 MP.
    expect(priceDetailed(card)).toMatchObject({
      amount: 0.012,
      estimated: ['megapixels'],
      defaulted: ['image_size', 'num_images'],
    })
    // 2048x1536 = 3 MP, twice.
    expect(
      priceDetailed(card, {
        image_size: { width: 2048, height: 1536 },
        num_images: 2,
      }).amount,
    ).toBeCloseTo(0.072)
    expect(priceDetailed(card, { image_size: 'square' }).amount).toBe(0.012)
    // The billed number still wins, and `price` never estimates.
    expect(priceDetailed(card, {}, { megapixels: 5 })).toMatchObject({
      amount: 0.06,
      estimated: [],
    })
    expect(() => price(card)).toThrow(/required/)
  })

  it('reads an object default as the preset of that size', async () => {
    const card = withMegapixelEstimate(
      unitCard(),
      SECTION,
      { image_size: sizeSchema({ height: 1024, width: 1024 }) },
      await pages(),
    )
    const lever = card.inputs.megapixels
    expect(lever?.kind === 'number' && lever.estimate?.inputs).toMatchObject({
      image_size: { default: 'square_hd' },
    })
    // No num_images on the request: one image.
    expect(priceDetailed(card).amount).toBe(0.012)
  })

  it('has no default for a size the model picks, and refuses it', async () => {
    const card = withMegapixelEstimate(
      unitCard(),
      SECTION,
      { image_size: sizeSchema('auto', ['auto', ...NAMES]) },
      await pages(),
    )
    expect(() => priceDetailed(card)).toThrow()
    expect(() => priceDetailed(card, { image_size: 'auto' })).toThrow()
    expect(priceDetailed(card, { image_size: 'square_hd' }).amount).toBe(0.012)
  })

  it('gives no estimate without image_size, or when inputs are billed too', async () => {
    const docs = await pages()
    const stored = withMegapixelEstimate(
      unitCard(),
      SECTION,
      { image_size: sizeSchema('square_hd') },
      docs,
    )
    // A sibling's estimate is dropped, not kept.
    expect(withMegapixelEstimate(stored, SECTION, {}, docs)).toEqual(unitCard())
    const krea =
      'Billed per megapixel at **$0.025**/MP, counting the output image plus each reference image as the model processes it.'
    expect(
      withMegapixelEstimate(
        stored,
        krea,
        { image_size: sizeSchema('square_hd') },
        docs,
      ),
    ).toEqual(unitCard())
  })

  it('leaves a card with other levers alone', async () => {
    const card: RateCard = {
      ...unitCard(),
      inputs: {
        megapixels: {
          param: 'megapixels',
          bound: 'usage',
          kind: 'number',
          default: 1,
        },
      },
    }
    expect(
      withMegapixelEstimate(
        card,
        SECTION,
        { image_size: sizeSchema('square_hd') },
        await pages(),
      ),
    ).toBe(card)
  })

  it('throws when a docs page stops stating the method or the sizes', async () => {
    await expect(
      pages(METHOD_PAGE.replace('1024 * 1024', '1000 * 1000')),
    ).rejects.toThrow(/per-megapixel billing pattern not found/)
    await expect(
      loadFalMegapixelDocs(() => Promise.resolve(METHOD_PAGE)),
    ).rejects.toThrow(/no image_size preset table/)
    await expect(
      loadFalMegapixelDocs(() => Promise.resolve({ status: 503 })),
    ).rejects.toThrow(/503/)
  })
})

describe('withSizePresets (#770)', () => {
  // Seedream 5 Pro: $0.0675 up to 1536x1536, $0.135 above.
  const area = { '*': [{ var: 'size.width' }, { var: 'size.height' }] }
  const card: RateCard = {
    inputs: {
      size: {
        param: 'image_size',
        bound: 'request',
        kind: 'dimensions',
        // What a model might write: never kept.
        presets: { square_hd: [1, 1] },
        default: 'square_hd',
      },
    },
    tables: {},
    price: { if: [{ '<=': [area, 1536 * 1536] }, 0.0675, 0.135] },
    examples: [],
    source: {
      url: 'https://fal.ai/models/x/llms.txt',
      hash: 'a'.repeat(64),
      extractedAt: '2026-12-07T00:00:00.000Z',
    },
  }

  it('prices a preset, an object and a WxH string from FAL sizes', async () => {
    const { presets } = await pages()
    const sized = withSizePresets(
      card,
      { image_size: sizeSchema('auto_2K', [...NAMES, 'auto_2K']) },
      presets,
    )
    expect(rateCardSchema.safeParse(sized).success).toBe(true)
    expect(sized.inputs.size).toEqual({
      param: 'image_size',
      bound: 'request',
      kind: 'dimensions',
      presets: Object.fromEntries(NAMES.map((name) => [name, presets[name]])),
    })
    expect(price(sized, { image_size: 'landscape_16_9' })).toBe(0.0675)
    expect(price(sized, { image_size: { width: 2048, height: 2048 } })).toBe(
      0.135,
    )
    expect(price(sized, { image_size: '1536x1536' })).toBe(0.0675)
    // No size for `auto_2K` in FAL's table: refused, not guessed.
    expect(() => price(sized, {})).toThrow()
    expect(() => price(sized, { image_size: 'auto_2K' })).toThrow()
  })

  it('strips presets and default with no table', () => {
    expect(withSizePresets(card, {}, {}).inputs.size).toEqual({
      param: 'image_size',
      bound: 'request',
      kind: 'dimensions',
      presets: {},
    })
  })
})
