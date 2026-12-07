/**
 * An `estimate` for a FAL card billed on a usage-bound `megapixels` lever
 * (issue #760): megapixels follow from the request's `image_size` and
 * `num_images`, so a caller can price a request before it runs.
 *
 * Nothing here is made up. FAL publishes both halves:
 * - the pixel size of each `image_size` preset ("Common Model Arguments"),
 * - the per-megapixel billing pattern, `ceil(width * height / (1024 * 1024))
 *   * num_images` ("Publishing to the Marketplace").
 * Both pages are read at extract time. A page that no longer says so throws,
 * and the caller reports it and leaves the cards as they are.
 *
 * It is an estimate, not the bill: the pattern is what FAL tells endpoint
 * authors to report, and one endpoint may report something else.
 */
import type { RateCard, RateCardEstimate } from '@modelschemas/rate-card'

import { sha256Text } from '#/server/providers/types.ts'

export const FAL_IMAGE_SIZE_PRESETS_URL =
  'https://fal.ai/docs/documentation/model-apis/model-arguments.md'
export const FAL_MEGAPIXEL_METHOD_URL =
  'https://fal.ai/docs/documentation/serverless/publishing-to-marketplace.md'

type Presets = Record<string, [number, number]>

export interface FalMegapixelDocs {
  presets: Presets
  /** The "Per megapixel" block and where it was read. */
  source: RateCardEstimate['source']
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Rows of the `| \`square_hd\` | 1024x1024 |` table. */
export function parseFalImageSizePresets(markdown: string): Presets {
  const presets: Presets = {}
  for (const match of markdown.matchAll(
    /^\|\s*`([a-z0-9_]+)`\s*\|\s*(\d+)\s*x\s*(\d+)\s*\|\s*$/gm,
  )) {
    presets[match[1] as string] = [Number(match[2]), Number(match[3])]
  }
  if (Object.keys(presets).length === 0) {
    throw new Error(
      `no image_size preset table at ${FAL_IMAGE_SIZE_PRESETS_URL}`,
    )
  }
  return presets
}

/**
 * The "Per megapixel" pattern, from its heading to the end of its code
 * block. Throws unless it still states the formula `megapixelEstimate`
 * encodes.
 */
export function falMegapixelMethod(markdown: string): string {
  const block = /\*\*Per megapixel\*\*[\s\S]*?```[\s\S]*?```/.exec(
    markdown,
  )?.[0]
  const code = block?.replace(/\s+/g, '') ?? ''
  if (
    block === undefined ||
    !code.includes(
      'math.ceil((image_size.width*image_size.height)/(1024*1024))',
    ) ||
    !code.includes('resolution_factor*input.num_images')
  ) {
    throw new Error(
      `per-megapixel billing pattern not found at ${FAL_MEGAPIXEL_METHOD_URL}`,
    )
  }
  return block
}

/** Both pages, or a throw naming the one that failed. */
export async function loadFalMegapixelDocs(
  fetchText: (url: string) => Promise<string | null | { status: number }>,
): Promise<FalMegapixelDocs> {
  const page = async (url: string): Promise<string> => {
    const body = await fetchText(url)
    if (typeof body !== 'string') {
      throw new Error(
        `fetch ${url}: ${body === null ? '404' : String(body.status)}`,
      )
    }
    return body
  }
  const [presetPage, methodPage] = await Promise.all([
    page(FAL_IMAGE_SIZE_PRESETS_URL),
    page(FAL_MEGAPIXEL_METHOD_URL),
  ])
  const method = falMegapixelMethod(methodPage)
  return {
    presets: parseFalImageSizePresets(presetPage),
    source: { url: FAL_MEGAPIXEL_METHOD_URL, hash: await sha256Text(method) },
  }
}

/** Every string an `image_size` schema lists, across its `anyOf`. */
function enumNames(schema: Record<string, unknown>): Array<string> | null {
  const lists = [
    schema,
    ...(Array.isArray(schema.anyOf) ? (schema.anyOf as Array<unknown>) : []),
  ].flatMap((node) =>
    isRecord(node) && Array.isArray(node.enum)
      ? [node.enum as Array<unknown>]
      : [],
  )
  if (lists.length === 0) return null
  return lists.flat().filter((name) => typeof name === 'string')
}

/**
 * The sized presets a size property lists, and its default when that is
 * one of them. A name FAL's table does not size (`auto`) is left out, so
 * asking for it is refused, not guessed.
 */
function sizesOf(
  schema: unknown,
  sized: Presets,
): { presets: Presets; default?: string } {
  const names = isRecord(schema) ? enumNames(schema) : null
  const presets = Object.fromEntries(
    Object.entries(sized).filter(
      ([name]) => names === null || names.includes(name),
    ),
  )
  const stated = isRecord(schema) ? schema.default : undefined
  const defaultSize =
    typeof stated === 'string'
      ? stated
      : isRecord(stated)
        ? Object.keys(presets).find(
            (name) =>
              presets[name]?.[0] === stated.width &&
              presets[name]?.[1] === stated.height,
          )
        : undefined
  return {
    presets,
    ...(defaultSize !== undefined && presets[defaultSize] !== undefined
      ? { default: defaultSize }
      : {}),
  }
}

/**
 * `card` with each request-bound `dimensions` input's presets and default
 * rebuilt from the endpoint's own schema and FAL's size table (#770),
 * never from what the extract model wrote. An empty table strips them.
 */
export function withSizePresets(
  card: RateCard,
  requestProperties: Record<string, unknown>,
  sized: Presets,
): RateCard {
  const sizes = Object.entries(card.inputs).filter(
    ([, input]) => input.kind === 'dimensions' && input.bound !== 'usage',
  )
  if (sizes.length === 0) return card
  return {
    ...card,
    inputs: {
      ...card.inputs,
      ...Object.fromEntries(
        sizes.map(([name, input]) => [
          name,
          {
            param: input.param,
            ...(input.bound ? { bound: input.bound } : {}),
            kind: 'dimensions' as const,
            ...sizesOf(requestProperties[input.param], sized),
          },
        ]),
      ),
    },
  }
}

/**
 * The card's lone usage-bound `megapixels` number, when it has no default.
 * Cards with more levers (input megapixels, a first-megapixel rate) state
 * something this estimate does not cover.
 */
function megapixelLever(card: RateCard) {
  const inputs = Object.entries(card.inputs)
  const [name, input] = inputs[0] ?? []
  if (
    inputs.length !== 1 ||
    name === undefined ||
    input?.kind !== 'number' ||
    input.param !== 'megapixels' ||
    input.bound !== 'usage' ||
    input.default !== undefined
  ) {
    return null
  }
  return { name, input }
}

/** A section that bills megapixels beyond the output image (krea/v3/edit). */
const BILLS_INPUTS = /\b(?:input|reference)/i

/**
 * `card` with its megapixels estimate set from this endpoint's own request
 * schema, or removed when the schema gives nothing to estimate from. Any
 * other card comes back untouched. Always rebuilt: a card copied from a
 * sibling with the same Pricing text carries the sibling's default size.
 */
export function withMegapixelEstimate(
  card: RateCard,
  section: string,
  requestProperties: Record<string, unknown>,
  docs: FalMegapixelDocs,
): RateCard {
  const lever = megapixelLever(card)
  if (lever === null) return card
  const { estimate: _old, ...plain } = lever.input
  const set = (estimate?: RateCardEstimate): RateCard => ({
    ...card,
    inputs: { [lever.name]: estimate ? { ...plain, estimate } : plain },
  })

  const imageSize = requestProperties.image_size
  if (!isRecord(imageSize) || BILLS_INPUTS.test(section)) return set()

  const numImages = requestProperties.num_images
  const perImage = {
    ceil: [
      {
        '/': [
          {
            '*': [{ var: 'image_size.width' }, { var: 'image_size.height' }],
          },
          1024 * 1024,
        ],
      },
    ],
  }
  return set({
    inputs: {
      image_size: {
        param: 'image_size',
        kind: 'dimensions',
        ...sizesOf(imageSize, docs.presets),
      },
      ...(isRecord(numImages)
        ? {
            num_images: {
              param: 'num_images',
              kind: 'number' as const,
              ...(typeof numImages.default === 'number'
                ? { default: numImages.default }
                : {}),
            },
          }
        : {}),
    },
    value: isRecord(numImages)
      ? { '*': [perImage, { var: 'num_images' }] }
      : perImage,
    source: docs.source,
  })
}
