/**
 * Mistral prices from the docs pricing page (issue #73, unit rows #116).
 * Sections marked "Prices /M Tokens" are standard per-million rates (input,
 * cached input, output). Batch and priority live in other tabs and are not
 * in that table. A cell with a unit ("$4 /1000 Pages", "$0.003 /Min",
 * "$16 /M Chars") is a unit rate, not a token rate. A section marked with
 * another unit ("Prices /1000 Pages") gives that unit to its bare "$4"
 * cells. A row is one unit card when every priced cell names that same
 * unit. Several positive prices of that unit (input and cached pages) are
 * separate usage meters. A zero amount is not a meter. Mixed units, an
 * unknown unit, or "Free" is no card.
 *
 * The table keys docs slugs (`mistral-large-3-25-12`). The model page names
 * the API ids that slug serves (`mistral-large-2512`, `mistral-large-latest`).
 * An API id named by two slugs at different rates gets no card.
 *
 * A cell that strikes through a price (`<del>`) is a promotion. The standard
 * tier is the struck-through amount. The `<ins>` sale price is not stored.
 *
 * The same model page states modalities (one tooltip per medium), a "Max
 * output" stat when Mistral publishes one, and a pricing widget for models
 * the token table does not list. `k` and `M` on that stat are 1024, the same
 * scale the listing uses (262144 shown as 256k).
 *
 * A model Mistral drops from the pricing table keeps its page. The HTML
 * widget is often gone. The catalog record states `pricing`, and the
 * markdown twin's `Pricing:` line is the older statement (#543). The
 * models overview pairs each API id with the page slug, including
 * deprecated rows the index-slug rules miss
 * (`mistral-medium-3-5` → `mistral-medium-3-5-26-04`).
 * An id the Voxtral migration guide names, whose candidate pages all
 * 404, keeps its stored card (`unavailable`). The successor's price is
 * not copied onto it (#787).
 * A listing alias the page does not name takes that page's card when
 * the listing `name` is an id the page does name. A mutual alias with
 * its own different card keeps that card (`magistral-medium-latest`).
 *
 * `releasedAt` is the catalog record's `releasedAt` (#708). The markdown
 * twin's `Release date:` line is the older statement. The listing's
 * `created` is the request time, not a date.
 */
import { z } from 'zod'

import {
  cardPrice,
  compileTokenCard,
  compileUnitCard,
} from '@modelschemas/rate-card'
import type { Expr, RateCard } from '@modelschemas/rate-card'

import { MISTRAL_DEPRECATIONS_URL } from './deprecations.ts'
import type { MistralCatalogModel } from './mistral-catalog.ts'
import {
  mistralCatalogInstant,
  mistralPageCatalog,
  parseMistralCatalog,
} from './mistral-catalog.ts'
import { serverToolsSilent, tagDocsFacts } from './fact-sources.ts'
import { assertParsed, cachedDocs, mapConcurrent } from './model-facts.ts'
import { mistralDocsMarkdown } from './reasoning-config.ts'
import { parseMistralPageTools } from './server-tools.ts'
import { fetchText, sha256Text } from './types.ts'
import type { FactSource, ModelFactSources, ModelInfo } from './types.ts'

export const MISTRAL_PRICING_URL = 'https://docs.mistral.ai/inference/pricing'
export const MISTRAL_CHANGELOG_URL =
  'https://docs.mistral.ai/resources/changelogs'
const MISTRAL_MODEL_PAGE = (slug: string) =>
  `https://docs.mistral.ai/models/${slug}`

/** A docs twin that Mistral does not publish. Any other status still throws. */
function isMissingDocsPage(error: unknown): boolean {
  return error instanceof Error && /→ 404\b/.test(error.message)
}

/**
 * `.md` now redirects to the HTML page (checked 2026-11-27). That document
 * is not the markdown twin: a missing line there is not "no price".
 */
function isHtmlDocument(body: string): boolean {
  return /<!doctype html|<html[\s>]/i.test(body)
}

export interface MistralTokenRates {
  kind: 'tokens'
  rates: Record<string, number>
  /** The cached-input cell was "-" or blank. Not a rate. */
  cacheReadNotOffered?: true
}

/** One billed quantity. Cached meters default to 0; the primary does not. */
export interface MistralUnitMeter {
  param: string
  /** USD per one unit (one page, one minute, one character). */
  rate: number
  default?: number
}

export interface MistralUnitRates {
  kind: 'unit'
  meters: Array<MistralUnitMeter>
}

export type MistralListedPrice = MistralTokenRates | MistralUnitRates

const UNIT_PARAMS = {
  pages: ['pages', 'cached_pages', 'output_pages'],
  audio_minutes: [
    'audio_minutes',
    'cached_audio_minutes',
    'output_audio_minutes',
  ],
  characters: ['characters', 'cached_characters', 'output_characters'],
} as const

type MistralUnit = keyof typeof UNIT_PARAMS

/** `$4 /1000 Pages`, `$0.003 /Min`, `$16 /M Chars`. `undefined` is `—`. */
function unitCell(
  cell: string,
): { unit: MistralUnit; rate: number } | null | undefined {
  if (cell === '—' || cell === '–' || cell === '-' || cell === '') {
    return undefined
  }
  const match = cell.match(
    /^\$([\d,]+(?:\.\d+)?)\s*\/\s*(?:(\d[\d,]*)\s+)?(.+)$/,
  )
  if (!match?.[1] || !match[3]) return null
  const amount = Number(match[1].replace(/,/g, ''))
  const count = match[2] ? Number(match[2].replace(/,/g, '')) : 1
  const label = match[3].trim().toLowerCase()
  const unit: MistralUnit | null =
    label === 'page' || label === 'pages'
      ? 'pages'
      : label === 'min' ||
          label === 'mins' ||
          label === 'minute' ||
          label === 'minutes'
        ? 'audio_minutes'
        : label === 'm char' || label === 'm chars' || label === 'm characters'
          ? 'characters'
          : null
  if (
    !unit ||
    !Number.isFinite(amount) ||
    !Number.isFinite(count) ||
    count <= 0
  ) {
    return null
  }
  const rate = unit === 'characters' ? amount / 1e6 / count : amount / count
  return { unit, rate }
}

function cellText(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/** Current billed amount. A crossed-out quote cannot substitute for a sale. */
function currentCell(raw: string): string {
  const sale = [...raw.matchAll(/<ins\b[^>]*>([\s\S]*?)<\/ins>/gi)]
  if (!/<(?:del|ins)\b/i.test(raw)) return cellText(raw)
  if (sale.length !== 1) {
    throw new Error('mistral pricing: missing or repeated current sale price')
  }
  const text = cellText(sale[0]?.[1] ?? '').replace(/^Sale price:\s*/i, '')
  if (!/^\$[\d,]+(?:\.\d+)?(?:\s*\/.+)?$/.test(text)) {
    throw new Error('mistral pricing: unreadable current sale price')
  }
  return text
}

/** `$0.5` per million tokens. `undefined` is an absent lever (`—`). */
function perMillion(cell: string): number | null | undefined {
  if (cell === '—' || cell === '–' || cell === '-' || cell === '') {
    return undefined
  }
  const amount = cell.match(/^\$([\d,]+(?:\.\d+)?)$/)?.[1]
  if (amount === undefined) return null
  return Number(amount.replace(/,/g, '')) / 1e6
}

/** Input, cached input, then output. A zero amount publishes no meter. */
function unitMeters(cells: Array<string>): Array<MistralUnitMeter> | null {
  const priced: Array<MistralUnitMeter & { unit: MistralUnit }> = []
  for (const [index, column] of [1, 2, 3].entries()) {
    const parsed = unitCell(cells[column] ?? '')
    if (parsed === null) return null
    if (!parsed || parsed.rate === 0) continue
    const param = UNIT_PARAMS[parsed.unit][index]
    if (!param) return null
    priced.push({ unit: parsed.unit, param, rate: parsed.rate })
  }
  if (priced.length === 0) return null
  const unit = priced[0]?.unit
  if (!unit || priced.some((meter) => meter.unit !== unit)) return null
  return priced.map((meter, index) => ({
    param: meter.param,
    rate: meter.rate,
    ...(index > 0 ? { default: 0 } : {}),
  }))
}

/**
 * Docs slug → token or unit rates. Token sections skip a row that is not a
 * plain per-million amount. Other sections accept one unit only.
 */
export function parseMistralPricing(
  html: string,
): Map<string, MistralListedPrice> {
  const out = new Map<string, MistralListedPrice>()
  for (const section of html.split(/<h2\b[^>]*>/i).slice(1)) {
    const tokens = /Prices\s*\/\s*M Tokens/i.test(section)
    // `Prices /1000 Pages` states the unit once for bare `$4` cells.
    const unit = tokens
      ? undefined
      : section.match(/Prices\s*\/\s*([^<]+?)\s*</i)?.[1]
    const table = section.match(/<table\b[\s\S]*?<\/table>/i)?.[0] ?? ''
    for (const row of table.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)) {
      const slug = row[0].match(/href="\/models\/([^"]+)"/)?.[1]
      if (!slug || out.has(slug)) continue
      const cells = [...row[0].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(
        ([, cell = '']) => currentCell(cell),
      )
      const text = cells
      if (text.some((cell) => /^free$/i.test(cell))) continue
      if (tokens) {
        const input = perMillion(text[1] ?? '')
        const cached = perMillion(text[2] ?? '')
        const output = perMillion(text[3] ?? '')
        if (input === null || cached === null || output === null) continue
        if (input === undefined) continue
        const rates: Record<string, number> = { input_tokens: input }
        if (cached !== undefined) rates.cache_read_tokens = cached
        if (output !== undefined) rates.output_tokens = output
        const cachedCell = text[2] ?? ''
        const cacheReadNotOffered =
          cached === undefined &&
          text.length >= 4 &&
          (cachedCell === '-' ||
            cachedCell === '—' ||
            cachedCell === '–' ||
            cachedCell === '')
        out.set(slug, {
          kind: 'tokens',
          rates,
          ...(cacheReadNotOffered
            ? { cacheReadNotOffered: true as const }
            : {}),
        })
        continue
      }
      const meters = unitMeters(
        unit
          ? text.map((cell) =>
              /^\$[\d,]+(?:\.\d+)?$/.test(cell) ? `${cell} /${unit}` : cell,
            )
          : text,
      )
      if (!meters) continue
      out.set(slug, { kind: 'unit', meters })
    }
  }
  return out
}

/** The card's price, to compose into a larger USD one. */
export function usdExpr(card: RateCard): Expr {
  const { currency, expr } = cardPrice(card)
  if (currency !== 'USD') {
    // Composing would drop the wrapper and read the amount as dollars.
    throw new Error(`mistral pricing: cannot extend a ${currency} card`)
  }
  return expr
}

/** The card `mistralModelPricing` stores. `null` when the row prices nothing. */
export function mistralRateCard(
  row: MistralListedPrice,
  source: RateCard['source'],
): RateCard | null {
  if (row.kind === 'tokens') return compileTokenCard(row.rates, [], source)
  const [first, ...rest] = row.meters
  if (!first || first.rate <= 0) return null
  const card = compileUnitCard(
    {
      quantity: {
        param: first.param,
        bound: 'usage',
        ...(first.default !== undefined ? { default: first.default } : {}),
      },
      rates: first.rate,
    },
    source,
  )
  if (!card || rest.length === 0) return card
  return {
    ...card,
    inputs: {
      ...card.inputs,
      ...Object.fromEntries(
        rest.map((meter) => [
          meter.param,
          {
            param: meter.param,
            bound: 'usage' as const,
            kind: 'number' as const,
            ...(meter.default !== undefined ? { default: meter.default } : {}),
          },
        ]),
      ),
    },
    price: {
      '+': [
        usdExpr(card),
        ...rest.map((meter) => ({ '*': [{ var: meter.param }, meter.rate] })),
      ],
    },
  }
}

/**
 * API ids a model page says the slug serves. The payload carries
 * `"names":["mistral-large-2512","mistral-large-latest"]`. When several
 * arrays match, the one sharing the most slug tokens wins; a tie that
 * shares nothing is no mapping.
 */
export function parseMistralApiIds(html: string, slug: string): Array<string> {
  const catalog = mistralPageCatalog(html, slug)
  if (catalog) return catalog.modelIds
  // The page embeds the array as JSON (`"names":["id"]`) and, in the RSC
  // payload, with escaped quotes (`names\":["id"]`).
  const blocks = [
    ...html.matchAll(/"names":\[([^\]]*)\]/g),
    ...html.matchAll(/names\\":\[([^\]]*)\]/g),
  ].flatMap((match) => {
    const body = match[1] ?? ''
    const ids = [
      ...body.matchAll(/"([^"\\]+)"/g),
      ...body.matchAll(/\\"([^"\\]+)\\"/g),
    ].map(([, id = '']) => id)
    return ids.length > 0 &&
      ids.every((id) => /^[a-z0-9][a-z0-9._/-]*$/.test(id))
      ? [ids]
      : []
  })
  if (blocks.length === 0) return []
  const tokens = slug.split('-').filter((token) => token.length > 1)
  const score = (ids: Array<string>) =>
    ids.reduce(
      (total, id) =>
        total + tokens.filter((token) => id.includes(token)).length,
      0,
    )
  const ranked = [...blocks].sort((a, b) => score(b) - score(a))
  const best = ranked[0] ?? []
  const bestScore = score(best)
  if (bestScore === 0 && blocks.length > 1) return []
  return best
}

export interface MistralModalities {
  input: Array<string>
  output: Array<string>
}

/** Tooltip word → medium, in stored order. */
const MISTRAL_MEDIA: Record<string, string> = {
  text: 'text',
  image: 'image',
  audio: 'audio',
  video: 'video',
  document: 'file',
}

type Json = string | number | boolean | null | Array<Json> | JsonObject
interface JsonObject {
  [key: string]: Json
}

/** Props of an RSC element `["$", tag, key, props]`, else null. */
function rscProps(node: Json): JsonObject | null {
  if (!Array.isArray(node) || node[0] !== '$') return null
  const props = node[3]
  return typeof props === 'object' && props !== null && !Array.isArray(props)
    ? props
    : null
}

/** The page's RSC rows by id. Rows that are not JSON (text, imports) are skipped. */
function rscRows(html: string): RscRows {
  const stream = [
    ...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g),
  ]
    .map((match) => JSON.parse(match[1] ?? '""') as string)
    .join('')
  const rows = new Map<string, Json>()
  for (const line of stream.split('\n')) {
    const row = line.match(/^([0-9a-f]+):(.*)$/)
    if (!row?.[1]) continue
    try {
      rows.set(row[1], JSON.parse(row[2] ?? '') as Json)
    } catch {
      // Not a JSON row.
    }
  }
  return rows
}

/** Every node that directly follows a "Modalities" heading element. */
function modalityBlocks(node: Json, out: Array<Json> = []): Array<Json> {
  if (Array.isArray(node)) {
    node.forEach((item, index) => {
      const children = rscProps(item)?.children
      const label = Array.isArray(children) ? children.at(-1) : children
      const next = node[index + 1]
      if (label === 'Modalities' && next !== undefined) out.push(next)
      modalityBlocks(item, out)
    })
  } else if (typeof node === 'object' && node !== null) {
    for (const value of Object.values(node)) modalityBlocks(value, out)
  }
  return out
}

type RscRows = Map<string, Json>

/** A `$L<id>` reference to a row of the page, followed; anything else as is. */
function deref(rows: RscRows, node: Json): Json {
  const id = typeof node === 'string' ? node.match(/^\$L(.+)$/)?.[1] : null
  return id ? (rows.get(id) ?? node) : node
}

const isSvg = (node: Json): boolean =>
  Array.isArray(node) && node[0] === '$' && node[1] === 'svg'

/**
 * The label of every leaf of a Modalities block, references followed. The
 * block is `div`s around tooltips, plus a `div` of arrow icons. A tooltip
 * is a component with two children, an `asChild` trigger then the label
 * component. Every other leaf (a reference with no row, another component,
 * a tooltip of another shape, text, a lone icon, a node under a prop other
 * than `children`) reads as `null`, which no caller can map: a tooltip
 * this walk cannot reach must not be dropped while the rest are kept.
 */
function tooltipLabels(
  rows: RscRows,
  ref: Json,
  out: Array<string | null> = [],
): Array<string | null> {
  const node = deref(rows, ref)
  if (node === null) return out
  const props = rscProps(node)
  if (!Array.isArray(node) || (!props && node[0] === '$')) {
    out.push(null)
    return out
  }
  if (!props) {
    for (const item of node) tooltipLabels(rows, item, out)
    return out
  }
  const tag = node[1]
  const { children } = props
  if (typeof tag !== 'string' || tag.startsWith('$')) {
    const parts = Array.isArray(children)
      ? children.map((child) => deref(rows, child))
      : []
    const label =
      parts.length === 2 && rscProps(parts[0] ?? null)?.asChild === true
        ? rscProps(parts[1] ?? null)?.children
        : null
    out.push(typeof label === 'string' ? label : null)
    return out
  }
  const list =
    children === undefined
      ? []
      : Array.isArray(children) && children[0] !== '$'
        ? children
        : [children]
  // The arrows between the input and output tooltips.
  if (tag !== 'svg' && list.length > 0 && list.every(isSvg)) return out
  const nested = Object.entries(props).some(
    ([name, value]) =>
      name !== 'children' && typeof value === 'object' && value !== null,
  )
  if (tag === 'svg' || nested) {
    out.push(null)
    return out
  }
  for (const item of list) tooltipLabels(rows, item, out)
  return out
}

function blockModalities(rows: RscRows, block: Json): MistralModalities | null {
  const found = { input: new Set<string>(), output: new Set<string>() }
  for (const label of tooltipLabels(rows, block)) {
    const match = label?.match(/^(.+) (input|output)$/i)
    if (!match) return null
    const word = (match[1] ?? '').toLowerCase()
    const side = (match[2] ?? '').toLowerCase() === 'input' ? 'input' : 'output'
    // A reasoning model's marker, not a medium.
    if (word === 'reasoning' && side === 'output') continue
    const medium = MISTRAL_MEDIA[word]
    if (!medium) return null
    found[side].add(medium)
  }
  if (found.input.size === 0 || found.output.size === 0) return null
  const ordered = (have: Set<string>) =>
    Object.values(MISTRAL_MEDIA).filter((medium) => have.has(medium))
  return { input: ordered(found.input), output: ordered(found.output) }
}

/**
 * Modalities a catalog record states. `reasoning` on the output is the
 * thinking marker, not a medium. An unknown word, or a side with no known
 * medium, is null: a shorter list would read as the whole answer.
 */
export function mistralCatalogModalities(
  model: MistralCatalogModel,
): MistralModalities | null {
  const found = { input: new Set<string>(), output: new Set<string>() }
  const read = (words: Array<string>, side: 'input' | 'output'): boolean => {
    for (const word of words) {
      const key = word.toLowerCase()
      if (key === 'reasoning' && side === 'output') continue
      const medium = MISTRAL_MEDIA[key]
      if (!medium) return false
      found[side].add(medium)
    }
    return true
  }
  if (!read(model.inputs, 'input') || !read(model.outputs, 'output')) {
    return null
  }
  if (found.input.size === 0 || found.output.size === 0) return null
  const ordered = (have: Set<string>) =>
    Object.values(MISTRAL_MEDIA).filter((medium) => have.has(medium))
  return { input: ordered(found.input), output: ordered(found.output) }
}

/**
 * Modalities a model page states: the tooltips ("Text input", "Image
 * input", "Text output") of the block beside its "Modalities" heading, read
 * from the RSC payload. Null unless every tooltip in the block is a known
 * medium on a known side, both sides are stated, and every such block on
 * the page (it renders one per layout) says the same. A partial list would
 * read as the whole answer.
 */
export function parseMistralPageModalities(
  html: string,
): MistralModalities | null {
  const rows = rscRows(html)
  const blocks = [...rows.values()]
    .flatMap((row) => modalityBlocks(row))
    .map((block) => blockModalities(rows, block))
  const [first] = blocks
  if (!first) return null
  return blocks.every(
    (block) => JSON.stringify(block) === JSON.stringify(first),
  )
    ? first
    : null
}

/** The feature ids of a grid that follows a "Features" heading. */
function featureGrids(
  rows: RscRows,
  node: Json,
  out: Array<Array<string> | null> = [],
): Array<Array<string> | null> {
  if (Array.isArray(node)) {
    node.forEach((item, index) => {
      const heading = rscProps(rscProps(item)?.children ?? null)?.children
      const grid = rscProps(node[index + 1] ?? null)?.children
      if (heading === 'Features' && Array.isArray(grid)) {
        // Each feature is a `div` keyed by its id. Any other child, or one
        // marked disabled, makes the grid unreadable rather than shorter.
        const ids = grid.map((ref) => {
          const child = deref(rows, ref)
          const key = Array.isArray(child) ? child[2] : null
          const props = rscProps(child)
          return typeof key === 'string' &&
            props?.['aria-disabled'] === '$undefined'
            ? key
            : null
        })
        out.push(ids.every((id) => id !== null) ? ids : null)
      }
      featureGrids(rows, item, out)
    })
  } else if (typeof node === 'object' && node !== null) {
    for (const value of Object.values(node)) featureGrids(rows, value, out)
  }
  return out
}

/**
 * Feature ids a model page lists under its "Features" heading
 * (`document-qna`, `function-calling`, …), read from the RSC payload. Null
 * when the page has no such grid. A grid it cannot fully read, or grids
 * that disagree, throw: a shorter list would drop `file` from the row.
 */
export function parseMistralPageFeatures(html: string): Array<string> | null {
  const rows = rscRows(html)
  const grids = [...rows.values()].flatMap((row) => featureGrids(rows, row))
  if (grids.length === 0) return null
  const [first] = grids
  if (
    !first ||
    grids.some((grid) => JSON.stringify(grid) !== JSON.stringify(first))
  ) {
    throw new Error('mistral model page: Features grid in an unread shape')
  }
  return first
}

/**
 * A page's modalities with `file` input when it lists `document-qna`: the
 * Document QnA guide sends PDFs to such a model as `document_url` chat
 * content (#407). Without stated modalities nothing is added.
 */
export function withDocumentInput(
  modalities: MistralModalities | null,
  features: Array<string> | null,
): MistralModalities | null {
  if (!modalities || !features?.includes('document-qna')) return modalities
  if (modalities.input.includes('file')) return modalities
  return { ...modalities, input: [...modalities.input, 'file'] }
}

/** `128k` → 131072, `1M` → 1048576. Any other spelling is unreadable. */
function suffixTokens(value: string): number | null {
  const match = /^(\d+(?:\.\d+)?)(k|M)$/.exec(value)
  if (!match?.[1] || !match[2]) return null
  const tokens = Number(match[1]) * (match[2] === 'M' ? 1024 * 1024 : 1024)
  return Number.isInteger(tokens) ? tokens : null
}

function statLabel(node: Json): string | null {
  const props = rscProps(node)
  const className = props?.className
  if (typeof className !== 'string' || !className.includes('uppercase')) {
    return null
  }
  const leaves: Array<string> = []
  const walk = (value: Json) => {
    if (typeof value === 'string') leaves.push(value)
    else if (Array.isArray(value)) value.forEach(walk)
    else if (typeof value === 'object' && value !== null) {
      Object.values(value).forEach(walk)
    }
  }
  walk(props?.children ?? null)
  return leaves.includes('Max output') ? 'Max output' : null
}

function statValue(node: Json): string | null {
  const props = rscProps(node)
  const className = props?.className
  if (
    typeof className !== 'string' ||
    !className.includes('text-lg font-bold font-mono text-primary-soft')
  ) {
    return null
  }
  return typeof props?.children === 'string' ? props.children : null
}

/**
 * Tokens from the "Max output" stat. Null when the page has no such stat
 * or two layouts disagree. The context stat uses the same value style and
 * is not a max-output cap.
 */
export function parseMistralPageMaxOutput(html: string): number | null {
  const values = new Set<number>()
  // A closure write does not widen `let flag = false` (stays the literal
  // `false`), so the unreadable mark lives on an object.
  const mark = { unreadable: false }
  const visit = (node: Json) => {
    if (Array.isArray(node)) {
      for (let index = 0; index < node.length - 1; index++) {
        const current = node[index]
        const next = node[index + 1]
        if (current === undefined || next === undefined) continue
        if (statLabel(current) !== 'Max output') continue
        const raw = statValue(next)
        const tokens = raw === null ? null : suffixTokens(raw)
        if (tokens === null) mark.unreadable = true
        else values.add(tokens)
      }
      node.forEach(visit)
      return
    }
    if (typeof node === 'object' && node !== null) {
      Object.values(node).forEach(visit)
    }
  }
  for (const row of rscRows(html).values()) visit(row)
  if (mark.unreadable || values.size !== 1) return null
  return [...values][0] ?? null
}

interface WidgetMeter {
  price?: number
  originalPrice?: number
  denominator?: string
  label?: string
}

function isJsonRecord(value: Json): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function pricingWidgets(html: string): Array<JsonObject> {
  const found: Array<JsonObject> = []
  const visit = (node: Json) => {
    if (isJsonRecord(node)) {
      const custom =
        node.type === 'custom' &&
        typeof node.free === 'boolean' &&
        Array.isArray(node.input) &&
        Array.isArray(node.output)
      const flat =
        node.type === 'flat' &&
        typeof node.free === 'boolean' &&
        typeof node.denominator === 'string'
      if (custom || flat) found.push(node)
    }
    if (Array.isArray(node)) node.forEach(visit)
    else if (isJsonRecord(node)) Object.values(node).forEach(visit)
  }
  for (const row of rscRows(html).values()) visit(row)
  return found
}

function meterAmount(meter: WidgetMeter): number {
  const amount = meter.price
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new Error('mistral model page pricing: unreadable amount')
  }
  return amount
}

function priceFamily(
  denominator: string,
): 'tokens' | 'audio_minutes' | 'pages' | 'characters' | null {
  switch (denominator.trim().toLowerCase()) {
    case '/m tokens':
    case '/mtokens':
      return 'tokens'
    case '/min':
    case '/minute':
    case '/minutes':
      return 'audio_minutes'
    case '/1000 pages':
    case '/1000 page':
    case '/1000 annotated pages':
    case '/1000 annotated page':
      return 'pages'
    case '/m chars':
    case '/m char':
    case '/m characters':
      return 'characters'
    default:
      return null
  }
}

function tokenLever(
  side: 'input' | 'output',
  label: string | undefined,
): string {
  const name = (label ?? '').trim().toLowerCase()
  if (side === 'output') {
    if (name === '' || name === 'output') return 'output_tokens'
  } else if (name === 'cached input' || name === 'cached') {
    return 'cache_read_tokens'
  } else if (name === '' || name === 'input') return 'input_tokens'
  throw new Error(
    `mistral model page pricing: unknown ${side} label ${label ?? ''}`,
  )
}

function unitParam(
  unit: MistralUnit,
  side: 'input' | 'output',
  label: string | undefined,
): string {
  const cached = (label ?? '').toLowerCase().includes('cached')
  const names = UNIT_PARAMS[unit]
  // Each unit tuple is [input, cached, output], so the index is present.
  return side === 'output' ? names[2] : cached ? names[1] : names[0]
}

function widgetMeters(widget: JsonObject): Array<{
  side: 'input' | 'output'
  label?: string
  denominator: string
  amount: number
}> {
  if (widget.type === 'flat') {
    if (widget.free === true) {
      const amount =
        typeof widget.price === 'number' && Number.isFinite(widget.price)
          ? widget.price
          : 0
      if (amount > 0) {
        throw new Error(
          'mistral model page pricing: free widget has a positive price',
        )
      }
      return []
    }
    const denominator = widget.denominator
    if (typeof denominator !== 'string') {
      throw new Error('mistral model page pricing: meter has no denominator')
    }
    const amount = meterAmount(widget)
    return amount === 0 ? [] : [{ side: 'input', denominator, amount }]
  }
  const meters: Array<{
    side: 'input' | 'output'
    label?: string
    denominator: string
    amount: number
  }> = []
  for (const side of ['input', 'output'] as const) {
    const list = widget[side]
    if (!Array.isArray(list)) {
      throw new Error('mistral model page pricing: meters are not a list')
    }
    for (const item of list) {
      if (!isJsonRecord(item) || typeof item.denominator !== 'string') {
        throw new Error('mistral model page pricing: meter has no denominator')
      }
      const amount = meterAmount(item)
      if (amount < 0) {
        throw new Error('mistral model page pricing: negative amount')
      }
      if (amount === 0) continue
      meters.push({
        side,
        ...(typeof item.label === 'string' ? { label: item.label } : {}),
        denominator: item.denominator,
        amount,
      })
    }
  }
  if (widget.free === true) {
    if (meters.length > 0) {
      throw new Error(
        'mistral model page pricing: free widget has a positive price',
      )
    }
    return []
  }
  return meters
}

function listedFromMeters(
  meters: ReturnType<typeof widgetMeters>,
): MistralListedPrice | null {
  if (meters.length === 0) return null
  const tokenRates: Record<string, number> = {}
  const units: Array<{ unit: MistralUnit; param: string; rate: number }> = []
  for (const meter of meters) {
    const family = priceFamily(meter.denominator)
    if (!family) {
      throw new Error(
        `mistral model page pricing: unknown denominator ${meter.denominator}`,
      )
    }
    if (family === 'tokens') {
      const lever = tokenLever(meter.side, meter.label)
      if (tokenRates[lever] !== undefined) {
        throw new Error(`mistral model page pricing: repeated ${lever}`)
      }
      tokenRates[lever] = meter.amount / 1e6
      continue
    }
    // The native OCR widget publishes annotated pages as a distinct billed
    // quantity, not an ordinary-page rate or a surcharge on all pages.
    const annotated = /^\/1000 annotated pages?$/i.test(
      meter.denominator.trim(),
    )
    const param = annotated
      ? meter.side === 'input'
        ? 'annotated_pages'
        : 'output_annotated_pages'
      : unitParam(family, meter.side, meter.label)
    if (units.some((unit) => unit.param === param)) {
      throw new Error(`mistral model page pricing: repeated ${param}`)
    }
    const rate =
      family === 'pages'
        ? meter.amount / 1000
        : family === 'characters'
          ? meter.amount / 1e6
          : meter.amount
    units.push({ unit: family, param, rate })
  }
  if (Object.keys(tokenRates).length > 0 && units.length > 0) {
    if (units.some((unit) => unit.unit !== 'audio_minutes')) {
      throw new Error('mistral model page pricing: mixed units')
    }
    for (const unit of units) {
      if (tokenRates[unit.param] !== undefined) {
        throw new Error(`mistral model page pricing: repeated ${unit.param}`)
      }
      tokenRates[unit.param] = unit.rate
    }
    return { kind: 'tokens', rates: tokenRates }
  }
  if (Object.keys(tokenRates).length > 0) {
    return { kind: 'tokens', rates: tokenRates }
  }
  const unit = units[0]?.unit
  if (!unit || units.some((meter) => meter.unit !== unit)) {
    throw new Error('mistral model page pricing: mixed units')
  }
  return {
    kind: 'unit',
    meters: units.map((meter, index) => ({
      param: meter.param,
      rate: meter.rate,
      ...(index > 0 ? { default: 0 } : {}),
    })),
  }
}

/**
 * The model page's pricing widget. `price` is the current billed amount;
 * `originalPrice` is historical and never fills a missing price. `free` or
 * an all-zero widget is no card. Unreadable or conflicting widgets throw.
 */
export function parseMistralPagePrice(html: string): MistralListedPrice | null {
  const widgets = [
    ...new Map(
      pricingWidgets(html).map((widget) => [JSON.stringify(widget), widget]),
    ).values(),
  ]
  if (widgets.length === 0) return null
  const priced = widgets.flatMap((widget) => {
    const value = listedFromMeters(widgetMeters(widget))
    return value ? [value] : []
  })
  if (priced.length === 0) return null
  const first = JSON.stringify(priced[0])
  if (priced.some((row) => JSON.stringify(row) !== first)) {
    throw new Error('mistral model page pricing: widgets disagree')
  }
  return priced[0] ?? null
}

function catalogMeter(row: MistralCatalogModel['pricing'][number]): {
  side: 'input' | 'output'
  label?: string
  denominator: string
  amount: number
} {
  const embedded = /^(input|output|cached input) \(([^)]+)\)$/i.exec(
    row.label.trim(),
  )
  // The payload names the cached meter by direction (`inputCached`, label
  // "Cached input" or "Cached"); older records said it in the label alone.
  const cachedSide = row.direction === 'inputCached'
  if (row.unit === null) {
    const name = embedded?.[1]?.toLowerCase()
    const denominator = embedded?.[2]
    if (!name || !denominator || (cachedSide && name !== 'cached input')) {
      throw new Error(
        `mistral model page pricing: unreadable catalog meter ${JSON.stringify(row.label)}`,
      )
    }
    return {
      side: name === 'output' ? 'output' : 'input',
      ...(name === 'cached input' ? { label: 'Cached input' } : {}),
      denominator,
      amount: row.priceUsd,
    }
  }
  const name = row.label.trim().toLowerCase()
  const cached = name === 'cached input' || (cachedSide && name === 'cached')
  if (name !== 'input' && name !== 'output' && !cached) {
    throw new Error(
      `mistral model page pricing: unknown label ${JSON.stringify(row.label)}`,
    )
  }
  if (
    (name === 'output') !== (row.direction === 'output') ||
    (cachedSide && !cached)
  ) {
    throw new Error(
      `mistral model page pricing: label ${JSON.stringify(row.label)} disagrees with ${row.direction}`,
    )
  }
  return {
    side: row.direction === 'output' ? 'output' : 'input',
    ...(cached ? { label: 'Cached input' } : {}),
    denominator: row.unit,
    amount: row.priceUsd,
  }
}

/** The catalog record's USD price. An all-zero or empty list is no card. */
export function mistralCatalogPrice(
  model: MistralCatalogModel,
): MistralListedPrice | null {
  if (model.isFree && model.pricing.some((row) => row.priceUsd > 0)) {
    throw new Error(
      'mistral model page pricing: free catalog row has a positive price',
    )
  }
  const meters = []
  for (const row of model.pricing) {
    if (row.priceUsd < 0) {
      throw new Error('mistral model page pricing: negative amount')
    }
    if (row.priceUsd === 0) continue
    meters.push(catalogMeter(row))
  }
  if (meters.length === 0) return null
  return listedFromMeters(meters)
}

/**
 * The model page markdown's `Pricing:` line. One line, meters separated by
 * `;`. `Free` or an all-zero line is no card. A line that is present and
 * unreadable throws. No line is null: the HTML page was the price source.
 */
export function parseMistralMarkdownPrice(
  markdown: string,
): MistralListedPrice | null {
  const lines = [...markdown.matchAll(/^- Pricing: (.+)$/gm)].map(
    (match) => match[1]?.trim() ?? '',
  )
  if (lines.length === 0) return null
  if (lines.length > 1) {
    throw new Error('mistral model page pricing: multiple Pricing lines')
  }
  const parts = (lines[0] ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
  if (parts.length === 0) {
    throw new Error('mistral model page pricing: empty Pricing line')
  }
  let free = false
  let sideless: string | null = null
  const meters: Array<{
    side: 'input' | 'output'
    label?: string
    denominator: string
    amount: number
  }> = []
  for (const part of parts) {
    if (/^free$/i.test(part)) {
      free = true
      continue
    }
    // The side label is optional only on a Free line's $0 meter:
    // `Free; $0 /M Tokens` (moderation). Checked after the loop.
    const match =
      /^(?:(input|output|cached input)\s+)?\$([\d,]+(?:\.\d+)?)\s+(\/\S+(?:\s+\S+)*)$/i.exec(
        part,
      )
    const amount = Number(match?.[2]?.replace(/,/g, ''))
    if (!match?.[2] || !match[3] || !Number.isFinite(amount)) {
      throw new Error(
        `mistral model page pricing: unreadable markdown meter ${JSON.stringify(part)}`,
      )
    }
    if (!match[1]) {
      if (amount !== 0) {
        throw new Error(
          `mistral model page pricing: unreadable markdown meter ${JSON.stringify(part)}`,
        )
      }
      if (!priceFamily(match[3])) {
        throw new Error(
          `mistral model page pricing: unknown denominator ${match[3]}`,
        )
      }
      sideless = part
      continue
    }
    const label = match[1].toLowerCase()
    meters.push({
      side: label === 'output' ? 'output' : 'input',
      ...(label === 'cached input' ? { label: 'Cached input' } : {}),
      denominator: match[3],
      amount,
    })
  }
  if (sideless !== null && !free) {
    throw new Error(
      `mistral model page pricing: unreadable markdown meter ${JSON.stringify(sideless)}`,
    )
  }
  if (free && meters.some((meter) => meter.amount > 0)) {
    throw new Error(
      'mistral model page pricing: free markdown line has a positive price',
    )
  }
  if (free) return null
  return listedFromMeters(meters)
}

/**
 * The model page markdown's `- Release date: YYYY-MM-DD` line, as epoch
 * seconds (#708). No line is null: some pages (Timestral) state none. A
 * second line or a value that is not a calendar date throws.
 */
export function parseMistralMarkdownReleaseDate(
  markdown: string,
): number | null {
  const lines = [...markdown.matchAll(/^- Release date: (.+)$/gm)].map(
    (match) => match[1]?.trim() ?? '',
  )
  if (lines.length === 0) return null
  const date = lines[0] ?? ''
  const time = Date.parse(`${date}T00:00:00Z`)
  if (
    lines.length > 1 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    new Date(time).toISOString().slice(0, 10) !== date
  ) {
    throw new Error(
      `mistral model page release date: unreadable ${JSON.stringify(lines)}`,
    )
  }
  return time / 1000
}

/**
 * API name → docs slug from the models overview, current and deprecated
 * tables. A name two rows send to different slugs is omitted. An overview
 * that pairs nothing throws: the tables moved.
 */
function slugsFromCatalog(
  models: Array<MistralCatalogModel>,
): Map<string, string> {
  const out = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const model of models) {
    for (const id of model.modelIds) {
      const prior = out.get(id)
      if (prior && prior !== model.slug) {
        ambiguous.add(id)
        continue
      }
      out.set(id, model.slug)
    }
  }
  for (const id of ambiguous) out.delete(id)
  if (out.size === 0) {
    throw new Error('mistral models overview: parsed 0 API slugs')
  }
  return out
}

export function parseMistralApiSlugs(markdown: string): Map<string, string> {
  const catalog = parseMistralCatalog(markdown)
  if (catalog.length > 0) return slugsFromCatalog(catalog)
  if (markdown.includes('__next_f')) {
    throw new Error('mistral models overview: parsed 0 API slugs')
  }
  const out = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const match of markdown.matchAll(
    /\|\s*\[[^\]]*\]\((\/models\/([a-z0-9-]+))\)\s*\|\s*`([^`]+)`\s*\|/g,
  )) {
    const slug = match[2]
    const id = match[3]
    if (!slug || !id) continue
    const prior = out.get(id)
    if (prior && prior !== slug) {
      ambiguous.add(id)
      continue
    }
    out.set(id, slug)
  }
  for (const id of ambiguous) out.delete(id)
  if (out.size === 0) {
    throw new Error('mistral models overview: parsed 0 API slugs')
  }
  return out
}

/**
 * The maker a Summary names, or null when it makes no third-party claim.
 * Only a Summary that opens "A third-party ... model from <Name>" names
 * one; the name ends at the sentence (a full stop then a space or the
 * end), a comma or semicolon, or the first word with no capital or digit,
 * so `Z.ai`, `01.AI` and `xAI` stay whole. Any other wording that says
 * "third-party" throws: a new phrasing must fail loudly, never read as
 * one of Mistral's own models.
 */
export function mistralSummaryMaker(summary: string): string | null {
  const text = summary.trim()
  if (!/third-party/i.test(text)) return null
  const rest = /^An? third-party\b[^.,;]*?\bmodel from (.+)$/i.exec(text)?.[1]
  const sentence = rest?.split(/\.(?=\s|$)|[,;]/)[0] ?? ''
  const name =
    /^[\w.&'-]*[A-Z0-9][\w.&'-]*(?: [\w.&'-]*[A-Z0-9][\w.&'-]*)*/.exec(
      sentence,
    )?.[0]
  if (!name) {
    throw new Error(
      `mistral models overview: unreadable third-party summary ${JSON.stringify(text)}`,
    )
  }
  return name
}

/**
 * The overview's third-party makers (issue #710): API name → maker as
 * written (`mistralSummaryMaker`). `named` is every id in an API name
 * column, current or deprecated: only those can be said to name no maker.
 * `thirdParty` is every id of a record tagged `third-party` whose Summary
 * names no maker (GLM-5.4 shipped with an empty Summary, 2026-12-02): made
 * elsewhere, by a company the page does not name.
 * Throws when the overview names no API ids: the table moved.
 */
export function parseMistralMakers(markdown: string): {
  makers: Map<string, string>
  named: Set<string>
  thirdParty: Set<string>
} {
  const catalog = parseMistralCatalog(markdown)
  const makers = new Map<string, string>()
  const named = new Set<string>()
  const thirdParty = new Set<string>()
  if (catalog.length > 0) {
    parseMistralApiSlugs(markdown)
    for (const model of catalog) {
      const maker = mistralSummaryMaker(model.shortDescription)
      for (const id of model.modelIds) {
        named.add(id)
        if (!maker) {
          if (model.thirdParty) thirdParty.add(id)
          continue
        }
        const prior = makers.get(id)
        if (prior && prior !== maker) {
          throw new Error(`mistral models overview: ${id} names two makers`)
        }
        makers.set(id, maker)
      }
    }
    for (const id of makers.keys()) thirdParty.delete(id)
    return { makers, named, thirdParty }
  }
  parseMistralApiSlugs(markdown)
  for (const match of markdown.matchAll(
    /^\|\s*\[[^\]]*\]\([^)]*\)\s*\|\s*`([^`]+)`\s*\|[^|]*\|[^|]*\|\s*([^|]*)\|/gm,
  )) {
    const id = match[1]
    if (!id) continue
    named.add(id)
    const maker = mistralSummaryMaker(match[2] ?? '')
    if (maker) makers.set(id, maker)
  }
  return { makers, named, thirdParty }
}

export interface MistralModelPage {
  slug: string
  ids: Array<string>
  /** A family page: the catalog record names no API id and no summary (#820). */
  family?: true
  hash: string
  serverTools?: Array<string>
  modalities?: MistralModalities | null
  maxOutput?: number | null
  pagePrice?: MistralListedPrice | null
  /** Set when `pagePrice` was read from the markdown twin, not the HTML widget. */
  priceUrl?: string
  priceHash?: string
  /**
   * The markdown twin 404'd, so this page does not say the price is gone.
   * Its ids stay out of `seen`: `clearUnpriced` would otherwise null a
   * card the source could not be read for.
   */
  priceUnread?: boolean
  /** The markdown twin's `Release date`, or the catalog timestamp, epoch seconds. */
  releasedAt?: number | null
  /** The HTML page, when `releasedAt` was read from the catalog record. */
  releaseUrl?: string
  /** Hash of the markdown twin `releasedAt` was read from. */
  markdownHash?: string
  /** The markdown twin 404'd: its release date was not read. */
  markdownUnread?: boolean
  features?: Array<string> | null
  extractedAt?: string
}

/**
 * API id → rates. A priced slug with no ids throws: caching a partial map
 * would drop those models' stored cards for the cache TTL. A family page
 * is the exception: its table row prices no id, and each version's own
 * page states the version's price.
 */
export function indexMistralApiIds(
  bySlug: Map<string, MistralListedPrice>,
  pages: Array<MistralModelPage>,
): Map<string, MistralListedPrice> {
  const bySlugPage = new Map(pages.map((page) => [page.slug, page]))
  const missing = [...bySlug.keys()].filter((slug) => {
    const page = bySlugPage.get(slug)
    return !page?.family && (page?.ids.length ?? 0) === 0
  })
  if (missing.length > 0) {
    throw new Error(`mistral model pages: no API ids for ${missing.join(', ')}`)
  }
  const byId = new Map<string, MistralListedPrice>()
  const conflicts = new Set<string>()
  for (const page of pages) {
    const rates = bySlug.get(page.slug)
    if (!rates) continue
    const serialized = JSON.stringify(rates)
    for (const id of page.ids) {
      const prior = byId.get(id)
      if (!prior) {
        byId.set(id, rates)
        continue
      }
      if (JSON.stringify(prior) !== serialized) conflicts.add(id)
    }
  }
  for (const id of conflicts) byId.delete(id)
  return byId
}

type PricedFacts = Pick<
  ModelInfo,
  | 'pricing'
  | 'factSources'
  | 'serverTools'
  | 'modalities'
  | 'absent'
  | 'releasedAt'
>

interface MistralStatedModalities {
  modalities: MistralModalities
  url: string
  hash: string
}

/**
 * API id → modalities its model page states. An id two pages state
 * differently gets none, like a price.
 *
 * Pages the pricing table does not link are fetched when a listed id is
 * an API name on the models overview, else when it matches one index
 * slug: the slug itself, a trailing `-MMDD` unfolded to `-MM-DD`, or the
 * id with a `labs-` prefix removed. Zero or several index matches fetch
 * nothing.
 */
export function indexMistralModalities(
  pages: Array<MistralModelPage>,
): Map<string, MistralStatedModalities> {
  const out = new Map<string, MistralStatedModalities>()
  const conflicts = new Set<string>()
  for (const page of pages) {
    if (!page.modalities) continue
    const stated = {
      modalities: page.modalities,
      url: MISTRAL_MODEL_PAGE(page.slug),
      hash: page.hash,
    }
    for (const id of page.ids) {
      const prior = out.get(id)
      if (!prior) out.set(id, stated)
      else if (
        JSON.stringify(prior.modalities) !== JSON.stringify(page.modalities)
      ) {
        conflicts.add(id)
      }
    }
  }
  for (const id of conflicts) out.delete(id)
  return out
}

interface MistralHostedTools {
  tools: Array<string>
  url: string
  hash: string
}

/** API id → tool ids named on a model page. Pages that name none are absent. */
export function indexMistralServerTools(
  pages: Array<MistralModelPage>,
): Map<string, MistralHostedTools> {
  const out = new Map<string, MistralHostedTools>()
  for (const page of pages) {
    const named = page.serverTools ?? []
    if (named.length === 0) continue
    const url = MISTRAL_MODEL_PAGE(page.slug)
    for (const id of page.ids) {
      const prior = out.get(id)
      const tools = [...new Set([...(prior?.tools ?? []), ...named])].sort()
      out.set(id, { tools, url, hash: page.hash })
    }
  }
  return out
}

/**
 * Deprecated id → successor, when the changelog says the successor is the
 * same price. OCR and Voxtral stay out of this map (issue #116).
 */
export function parseMistralSamePrice(html: string): Map<string, string> {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
  const out = new Map<string, string>()
  const pattern =
    /\(\s*([a-z0-9-]+)\s*\)\s+is deprecated[\s\S]{0,300}?Use[\s\S]{0,200}?\(\s*([a-z0-9-]+)\s*\)\s+instead, at the same price/gi
  for (const match of text.matchAll(pattern)) {
    const from = match[1]
    const to = match[2]
    if (!from || !to || from === to) continue
    if (/ocr|voxtral|embed/.test(from) || /ocr|voxtral|embed/.test(to)) {
      continue
    }
    out.set(from, to)
  }
  return out
}

export const MISTRAL_MODELS_INDEX = 'https://docs.mistral.ai/models'

const INDEX_SKIP = new Set(['overview', 'model-cards', 'model-selection-guide'])

/**
 * Docs slugs linked from the models index. An empty parse throws. A
 * `/models/` under another path is not a docs page: the records link
 * `legal.mistral.ai/ai-governance/models/mistral-medium-3` (#820).
 */
export function parseMistralModelIndex(html: string): Array<string> {
  const slugs = new Set<string>()
  for (const match of html.matchAll(
    /(?<!\/[a-z0-9-]+)\/models\/([a-z0-9-]+)/g,
  )) {
    const slug = match[1]
    if (!slug || INDEX_SKIP.has(slug) || slug.startsWith('page-')) continue
    slugs.add(slug)
  }
  return [...slugs]
}

/**
 * Slug spellings a listed id might have had: itself, a trailing `-MMDD`
 * unfolded to `-MM-DD`, and the id with a `labs-` prefix removed.
 */
function mistralPageCandidates(id: string): Array<string> {
  const unfolded = id.replace(/-(\d{2})(\d{2})$/, '-$1-$2')
  const stripped = id.startsWith('labs-') ? id.slice('labs-'.length) : id
  return [...new Set([id, unfolded, stripped])]
}

/**
 * The one index slug a listed id is. Null when none or more than one of
 * the exact slug, the unfolded date, and the `labs-`-stripped id match.
 */
export function mistralIndexSlugFor(
  id: string,
  slugs: ReadonlySet<string>,
): string | null {
  const hits = mistralPageCandidates(id).filter((name) => slugs.has(name))
  return hits.length === 1 ? (hits[0] ?? null) : null
}

interface PageSourced<T> {
  value: T
  url: string
  hash: string
}

function indexPageField<T>(
  pages: Array<MistralModelPage>,
  read: (page: MistralModelPage) => T | null | undefined,
  source: (page: MistralModelPage) => { url: string; hash: string } = (
    page,
  ) => ({
    url: MISTRAL_MODEL_PAGE(page.slug),
    hash: page.hash,
  }),
): Map<string, PageSourced<T>> {
  const out = new Map<string, PageSourced<T>>()
  const conflicts = new Set<string>()
  for (const page of pages) {
    const value = read(page)
    if (value == null) continue
    const stated = {
      value,
      ...source(page),
    }
    const serialized = JSON.stringify(value)
    for (const id of page.ids) {
      const prior = out.get(id)
      if (!prior) out.set(id, stated)
      else if (JSON.stringify(prior.value) !== serialized) conflicts.add(id)
    }
  }
  for (const id of conflicts) out.delete(id)
  return out
}

/** Card lookup by API model id. `seen` is every id a fetched page names. */
export interface MistralPricingLookup {
  (rawId: string): PricedFacts
  seen: ReadonlySet<string>
}

/**
 * The web-search guide as markdown. `/studio/agents/agent-tools/websearch.md`
 * redirects to this `llms.txt` document (checked 2026-11-27). The HTML page
 * is the same move as the reasoning guide.
 */
export const MISTRAL_WEBSEARCH_URL =
  'https://docs.mistral.ai/llms/studio/agents/agent-tools/websearch/llms.txt'

/**
 * The web search guide's tool ids (#409). It states the tool "allows any
 * of our models to access the web" and that it works with the
 * Conversations API (`/v1/conversations`), not Chat Completions; the ids
 * are the bullets directly under "There are two versions:". Later schema
 * bullets (`name`, `type`, …) are not tool ids. Without the any-model
 * sentence, the Conversations scope, or an id, it throws. Mistral's other
 * built-in tools (code interpreter, image generation, libraries) make no
 * any-model statement, so they are not read.
 */
export function parseMistralWebSearchTools(markdown: string): Array<string> {
  const page = mistralDocsMarkdown(markdown)
  if (!/allows any of our models to access the web/.test(page)) {
    throw new Error('mistral websearch guide: no any-model statement')
  }
  if (!/work with the \[Conversations API\]/.test(page)) {
    throw new Error('mistral websearch guide: no Conversations API scope')
  }
  const versions = page.split(/^There are two versions:$/m)[1] ?? ''
  const ids: Array<string> = []
  for (const line of versions.split('\n')) {
    const match = /^- `([a-z][a-z0-9_]*)`:/.exec(line)
    if (match?.[1]) {
      ids.push(match[1])
      continue
    }
    if (ids.length > 0 && line.trim() !== '') break
  }
  if (ids.length === 0) {
    throw new Error('mistral websearch guide: names no tool id')
  }
  return ids
}

/** The guide's tools for a page that lists `agents-conversations`. */
export function mistralConversationTools(
  features: Array<string> | null | undefined,
  webSearch: ReadonlyArray<string>,
): Array<string> {
  return features?.includes('agents-conversations') ? [...webSearch] : []
}

const MISTRAL_LISTED_PRICE = z.union([
  z.object({
    kind: z.literal('tokens'),
    rates: z.record(z.string(), z.number()),
    cacheReadNotOffered: z.literal(true).optional(),
  }),
  z.object({
    kind: z.literal('unit'),
    meters: z.array(
      z.object({
        param: z.string(),
        rate: z.number(),
        default: z.number().optional(),
      }),
    ),
  }),
])

const MISTRAL_PRICING_TABLE = z.object({
  bySlug: z.record(z.string(), MISTRAL_LISTED_PRICE),
  samePrice: z.record(z.string(), z.string()),
  hash: z.string(),
  extractedAt: z.string(),
})

const MISTRAL_MODEL_PAGE_FACTS = z.object({
  releasedAt: z.number().nullable(),
  releaseUrl: z.string().optional(),
  markdownHash: z.string().optional(),
  markdownUnread: z.boolean().optional(),
  ids: z.array(z.string()),
  family: z.literal(true).optional(),
  hash: z.string(),
  serverTools: z.array(z.string()),
  modalities: z
    .object({ input: z.array(z.string()), output: z.array(z.string()) })
    .nullable(),
  features: z.array(z.string()).nullable(),
  maxOutput: z.number().nullable(),
  pagePrice: MISTRAL_LISTED_PRICE.nullable(),
  priceUrl: z.string().optional(),
  priceHash: z.string().optional(),
  priceUnread: z.boolean().optional(),
  extractedAt: z.string(),
})

const MISTRAL_API_SLUGS = z.record(z.string(), z.string())

const MISTRAL_MODEL_INDEX = z.array(z.string())

const MISTRAL_WEB_SEARCH_TOOLS = z.object({
  tools: z.array(z.string()),
  hash: z.string(),
})

/**
 * Card lookup by API model id.
 *
 * `retiredIds` are ids a migration guide still names after the overview
 * dropped them. Each candidate page is fetched. A 404 is that page gone.
 * When every candidate 404s, the id is not in `seen`: the source did not
 * state that the price is gone, so the lookup marks it `unavailable`.
 * Any other status still throws.
 */
export async function mistralModelPricing(
  kv?: KVNamespace,
  listedIds: ReadonlyArray<string> = [],
  cached: typeof cachedDocs = cachedDocs,
  retiredIds: ReadonlyArray<string> = [],
  /**
   * Listing aliases that are not themselves listed rows. Their pages are
   * loaded so a tool statement can be copied onto the listed id (#707).
   * A page that does not exist is left unread; it does not clear a price.
   */
  aliasIds: ReadonlyArray<string> = [],
): Promise<MistralPricingLookup> {
  const table = await cached(
    kv,
    MISTRAL_PRICING_URL,
    async () => {
      const [html, changelog] = await Promise.all([
        fetchText(MISTRAL_PRICING_URL),
        fetchText(MISTRAL_CHANGELOG_URL),
      ])
      const bySlug = parseMistralPricing(html)
      assertParsed(bySlug, 'mistral pricing page')
      return {
        bySlug: Object.fromEntries(bySlug),
        samePrice: Object.fromEntries(parseMistralSamePrice(changelog)),
        hash: await sha256Text(html),
        extractedAt: new Date().toISOString(),
      }
    },
    MISTRAL_PRICING_TABLE,
  )
  const bySlug = new Map(Object.entries(table.bySlug))
  const loadPage = async (slug: string): Promise<MistralModelPage> => {
    const url = MISTRAL_MODEL_PAGE(slug)
    const page = await cached(
      kv,
      url,
      async () => {
        const body = await fetchText(url)
        const catalog = mistralPageCatalog(body, slug)
        const ids = catalog ? catalog.modelIds : parseMistralApiIds(body, slug)
        const features = catalog
          ? catalog.features
          : parseMistralPageFeatures(body)
        // A family page (`magistral-small`) names no API id: its versions
        // have their own pages. Any other page with none is unreadable.
        const family = catalog?.family === true && ids.length === 0
        if (ids.length === 0 && !family) {
          throw new Error(`mistral model page ${slug}: parsed 0 API ids`)
        }
        let pagePrice = parseMistralPagePrice(body)
        if (!pagePrice && catalog) pagePrice = mistralCatalogPrice(catalog)
        let priceUrl: string | undefined
        let priceHash: string | undefined
        let priceUnread = false
        const hash = await sha256Text(body)
        let releasedAt: number | null = null
        let releaseUrl: string | undefined
        let markdownHash: string | undefined
        let markdownUnread = false
        if (catalog) {
          releasedAt = mistralCatalogInstant(
            catalog.releasedAt,
            'mistral model page release date',
          )
          releaseUrl = url
          if (pagePrice) {
            priceUrl = url
            priceHash = hash
          }
        } else {
          // The markdown twin states the release date, and the price when
          // the HTML widget is gone. A 404 leaves both unread. An HTML
          // redirect is the same as a missing twin.
          const mdUrl = `${url}.md`
          let markdown: string | null = null
          try {
            markdown = await fetchText(mdUrl)
          } catch (error) {
            if (!isMissingDocsPage(error)) throw error
          }
          if (markdown && isHtmlDocument(markdown)) markdown = null
          markdownHash = markdown ? await sha256Text(markdown) : undefined
          markdownUnread = markdown === null
          releasedAt = markdown
            ? parseMistralMarkdownReleaseDate(markdown)
            : null
          // The pricing table already priced this slug. Its page's markdown
          // is a second statement of the same card, not a replacement.
          if (!pagePrice && !bySlug.has(slug)) {
            // The twin is the price source. A 404 is not "no price".
            if (markdown === null) priceUnread = true
            const stated = markdown ? parseMistralMarkdownPrice(markdown) : null
            if (stated && markdownHash) {
              pagePrice = stated
              priceUrl = mdUrl
              priceHash = markdownHash
            }
          }
        }
        return {
          releasedAt,
          ...(releaseUrl ? { releaseUrl } : {}),
          ...(markdownHash ? { markdownHash } : {}),
          ...(markdownUnread ? { markdownUnread: true } : {}),
          ids,
          ...(family ? { family: true as const } : {}),
          hash,
          serverTools: parseMistralPageTools(body),
          modalities: withDocumentInput(
            catalog
              ? mistralCatalogModalities(catalog)
              : parseMistralPageModalities(body),
            features,
          ),
          features,
          maxOutput: catalog
            ? catalog.maxOutputTokens
            : parseMistralPageMaxOutput(body),
          pagePrice,
          ...(priceUrl && priceHash ? { priceUrl, priceHash } : {}),
          ...(priceUnread ? { priceUnread: true } : {}),
          extractedAt: new Date().toISOString(),
        }
      },
      MISTRAL_MODEL_PAGE_FACTS,
    )
    return { slug, ...page }
  }
  const tablePages = await mapConcurrent([...bySlug.keys()], 6, loadPage)
  const covered = new Set(tablePages.flatMap((page) => page.ids))
  const missing = listedIds.filter((id) => !covered.has(id))
  const unresolved = [
    ...missing,
    ...aliasIds.filter((id) => !covered.has(id) && !listedIds.includes(id)),
  ]
  let extraSlugs: Array<string> = []
  if (unresolved.length > 0) {
    const overview = await cached(
      kv,
      `${MISTRAL_DEPRECATIONS_URL}#api-slugs`,
      async () => {
        const markdown = await fetchText(MISTRAL_DEPRECATIONS_URL)
        return Object.fromEntries(parseMistralApiSlugs(markdown))
      },
      MISTRAL_API_SLUGS,
    )
    const apiSlugs = new Map(Object.entries(overview))
    const fromOverview = unresolved.flatMap((id) => {
      const slug = apiSlugs.get(id)
      return slug && !bySlug.has(slug) ? [slug] : []
    })
    const stillMissing = unresolved.filter((id) => {
      const slug = apiSlugs.get(id)
      return !(slug && !bySlug.has(slug))
    })
    let fromIndex: Array<string> = []
    if (stillMissing.length > 0) {
      const slugs = await cached(
        kv,
        // `#index-v2`: the stored v1 parse holds legal-site slugs (#820).
        `${MISTRAL_MODELS_INDEX}#index-v2`,
        async () => {
          const html = await fetchText(MISTRAL_MODELS_INDEX)
          const parsed = parseMistralModelIndex(html)
          if (parsed.length === 0) {
            throw new Error('mistral models index: parsed 0 slugs')
          }
          return parsed
        },
        MISTRAL_MODEL_INDEX,
      )
      const index = new Set(slugs)
      fromIndex = stillMissing.flatMap((id) => {
        const slug = mistralIndexSlugFor(id, index)
        return slug && !bySlug.has(slug) ? [slug] : []
      })
    }
    extraSlugs = [...new Set([...fromOverview, ...fromIndex])]
  }
  const extraPages = await mapConcurrent(extraSlugs, 6, loadPage)
  const pages = [...tablePages, ...extraPages]
  const gone = new Set<string>()
  const knownSlugs = new Set([
    ...pages.map((page) => page.slug),
    ...bySlug.keys(),
  ])
  const named = new Set(pages.flatMap((page) => page.ids))
  const probes = [
    ...new Set(
      retiredIds
        .filter((id) => !named.has(id))
        .flatMap((id) => mistralPageCandidates(id))
        .filter((slug) => !knownSlugs.has(slug)),
    ),
  ]
  const probed = await mapConcurrent(probes, 6, async (slug) => {
    try {
      return await loadPage(slug)
    } catch (error) {
      if (!isMissingDocsPage(error)) throw error
      gone.add(slug)
      return null
    }
  })
  for (const page of probed) {
    if (page) pages.push(page)
  }
  const pageGone = new Set(
    retiredIds.filter((id) => {
      if (pages.some((page) => page.ids.includes(id))) return false
      const candidates = mistralPageCandidates(id)
      return candidates.length > 0 && candidates.every((slug) => gone.has(slug))
    }),
  )
  const byId = indexMistralApiIds(bySlug, pages)
  for (const [from, to] of Object.entries(table.samePrice)) {
    const rates = byId.get(to)
    if (!rates || byId.has(from)) continue
    byId.set(from, rates)
  }
  assertParsed(byId, 'mistral model pages')
  const tools = indexMistralServerTools(pages)
  // Every page read and none states modalities is a reshaped site, not
  // a catalog without media. Throwing keeps the stored column.
  if (!pages.some((page) => page.modalities)) {
    throw new Error(
      `mistral model pages: 0 of ${String(pages.length)} state modalities`,
    )
  }
  const modalities = indexMistralModalities(pages)
  const maxOutput = indexPageField(pages, (page) => page.maxOutput)
  const pageRates = indexPageField(
    pages,
    (page) => page.pagePrice,
    (page) => ({
      url: page.priceUrl ?? MISTRAL_MODEL_PAGE(page.slug),
      hash: page.priceHash ?? page.hash,
    }),
  )
  const featured = indexPageField(pages, (page) => page.features)
  const released = indexPageField(
    pages,
    (page) => page.releasedAt,
    (page) => ({
      url: page.releaseUrl ?? `${MISTRAL_MODEL_PAGE(page.slug)}.md`,
      hash: page.markdownHash ?? page.hash,
    }),
  )
  // Every page read and none states a release date is a renamed label,
  // not a catalog without dates. Throwing keeps the stored dates.
  if (!pages.some((page) => page.releasedAt != null)) {
    throw new Error(
      `mistral model pages: 0 of ${String(pages.length)} state a release date`,
    )
  }
  // A 404 twin is unread, not dateless: those rows keep the stored date
  // and say so. A twin read with no date line is a plain null.
  const releaseUnread = new Set(
    pages.filter((page) => page.markdownUnread).flatMap((page) => page.ids),
  )
  const webSearch = await cached(
    kv,
    MISTRAL_WEBSEARCH_URL,
    async () => {
      const markdown = await fetchText(MISTRAL_WEBSEARCH_URL)
      return {
        tools: parseMistralWebSearchTools(markdown),
        hash: await sha256Text(markdown),
      }
    },
    MISTRAL_WEB_SEARCH_TOOLS,
  )
  // A 404 markdown twin was not read. Those ids stay out of `seen` so a
  // missing file cannot clear a stored card, and the lookup keeps it.
  const priceUnread = new Set(
    pages.filter((page) => page.priceUnread).flatMap((page) => page.ids),
  )
  const seen = new Set(
    pages.filter((page) => !page.priceUnread).flatMap((page) => page.ids),
  )
  const lookup = (rawId: string): PricedFacts => {
    const tableRow = byId.get(rawId)
    const pageRow = pageRates.get(rawId)
    const row = tableRow ?? pageRow?.value
    const pricing = row
      ? mistralRateCard(
          row,
          tableRow
            ? {
                url: MISTRAL_PRICING_URL,
                hash: table.hash,
                extractedAt: table.extractedAt,
              }
            : {
                url: pageRow?.url ?? MISTRAL_PRICING_URL,
                hash: pageRow?.hash ?? table.hash,
                extractedAt:
                  pages.find((page) => page.ids.includes(rawId))?.extractedAt ??
                  table.extractedAt,
              },
        )
      : null
    const hosted = tools.get(rawId)
    const pricingFacts = pricing
      ? tagDocsFacts(
          { pricing },
          tableRow
            ? MISTRAL_PRICING_URL
            : (pageRow?.url ?? MISTRAL_PRICING_URL),
          tableRow ? table.hash : pageRow?.hash,
        )
      : {}
    const cacheReadAbsent =
      tableRow?.kind === 'tokens' &&
      tableRow.cacheReadNotOffered === true &&
      tableRow.rates.cache_read_tokens === undefined
        ? {
            cacheRead: {
              derivation: 'docs-derived' as const,
              sourceUrl: MISTRAL_PRICING_URL,
              sourceHash: table.hash,
              path: 'not-offered',
            },
          }
        : {}
    const features = featured.get(rawId)
    const builtIn = mistralConversationTools(features?.value, webSearch.tools)
    const serverTools = [
      ...new Set([...(hosted?.tools ?? []), ...builtIn]),
    ].sort()
    const toolSources: Record<string, FactSource> = {}
    for (const tool of builtIn) {
      toolSources[tool] = {
        derivation: 'docs-derived',
        sourceUrl: features?.url,
        sourceHash: features?.hash,
        path: `Features.agents-conversations; ${MISTRAL_WEBSEARCH_URL} (any model, Conversations API /v1/conversations only)`,
      }
    }
    for (const tool of hosted?.tools ?? []) {
      toolSources[tool] = {
        derivation: 'docs-derived',
        sourceUrl: hosted?.url,
        sourceHash: hosted?.hash,
        path: `serverTools.${tool}`,
      }
    }
    // A model page read for this id whose Features name no conversations
    // tools and whose tools sections name none is silent (#707).
    const toolFacts =
      serverTools.length > 0
        ? { serverTools: toolSources }
        : features
          ? { serverTools: serverToolsSilent(features.url) }
          : {}
    const stated = modalities.get(rawId)
    const modalityFacts = stated
      ? tagDocsFacts({ modalities: stated.modalities }, stated.url, stated.hash)
      : {}
    const cap = maxOutput.get(rawId)
    const maxFacts = cap
      ? tagDocsFacts({ maxOutput: cap.value }, cap.url, cap.hash)
      : {}
    const release = released.get(rawId)
    const releaseFacts: ModelFactSources = release
      ? {
          releasedAt: {
            derivation: 'docs-derived',
            sourceUrl: release.url,
            sourceHash: release.hash,
            path: 'Release date',
          },
        }
      : {}
    const factSources = {
      ...pricingFacts,
      ...cacheReadAbsent,
      ...toolFacts,
      ...modalityFacts,
      ...maxFacts,
      ...releaseFacts,
    }
    const pricingUnread =
      !pricing &&
      !seen.has(rawId) &&
      (priceUnread.has(rawId) || pageGone.has(rawId))
    const releasedUnread = !release && releaseUnread.has(rawId)
    const absent = {
      ...(pricingUnread ? { pricing: 'unavailable' as const } : {}),
      ...(releasedUnread ? { releasedAt: 'unavailable' as const } : {}),
    }
    if (
      !pricing &&
      serverTools.length === 0 &&
      !features &&
      !stated &&
      !cap &&
      !release &&
      Object.keys(absent).length === 0
    ) {
      return {}
    }
    return {
      ...(release ? { releasedAt: release.value } : {}),
      ...(pricing ? { pricing } : {}),
      ...(Object.keys(absent).length > 0 ? { absent } : {}),
      ...(serverTools.length > 0 ? { serverTools } : {}),
      ...(stated ? { modalities: stated.modalities } : {}),
      ...(cap ? { maxOutput: cap.value } : {}),
      ...(Object.keys(factSources).length > 0 ? { factSources } : {}),
    }
  }
  lookup.seen = seen
  return lookup
}

const ALIAS_FACTS = [
  'pricing',
  'modalities',
  'maxOutput',
  'reasoning',
  'serverTools',
  // The listing's mutual alias names the snapshot an id is, so it settles
  // an id two pages date differently (`voxtral-mini-tts-latest`).
  'releasedAt',
  'maker',
] as const

/**
 * Copy a fact onto mutual listing aliases when every member that has it
 * agrees. When they do not, an id whose listing `name` is another member
 * of the group still takes that member's fact, and a member that already
 * has its own fact keeps it. A `name` that is not a listed id copies
 * nothing. The copy keeps the donor's docs URL.
 */
export function copyMistralAliasFacts(
  models: Array<ModelInfo>,
  aliases: ReadonlyMap<string, ReadonlyArray<string>>,
  namedAs: ReadonlyMap<string, string> = new Map(),
): void {
  const byId = new Map(models.map((model) => [model.rawId, model]))
  const parent = new Map<string, string>()
  const find = (id: string): string => {
    const root = parent.get(id) ?? id
    if (root === id) return id
    const found = find(root)
    parent.set(id, found)
    return found
  }
  const union = (left: string, right: string) => {
    const a = find(left)
    const b = find(right)
    if (a !== b) parent.set(a, b)
  }
  const grouped = new Set<string>()
  for (const [id, names] of aliases) {
    if (!byId.has(id)) continue
    for (const other of names) {
      if (other === id || !byId.has(other)) continue
      if (!aliases.get(other)?.includes(id)) continue
      union(id, other)
      grouped.add(id)
      grouped.add(other)
    }
  }
  const groups = new Map<string, Array<string>>()
  for (const id of grouped) {
    const root = find(id)
    const group = groups.get(root) ?? []
    group.push(id)
    groups.set(root, group)
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue
    for (const fact of ALIAS_FACTS) {
      const donors = group.flatMap((id) => {
        const model = byId.get(id)
        return model && model[fact] != null ? [model] : []
      })
      if (donors.length === 0) continue
      const first = donors[0]
      if (!first) continue
      const serialized = JSON.stringify(first[fact])
      const agreed = donors.every(
        (donor) => JSON.stringify(donor[fact]) === serialized,
      )
      for (const id of group) {
        const target = byId.get(id)
        if (!target || target[fact] != null) continue
        const named = namedAs.get(id)
        const namedDonor =
          named && group.includes(named) ? byId.get(named) : undefined
        const donor = agreed ? first : namedDonor
        if (!donor || donor[fact] == null) continue
        Object.assign(target, { [fact]: donor[fact] })
        const source = donor.factSources?.[fact]
        if (!source) continue
        target.factSources = { ...target.factSources, [fact]: source }
      }
    }
    // Source-silent keeps serverTools null, so the loop above skips it.
    // Copy it only when no member has a tool list and every silent
    // statement agrees (#707). A member that already has one keeps it.
    if (group.some((id) => byId.get(id)?.serverTools != null)) continue
    const silent = group.flatMap((id) => {
      const source = byId.get(id)?.factSources?.serverTools
      return source?.derivation === 'source-silent' ? [source] : []
    })
    const agreed = silent[0]
    if (!agreed) continue
    const serialized = JSON.stringify(agreed)
    if (!silent.every((source) => JSON.stringify(source) === serialized)) {
      continue
    }
    for (const id of group) {
      const target = byId.get(id)
      if (!target || target.factSources?.serverTools) continue
      target.factSources = { ...target.factSources, serverTools: agreed }
    }
  }
}

/**
 * Copy a tool statement from a listing alias that is not a listed row,
 * once that alias's page has been read (#707). Listed mutual aliases are
 * `copyMistralAliasFacts`. Nothing is copied when the pages disagree, or
 * when this row already has a tool statement.
 */
export function copyMistralUnlistedAliasTools(
  models: Array<ModelInfo>,
  aliases: ReadonlyMap<string, ReadonlyArray<string>>,
  lookup: (rawId: string) => {
    serverTools?: Array<string> | null
    factSources?: ModelInfo['factSources']
  },
): void {
  const listed = new Set(models.map((model) => model.rawId))
  for (const model of models) {
    if (model.serverTools != null || model.factSources?.serverTools) continue
    const stated: Array<{
      serverTools?: Array<string>
      source: NonNullable<ModelInfo['factSources']>['serverTools']
    }> = []
    for (const id of aliases.get(model.rawId) ?? []) {
      if (listed.has(id)) continue
      const facts = lookup(id)
      const source = facts.factSources?.serverTools
      if (!source) continue
      if (facts.serverTools != null && facts.serverTools.length > 0) {
        stated.push({ serverTools: facts.serverTools, source })
      } else if (source.derivation === 'source-silent') {
        stated.push({ source })
      }
    }
    const donor = stated[0]
    if (!donor) continue
    const serialized = JSON.stringify(donor)
    if (!stated.every((row) => JSON.stringify(row) === serialized)) continue
    if (donor.serverTools) model.serverTools = donor.serverTools
    model.factSources = { ...model.factSources, serverTools: donor.source }
  }
}
