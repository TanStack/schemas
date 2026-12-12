/**
 * Image Pricing sections billed per token, compiled without an LLM
 * (issue #761). The shape FAL publishes:
 *
 *   Text[/thinking] tokens (per 1M): $in [,$cached] , $out.
 *   Image tokens (per 1M): $in [,$cached] , $out.
 *
 * Rates become per-token usage levers. A lever is never given default 0:
 * that prices a request sent before the run at $0. An estimate is attached
 * only to a count the Pricing section or the model page states — output
 * tokens by resolution ("1,120 tokens at 1K"), output cost by exact size
 * and quality, or tokens per input image. Prompt length, thinking, and
 * cached tokens stay unestimated: the page does not say how many.
 */
import { verifyExamples } from '@modelschemas/rate-card'
import { rateCardSchema } from '@modelschemas/rate-card/schema'
import type { Expr, RateCard, RateCardEstimate } from '@modelschemas/rate-card'

const PRICING_LINK = /For more details, see \[fal\.ai pricing\]\([^)]*\)\.?/gi

const MILLION = 1_000_000
const CENTI_CENT = 0.0001

const TOKEN_LEVER =
  /^(?:text|image)_(?:input|output|cached)_(?:tokens|million)$/

/** Stored card whose text/image token levers are all default 0, so a pre-run price is $0. */
export function silentZeroTokenCard(card: RateCard | null): boolean {
  if (!card) return false
  const token = Object.values(card.inputs).filter(
    (input) =>
      input.bound === 'usage' &&
      input.kind === 'number' &&
      TOKEN_LEVER.test(input.param),
  )
  if (token.length < 2) return false
  return token.every(
    (input) =>
      input.kind === 'number' &&
      input.default === 0 &&
      input.estimate === undefined,
  )
}

interface SideRates {
  input: number
  output: number
  cached?: number
}

export interface FalImageTokenRates {
  text: SideRates
  image: SideRates
}

function pageText(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\"/g, '"')
    .replace(/\*\*/g, '')
    .replace(/<[^>]+>/g, ' ')
}

function pricingBody(section: string): string {
  return pageText(section)
    .replace(PRICING_LINK, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^##\s+pricing\s+/i, '')
}

function positive(text: string): number | null {
  const value = Number(text.replace(/,/g, ''))
  return Number.isFinite(value) && value > 0 ? value : null
}

const SIDE = String.raw`\$(\d+(?:\.\d+)?) input(?:,\s*\$(\d+(?:\.\d+)?) cached)?,\s*\$(\d+(?:\.\d+)?) output`

const IMAGE_TOKEN_RATES = new RegExp(
  String.raw`text(?:\/thinking)? tokens \(per 1m\):\s*${SIDE}\.?\s*image tokens \(per 1m\):\s*${SIDE}`,
  'i',
)

function side(match: RegExpMatchArray, at: number): SideRates | null {
  const input = positive(match[at] ?? '')
  const cachedText = match[at + 1]
  const cached = cachedText ? positive(cachedText) : undefined
  const output = positive(match[at + 2] ?? '')
  if (input === null || output === null || cached === null) return null
  return cached === undefined ? { input, output } : { input, output, cached }
}

/** Per-million text and image token rates, or null when this is not the shape. */
export function parseFalImageTokenRates(
  section: string,
): FalImageTokenRates | null {
  const match = IMAGE_TOKEN_RATES.exec(pricingBody(section))
  if (!match) return null
  const text = side(match, 1)
  const image = side(match, 4)
  if (!text || !image) return null
  return { text, image }
}

export function isFalImageTokenSection(section: string): boolean {
  return parseFalImageTokenRates(section) !== null
}

/** The Pricing section sends the reader to the model page for the counts. */
export function imageTokenSectionDefersToPage(section: string): boolean {
  return (
    isFalImageTokenSection(section) &&
    /description|canonical image sizes/i.test(section)
  )
}

const SIZE = String.raw`0\.5K|1K|2K|4K`

/** "1,120 tokens at 1K, 1,680 at 2K, and 3,780 at 4K". */
function outputTokenSchedule(text: string): Record<string, number> | null {
  const schedules: Array<Record<string, number>> = []
  const head = new RegExp(
    String.raw`([\d,]+)\s+tokens\s+at\s+(${SIZE})((?:\s*,\s*(?:and\s+)?[\d,]+\s+at\s+(?:${SIZE}))*)`,
    'gi',
  )
  for (const match of text.matchAll(head)) {
    const schedule: Record<string, number> = {}
    const first = positive(match[1] ?? '')
    const size = match[2]
    if (first === null || size === undefined) return null
    schedule[size.toUpperCase()] = first
    const tail = new RegExp(String.raw`([\d,]+)\s+at\s+(${SIZE})`, 'gi')
    for (const more of (match[3] ?? '').matchAll(tail)) {
      const tokens = positive(more[1] ?? '')
      const next = more[2]
      if (tokens === null || next === undefined) return null
      schedule[next.toUpperCase()] = tokens
    }
    schedules.push(schedule)
  }
  if (schedules.length === 0) return null
  const key = JSON.stringify(schedules[0])
  if (schedules.some((schedule) => JSON.stringify(schedule) !== key)) {
    return null
  }
  return schedules[0] ?? null
}

interface OutputCostTable {
  qualities: string[]
  /** width → height → quality → USD for one image, before request rounding. */
  usd: Record<string, Record<string, Record<string, number>>>
}

const QUALITY = String.raw`low|medium|high|xhigh|max`

/** Markdown "Output size × quality" dollar table from the model page. */
function outputCostTable(text: string): OutputCostTable | null {
  const tables: Array<OutputCostTable> = []
  const header = new RegExp(
    String.raw`\|\s*Output size\s*\|((?:\s*(?:${QUALITY})\s*\|)+)`,
    'gi',
  )
  for (const match of text.matchAll(header)) {
    const qualities = [
      ...(match[1] ?? '').matchAll(new RegExp(QUALITY, 'gi')),
    ].map((cell) => cell[0].toLowerCase())
    if (qualities.length < 2) return null
    const usd: OutputCostTable['usd'] = {}
    const row = new RegExp(
      String.raw`\|\s*(\d+)\s*[×x]\s*(\d+)[^|\n]*\|([^|\n]*(?:\|[^|\n]*)+)\|`,
      'gi',
    )
    const after = text.slice(match.index)
    const stop = after.search(/\n\s*\n|\n#|\n\*\*/)
    const block = stop < 0 ? after : after.slice(0, stop)
    for (const line of block.matchAll(row)) {
      const width = line[1]
      const height = line[2]
      const amounts = [...(line[3] ?? '').matchAll(/\$(\d+(?:\.\d+)?)/g)].map(
        (cell) => positive(cell[1] ?? ''),
      )
      if (
        width === undefined ||
        height === undefined ||
        amounts.length !== qualities.length ||
        amounts.some((amount) => amount === null)
      ) {
        return null
      }
      const byQuality: Record<string, number> = {}
      qualities.forEach((quality, index) => {
        byQuality[quality] = amounts[index] as number
      })
      const column = usd[width] ?? {}
      column[height] = byQuality
      usd[width] = column
    }
    if (Object.keys(usd).length === 0) return null
    tables.push({ qualities, usd })
  }
  if (tables.length === 0) return null
  const key = JSON.stringify(tables[0])
  if (tables.some((table) => JSON.stringify(table) !== key)) return null
  return tables[0] ?? null
}

function statedSizeDefault(text: string): string | null {
  const named = new RegExp(String.raw`by default we use\s+(${SIZE})`, 'i').exec(
    text,
  )
  if (named?.[1]) return named[1].toUpperCase()
  const isDefault = new RegExp(
    String.raw`\b(${SIZE}) is the default\b`,
    'i',
  ).exec(text)
  return isDefault?.[1]?.toUpperCase() ?? null
}

function statedQualityDefault(text: string): string | null {
  const named = new RegExp(
    String.raw`(?:by default we use|default quality is)\s+(${QUALITY})`,
    'i',
  ).exec(text)
  return named?.[1]?.toLowerCase() ?? null
}

const INPUT_IMAGE_TOKENS = /each input image is about\s+([\d,]+)\s+tokens/i

const ROUNDS_UP =
  /rounded up to the (?:closest hundredth of a cent|next \$0\.0001)/i

function quoteOf(section: string): string {
  const paragraphs = pageText(section)
    .split(/\n\s*\n/)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter((part) => part.length > 0 && !/^##\s+pricing$/i.test(part))
  return paragraphs[0] ?? section.trim()
}

function checked(card: RateCard): RateCard | null {
  const parsed = rateCardSchema.safeParse(card)
  if (!parsed.success) return null
  if (verifyExamples(parsed.data).some((result) => !result.ok)) return null
  return parsed.data
}

function perToken(perMillion: number): number {
  return perMillion / MILLION
}

function roundUp(sum: Expr, round: boolean): Expr {
  if (!round) return sum
  return { '*': [{ ceil: [{ '/': [sum, CENTI_CENT] }] }, CENTI_CENT] }
}

export interface FalImageTokenNotes {
  text: string
  url: string
  hash: string
}

/**
 * Token card for an image Pricing section, or null when this is not the
 * per-1M text/image shape. `notes` is the model page the section points at.
 */
export function compileFalImageTokenCard(
  section: string,
  requestProperties: ReadonlySet<string>,
  source: RateCard['source'],
  notes?: FalImageTokenNotes,
): RateCard | null {
  const rates = parseFalImageTokenRates(section)
  if (!rates) return null
  const notesText = notes ? pageText(notes.text) : ''
  const stated = `${pricingBody(section)}\n${notesText}`
  const quote = quoteOf(section)
  const round = ROUNDS_UP.test(stated)

  const levers: Array<{ name: string; perMillion: number }> = []
  const push = (kind: 'text' | 'image', sideRates: SideRates) => {
    levers.push({ name: `${kind}_input_tokens`, perMillion: sideRates.input })
    if (sideRates.cached !== undefined) {
      levers.push({
        name: `${kind}_cached_tokens`,
        perMillion: sideRates.cached,
      })
    }
    levers.push({
      name: `${kind}_output_tokens`,
      perMillion: sideRates.output,
    })
  }
  push('text', rates.text)
  push('image', rates.image)

  const schedule = outputTokenSchedule(stated)
  const costs = outputCostTable(notesText)
  const inputTokens = INPUT_IMAGE_TOKENS.exec(notesText)
  const perInputImage = inputTokens ? positive(inputTokens[1] ?? '') : null
  const notesSource = notes
    ? { url: notes.url, hash: notes.hash }
    : { url: source.url, hash: source.hash }

  const estimates = outputEstimate(
    requestProperties,
    stated,
    schedule,
    costs,
    rates.image.output,
    notesSource,
  )
  const inputEstimate =
    perInputImage !== null && requestProperties.has('image_urls')
      ? imageInputEstimate(perInputImage, notesSource)
      : null
  const hasEstimate = estimates !== null || inputEstimate !== null

  const inputs: RateCard['inputs'] = {}
  for (const lever of levers) {
    const estimate =
      lever.name === 'image_output_tokens'
        ? estimates
        : lever.name === 'image_input_tokens'
          ? inputEstimate
          : null
    inputs[lever.name] = {
      param: lever.name,
      bound: 'usage',
      kind: 'number',
      ...(estimate ? { estimate } : hasEstimate ? { default: 0 } : {}),
    }
  }

  const sum: Expr = {
    '+': levers.map((lever) => ({
      '*': [{ var: lever.name }, perToken(lever.perMillion)],
    })),
  }
  const tables: RateCard['tables'] = {}
  if (estimates && schedule && requestProperties.has('resolution')) {
    tables.output_tokens = schedule
  }
  if (estimates && costs && requestProperties.has('image_size')) {
    tables.output_usd = costs.usd
  }

  return checked({
    inputs,
    tables,
    price: roundUp(sum, round),
    examples: levers.map((lever) => ({
      params: Object.fromEntries(
        levers.map((other) => [
          other.name,
          other.name === lever.name ? MILLION : 0,
        ]),
      ),
      usd: roundedUsd(lever.perMillion, round),
      quote,
    })),
    source,
  })
}

function roundedUsd(perMillion: number, round: boolean): number {
  if (!round) return perMillion
  return Math.ceil(perMillion / CENTI_CENT) * CENTI_CENT
}

function outputEstimate(
  requestProperties: ReadonlySet<string>,
  stated: string,
  schedule: Record<string, number> | null,
  costs: OutputCostTable | null,
  imageOutputPerMillion: number,
  notesSource: RateCardEstimate['source'],
): RateCardEstimate | null {
  const inputs: RateCardEstimate['inputs'] = {}
  if (requestProperties.has('num_images')) {
    inputs.num_images = {
      param: 'num_images',
      bound: 'request',
      kind: 'number',
      default: 1,
    }
  }
  const images: Expr = requestProperties.has('num_images')
    ? { var: 'num_images' }
    : 1

  if (schedule && requestProperties.has('resolution')) {
    const sizeDefault = statedSizeDefault(stated)
    const values = Object.keys(schedule)
    inputs.resolution = {
      param: 'resolution',
      bound: 'request',
      kind: 'enum',
      values,
      ...(sizeDefault !== null && values.includes(sizeDefault)
        ? { default: sizeDefault }
        : {}),
    }
    return {
      inputs,
      value: {
        '*': [
          images,
          {
            lookup: {
              table: 'output_tokens',
              keys: [{ var: 'resolution' }],
            },
          },
        ],
      },
      source: notesSource,
    }
  }

  if (costs && requestProperties.has('image_size')) {
    const qualityDefault = statedQualityDefault(stated)
    inputs.image_size = {
      param: 'image_size',
      bound: 'request',
      kind: 'dimensions',
    }
    inputs.quality = {
      param: 'quality',
      bound: 'request',
      kind: 'enum',
      values: costs.qualities,
      ...(qualityDefault !== null && costs.qualities.includes(qualityDefault)
        ? { default: qualityDefault }
        : {}),
    }
    return {
      inputs,
      value: {
        '*': [
          images,
          {
            '/': [
              {
                lookup: {
                  table: 'output_usd',
                  keys: [
                    { var: 'image_size.width' },
                    { var: 'image_size.height' },
                    { var: 'quality' },
                  ],
                },
              },
              perToken(imageOutputPerMillion),
            ],
          },
        ],
      },
      source: notesSource,
    }
  }
  return null
}

function imageInputEstimate(
  tokensEach: number,
  notesSource: RateCardEstimate['source'],
): RateCardEstimate {
  return {
    inputs: {
      image_inputs: {
        param: 'image_urls',
        bound: 'request',
        kind: 'count',
      },
    },
    value: { '*': [{ var: 'image_inputs' }, tokensEach] },
    source: notesSource,
  }
}
