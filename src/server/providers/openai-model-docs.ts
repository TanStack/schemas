import {
  OPENAI_REALTIME_EFFORT_URL,
  openaiRealtimeEfforts,
  openaiRealtimeSelects,
} from './openai-realtime-efforts.ts'
/**
 * OpenAI model facts from OpenAI's own docs. `GET /v1/models` is `id` +
 * `created` only; developers.openai.com serves every model page as
 * markdown (`/api/docs/models/{slug}.md`) with a fixed "Model details"
 * bullet list, a "Supported features" list, and the page's snapshot ids. The index (`/api/docs/models/all.md`) is the
 * slug list: `/api/docs/models.md` lists only current models since
 * 2026-11-03 (#570), and older listed ids lost their pages (and prices). Only pages the listed ids resolve to are fetched (~65 of the
 * ~130 listed ids share a page), bounded-concurrency, memoised six hours.
 */
import { compileTokenCard, compileUnitCard } from '@modelschemas/rate-card'
import type {
  Expr,
  RateCard,
  Table,
  TokenRateTier,
  TokenServiceTier,
  UnitCardSpec,
} from '@modelschemas/rate-card'
import { z } from 'zod'

import { serverToolsSilent, tagDocsFacts } from './fact-sources.ts'
import {
  OPENAI_REALTIME_MCP_URL,
  openaiRealtimeMcp,
  withRealtimeMcp,
} from './openai-realtime-mcp.ts'
import {
  NO_FACTS,
  assertParsed,
  docsRun,
  mapConcurrent,
  markdownSection,
  markdownTableRows,
  noteDocsFailure,
  parseDay,
  tokenCount,
  tryDocs,
  unavailable,
  undatedId,
} from './model-facts.ts'
import type { DocsRun, ModelFacts } from './model-facts.ts'
import { MODEL_FACTS, MODEL_INFO } from './model-info-shape.ts'
import {
  GPT51_NONE_GUIDE,
  GPT5_FAMILY_GUIDE,
  GPT5_SAMPLING_GUIDE,
  OPENAI_GPT51_GUIDE_URL,
  OPENAI_GPT52_GUIDE_URL,
  OPENAI_GPT5_GUIDE_URL,
  loadGuide,
  parseGpt51NoneGuide,
  parseGpt52SamplingGuide,
  parseGpt5FamilyGuide,
} from './openai-gpt5-guides.ts'
import { fetchText, sha256Text } from './types.ts'
import type {
  FactSource,
  ModelFactSources,
  ModelInfo,
  ModelReasoning,
} from './types.ts'
import { UNIT_CARD_SPEC } from './unit-card-shape.ts'
import type { Fetcher } from './us-egress.ts'

export const OPENAI_MODELS_INDEX_URL =
  'https://developers.openai.com/api/docs/models/all.md'
export const OPENAI_PRICING_URL =
  'https://developers.openai.com/api/docs/pricing.md'
/** Chat Completions search models have no model page. This guide names them. */
export const OPENAI_WEB_SEARCH_GUIDE_URL =
  'https://developers.openai.com/api/docs/guides/tools-web-search.md'
export const OPENAI_MODEL_PAGE = (slug: string) =>
  `https://developers.openai.com/api/docs/models/${slug}.md`

/**
 * Page slugs linked from the models index. OpenAI's markdown links a model
 * page in three forms: `/api/docs/models/<slug>.md`, the extensionless
 * `/api/docs/models/<slug>`, and the absolute
 * `https://developers.openai.com/api/docs/models/<slug>`. Reading only the
 * `.md` form dropped every index entry written another way, so those ids
 * fetched no page and their stored prices logged `pricing_lost` with
 * `parser_miss` (openai, 2026-12-19).
 */
export function parseModelIndex(markdown: string): Set<string> {
  return new Set(
    [
      ...markdown.matchAll(
        /\]\((?:https:\/\/developers\.openai\.com)?\/api\/docs\/models\/([\w.-]+?)(?:\.md)?(?:#[^)\s]*)?\)/g,
      ),
    ].flatMap((m) => (m[1] ? [m[1]] : [])),
  )
}

export interface OpenAiModelPage {
  /** Every id the page speaks for: `Model ID`, default snapshot, snapshots. */
  ids: Array<string>
  /**
   * Ids the page's price belongs to: the model id and its default snapshot.
   * An older dated snapshot keeps the page's other facts but not this price.
   */
  pricedIds: Array<string>
  /** Its `knowledgeCutoff`, like the price, belongs to `pricedIds` only. */
  facts: ModelFacts & Pick<ModelInfo, 'knowledgeCutoff'>
  /** Token rates and tiers, or null when the page prices otherwise. */
  pricing: DocsPricing | null
  /**
   * Why the page's Pricing tables were refused: the section, row or
   * bullet the parser could not read. Absent when the page parsed or
   * states no price at all.
   */
  pricingRefused?: string
  /**
   * The Endpoints table marks Responses, every Realtime route and Live Not
   * supported, so the page's empty tool list is the whole statement (#707).
   */
  toolsSilent?: true
}

/** Endpoint name → Supported, from the page's Endpoints table. */
function parseEndpoints(markdown: string): Map<string, boolean> {
  const out = new Map<string, boolean>()
  for (const row of markdownTableRows(markdownSection(markdown, 'Endpoints'))) {
    const [name, , support] = row.map((cell) => cell.trim())
    if (!name || !support || name === 'Endpoint') continue
    if (support === 'Supported') out.set(name, true)
    else if (support === 'Not supported') out.set(name, false)
  }
  return out
}

/**
 * Pricing subsection → the lever each `Metric` row prices. Every other
 * subsection (image/video generation, audio duration, a per-call tool fee)
 * refuses the whole model: a card quoting only its token rows would
 * understate the bill. Unknown means null, never a partial card.
 */
const PRICING_LEVERS: Record<string, Record<string, string>> = {
  'Text tokens': {
    Input: 'input_tokens',
    'Cached input': 'cache_read_tokens',
    'Cache writes': 'cache_write_tokens',
    Output: 'output_tokens',
  },
  'Audio tokens': {
    Input: 'audio_tokens',
    'Cached input': 'audio_cache_tokens',
    Output: 'audio_output_tokens',
  },
  'Image tokens': {
    Input: 'image_tokens',
    'Cached input': 'image_cache_tokens',
    Output: 'image_output_tokens',
  },
  Embeddings: { Cost: 'input_tokens' },
}

/**
 * Sections priced per unit rather than per token. `Pricing` is the legacy
 * tts/whisper table, whose `Cost` row carries the unit.
 */
const UNIT_SECTIONS = new Set([
  'Realtime audio duration',
  'Transcription audio duration',
  'Live session duration',
  'Video generation',
  'Pricing',
])

/**
 * Sections that restate a token price per unit rather than adding a cost.
 * OpenAI's image models bill by tokens ("Prices per 1M tokens" on the
 * pricing page); the per-image table is the equivalent cost of one image at
 * a quality and size, already covered by the Image tokens rows.
 */
const DERIVED_SECTIONS = new Set(['Image generation'])

const DAY_MS = 86_400_000

/** `$1.25` → 1.25; null for anything that is not a plain dollar amount. */
function usd(cell: string | undefined): number | null {
  const amount = cell?.match(/^\$([\d,]+(?:\.\d+)?)$/)?.[1]
  return amount === undefined ? null : Number(amount.replace(/,/g, ''))
}

/**
 * Prose under the tables that changes the price. A bullet naming a
 * non-default service tier, an opt-in endpoint or nothing billable is
 * prose; anything else that quotes a multiplier or an amount refuses the
 * model, so a new kind of surcharge cannot slip past as prose.
 */
const PROSE_BULLETS =
  /\bbatch\b|\bflex\b|fast mode|priority|regional processing|data residency|calculator|does not offer|not billed|rather than text tokens|token rates match|ultrafast/i

/** Levers a "…x input and cache rates" multiplier re-quotes. */
const INPUT_LEVERS = [
  'input_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'image_tokens',
  'image_cache_tokens',
  'audio_tokens',
  'audio_cache_tokens',
]
const OUTPUT_LEVERS = [
  'output_tokens',
  'image_output_tokens',
  'audio_output_tokens',
]

export interface DocsPricing {
  rates: Record<string, number>
  tiers: Array<TokenRateTier>
  /** Promo end the page names, as an ISO instant. */
  expiresAt?: string
  /** Set instead of `rates` when the model is billed per unit. */
  unit?: UnitCardSpec
  /**
   * Active and standby session seconds, each USD per second. Set instead
   * of `unit` when a live page states both rates. Neither rate alone is
   * this card.
   */
  session?: { activeSeconds: number; standbySeconds: number }
  /** A Cached input cell was "-" or blank. Not a rate. */
  cacheReadNotOffered?: true
  /**
   * Short-context 12-hour cache write, USD per token. The table's
   * `cache_write_tokens` stays the 30-minute rate. Absent when the page
   * does not state a 12-hour price.
   */
  cacheWrite12h?: number
  /**
   * Flex and Fast (the card's `priority`) sheets from the pricing page.
   * Standard stays the model page's own table.
   */
  serviceTiers?: { priority?: TokenServiceTier; flex?: TokenServiceTier }
}

/** Unit a price is quoted in → the lever it bills, and units per quote. */
const UNITS: Record<string, { param: string; per: number }> = {
  minute: { param: 'audio_seconds', per: 60 },
  second: { param: 'seconds', per: 1 },
  '1M characters': { param: 'characters', per: 1e6 },
}

/**
 * Metric names on a live-session table that are each their own usage
 * quantity. Any other unsized name in a multi-row table refuses the model.
 */
const LIVE_SESSION_METRICS = ['Active', 'Standby'] as const

type ParsedUnit =
  | { spec: UnitCardSpec }
  | { session: { activeSeconds: number; standbySeconds: number } }

/**
 * A per-unit section: one rate, one per output size, or active and standby
 * session time. The metric cell of a video row names the sizes the rate
 * covers ("Portrait: 720x1280 Landscape: 1280x720"), which are `size`
 * values on the request. Several unsized rows are a live session only when
 * they are exactly Active and Standby; one of those names without the
 * other refuses, and so does any other pair.
 */
function parseUnitSection(block: string): ParsedUnit | null {
  const rates: Record<string, number> = {}
  const flats: Array<{ metric: string; perSecond: number }> = []
  let unit: { param: string; per: number } | undefined
  for (const [metric = '', price, cell] of markdownTableRows(block)) {
    if (metric === 'Metric') continue
    const rate = usd(price)
    const found = cell === undefined ? undefined : UNITS[cell]
    // "Use case | Speech generation | 1M tokens" labels the table, and a
    // row this parser cannot price at all refuses the model.
    if (rate === null) {
      if (metric === 'Use case' || metric === 'Quality') continue
      return null
    }
    if (!found) return null
    if (unit && unit.param !== found.param) return null
    unit = found
    const sizes = [...metric.matchAll(/(\d{3,4}x\d{3,4})/g)].map(
      ([size]) => size,
    )
    if (sizes.length === 0) {
      flats.push({ metric, perSecond: rate / found.per })
      continue
    }
    for (const size of sizes) rates[size] = rate / found.per
  }
  if (!unit) return null
  const sized = Object.keys(rates).length > 0
  if (sized && flats.length > 0) return null
  // Duration and characters are measured after the call; a video's length
  // and size are fields of the request that asked for it.
  const bound = unit.param === 'seconds' ? 'request' : 'usage'
  if (sized) {
    return {
      spec: {
        quantity: { param: unit.param, bound },
        keys: [{ param: 'size', values: Object.keys(rates) }],
        rates,
      },
    }
  }
  const only = flats[0]
  if (flats.length === 1 && only) {
    // Active or Standby alone is half a live card, not the old single rate.
    if (
      only.metric === 'Active' ||
      only.metric === 'Standby' ||
      !(only.perSecond > 0)
    ) {
      return null
    }
    return {
      spec: {
        quantity: { param: unit.param, bound },
        rates: only.perSecond,
      },
    }
  }
  if (
    flats.length !== 2 ||
    (unit.param !== 'audio_seconds' && unit.param !== 'seconds')
  ) {
    return null
  }
  const byMetric = new Map(flats.map((row) => [row.metric, row.perSecond]))
  const active = byMetric.get('Active')
  const standby = byMetric.get('Standby')
  if (
    byMetric.size !== LIVE_SESSION_METRICS.length ||
    active === undefined ||
    standby === undefined ||
    !(active > 0) ||
    !(standby > 0)
  ) {
    return null
  }
  return { session: { activeSeconds: active, standbySeconds: standby } }
}

/**
 * Active and standby session seconds, summed. Each lever is the duration
 * the caller measured; neither defaults, so an omitted one is not billed
 * as zero. Rates are USD per second.
 */
export function compileLiveSessionCard(
  rates: { activeSeconds: number; standbySeconds: number },
  source: RateCard['source'],
): RateCard | null {
  const { activeSeconds, standbySeconds } = rates
  if (!(activeSeconds > 0) || !(standbySeconds > 0)) return null
  const lever = (param: 'active_seconds' | 'standby_seconds') =>
    ({
      param,
      bound: 'usage' as const,
      kind: 'number' as const,
    }) satisfies RateCard['inputs'][string]
  return {
    inputs: {
      active_seconds: lever('active_seconds'),
      standby_seconds: lever('standby_seconds'),
    },
    tables: {},
    price: {
      '+': [
        { '*': [{ var: 'active_seconds' }, activeSeconds] },
        { '*': [{ var: 'standby_seconds' }, standbySeconds] },
      ],
    },
    examples: [],
    source,
  }
}

/**
 * Search rows on the pricing page's Specialized models Standard table
 * (issue #111). `gpt-5-search-api` has no model page. Embeddings,
 * moderation, and other categories are not read here. The Fast table
 * further down is a different tier, so it is not part of this card.
 * A dash or blank cached-input cell is a stated absence, not $0.
 */
export function parseOpenAiSearchPricing(
  markdown: string,
): Map<string, Record<string, number>> & { cacheReadNotOffered: Set<string> } {
  const start = markdown.indexOf('Specialized models')
  const out = new Map<string, Record<string, number>>() as Map<
    string,
    Record<string, number>
  > & { cacheReadNotOffered: Set<string> }
  out.cacheReadNotOffered = new Set()
  if (start < 0) return out
  const rest = markdown.slice(start)
  const fastAt = rest.search(/\nFast\b/)
  const standard = fastAt < 0 ? rest : rest.slice(0, fastAt)
  for (const [
    category = '',
    model = '',
    input,
    cached,
    output,
  ] of markdownTableRows(standard)) {
    if (category !== 'Search' || model === '' || out.has(model)) continue
    const inputUsd = usd(input)
    const outputUsd = usd(output)
    if (inputUsd === null || outputUsd === null) continue
    const rates: Record<string, number> = {
      input_tokens: inputUsd / 1e6,
      output_tokens: outputUsd / 1e6,
    }
    if (cached !== undefined && cached !== '-' && cached.trim() !== '') {
      const cachedUsd = usd(cached)
      if (cachedUsd === null) continue
      rates.cache_read_tokens = cachedUsd / 1e6
    } else if (cached === '-' || cached?.trim() === '') {
      out.cacheReadNotOffered.add(model)
    }
    out.set(model, rates)
  }
  return out
}

/**
 * Context windows from the web search guide's Chat Completions limitations
 * table. The Responses section's 128k limit is the `web_search` tool, not
 * these models. Exact ids only: a dated snapshot the table does not name
 * is not this window. Throws when the heading is gone, a window cell is
 * unreadable, or `gpt-5-search-api` is missing, so a reshape keeps the
 * stored window (#839).
 */
export function parseOpenAiSearchContext(
  markdown: string,
): Map<string, number> {
  const heading = '\n#### Chat Completions API'
  const start = markdown.indexOf(heading)
  if (start < 0) {
    throw new Error('openai web search guide: no Chat Completions API heading')
  }
  const rest = markdown.slice(start + heading.length)
  const next = rest.search(/\n#### /)
  const section = next < 0 ? rest : rest.slice(0, next)
  const out = new Map<string, number>()
  for (const [model = '', window = ''] of markdownTableRows(section)) {
    const id = model.replace(/`/g, '').trim()
    if (id === '' || id.toLowerCase() === 'model') continue
    const cell = window.trim()
    const tokens = /^[\d,]+(?:\.\d+)?\s*[kKmM]?$/.test(cell)
      ? tokenCount(cell)
      : null
    if (tokens === null || tokens <= 0) {
      throw new Error(
        `openai web search guide: unreadable context window "${cell}" for ${id}`,
      )
    }
    out.set(id, tokens)
  }
  if (!out.has('gpt-5-search-api')) {
    throw new Error(
      'openai web search guide: Chat Completions table does not name gpt-5-search-api',
    )
  }
  return out
}

const PRICING_TIER_NAMES = [
  'Standard',
  'Batch',
  'Flex',
  'Fast',
  'Ultrafast',
] as const

/** Short-context column → lever. 12-hour writes stay on the model page. */
const SHORT_TIER_LEVERS: Record<string, string> = {
  input: 'input_tokens',
  'short context input': 'input_tokens',
  output: 'output_tokens',
  'short context output': 'output_tokens',
  'cached input': 'cache_read_tokens',
  'short context cached input': 'cache_read_tokens',
  'short context 30m write': 'cache_write_tokens',
}

const LONG_TIER_LEVERS: Record<string, string> = {
  'long context input': 'input_tokens',
  'long context output': 'output_tokens',
  'long context cached input': 'cache_read_tokens',
  'long context 30m write': 'cache_write_tokens',
}

export interface OpenAiServiceTierDoc {
  priority: Record<string, TokenServiceTier>
  flex: Record<string, TokenServiceTier>
}

/**
 * Flex and Fast sheets from the pricing page's flagship tables. Fast is
 * the card's `priority`: OpenAI renamed Priority processing to Fast mode
 * and still bills `service_tier: "priority"` at these rates. Batch and
 * Ultrafast are not service-tier values. A heading with no priced row
 * throws, and so does a cell that is neither a dollar amount nor a dash.
 * A dash is a price the tier does not offer. A long-context dash on a
 * lever the short row also leaves blank stays unpriced. A long-context
 * dash on a lever the short row prices, while another long-context cell
 * is priced, drops that model from the tier. The other rows still load.
 */
export function parseOpenAiServiceTiers(
  markdown: string,
): OpenAiServiceTierDoc {
  const end = markdown.search(/\nMultimodal models\b/)
  const flagship = end < 0 ? markdown : markdown.slice(0, end)
  const threshold = longContextThreshold(flagship)
  const flex = tierRows(flagship, 'Flex', threshold)
  const priority = tierRows(flagship, 'Fast', threshold)
  if (Object.keys(flex).length === 0 || Object.keys(priority).length === 0) {
    throw new Error('openai pricing page: flex or fast table parsed nothing')
  }
  return { flex, priority }
}

function longContextThreshold(flagship: string): number {
  const stated = flagship.match(
    /short context:\s*≤\s*([\d,.]+\s*[km]?)\s*input tokens\.\s*long context:\s*>\s*([\d,.]+\s*[km]?)/i,
  )
  const short = tokenCount(stated?.[1])
  const long = tokenCount(stated?.[2])
  if (short === null || short !== long || short <= 0) {
    throw new Error('openai pricing page: no long-context threshold')
  }
  return short
}

function tierRows(
  flagship: string,
  name: (typeof PRICING_TIER_NAMES)[number],
  threshold: number,
): Record<string, TokenServiceTier> {
  const names = PRICING_TIER_NAMES.join('|')
  const block = new RegExp(
    `(?:^|\\n)${name}\\n([\\s\\S]*?)(?=\\n(?:${names})\\n|$)`,
  ).exec(flagship)?.[1]
  if (block === undefined) {
    throw new Error(`openai pricing page: no ${name} tier`)
  }
  const out: Record<string, TokenServiceTier> = {}
  let header: Array<string> | null = null
  for (const row of markdownTableRows(block)) {
    if (row[0] === 'Model') {
      header = row.map((cell) => cell.trim().toLowerCase())
      continue
    }
    if (!header || !row[0]) continue
    const id = row[0].replace(/\s*\([^)]*\)/g, '').trim()
    if (!/^[\w.-]+$/.test(id)) {
      throw new Error(
        `openai pricing page: unreadable ${name} model "${row[0]}"`,
      )
    }
    if (id in out) {
      throw new Error(`openai pricing page: duplicate ${name} row "${id}"`)
    }
    const sheet = tierSheet(header, row, threshold, `${name} ${id}`)
    if (sheet) out[id] = sheet
  }
  return out
}

function tierSheet(
  header: Array<string>,
  row: Array<string>,
  threshold: number,
  label: string,
): TokenServiceTier | null {
  const rates: Record<string, number> = {}
  const long: Record<string, number> = {}
  const cells: Array<{
    lever: string | undefined
    longLever: string | undefined
    dash: boolean
    perToken: number
  }> = []
  for (let index = 1; index < header.length; index += 1) {
    const column = header[index] ?? ''
    if (column.includes('12h') || column === '') continue
    const lever = SHORT_TIER_LEVERS[column]
    const longLever = LONG_TIER_LEVERS[column]
    if (!lever && !longLever) {
      throw new Error(`openai pricing page: unknown column "${column}"`)
    }
    const cell = row[index]?.trim() ?? ''
    const dash = cell === '-' || cell === '—' || cell === '–' || cell === ''
    if (dash) {
      cells.push({ lever, longLever, dash: true, perToken: 0 })
      continue
    }
    const amount = usd(cell)
    if (amount === null) {
      throw new Error(`openai pricing page: unreadable ${label} cell "${cell}"`)
    }
    cells.push({
      lever,
      longLever,
      dash: false,
      perToken: amount / 1e6,
    })
  }
  const offered = new Set<string>()
  for (const cell of cells) {
    if (cell.dash || !cell.lever) continue
    rates[cell.lever] = cell.perToken
    offered.add(cell.lever)
  }
  let longPriced = false
  let partial = false
  for (const cell of cells) {
    if (!cell.longLever) continue
    if (cell.dash) {
      // The long band copies the short rate. A dash there would bill a
      // lever the long row refused.
      if (offered.has(cell.longLever)) partial = true
      continue
    }
    long[cell.longLever] = cell.perToken
    longPriced = true
  }
  if (rates.input_tokens === undefined && rates.output_tokens === undefined) {
    throw new Error(
      `openai pricing page: ${label} prices neither input nor output`,
    )
  }
  if (partial && longPriced) return null
  return {
    rates,
    ...(longPriced
      ? {
          tiers: [{ minPromptTokens: threshold, rates: { ...rates, ...long } }],
        }
      : {}),
  }
}

/**
 * Per-token rates, long-prompt tiers and promo end from a model page's
 * `## Pricing` section.
 */
export function parseModelPricing(
  markdown: string,
  onRefuse?: (reason: string) => void,
): DocsPricing | null {
  const pricing = markdownSection(markdown, 'Pricing')
  // Every refusal says where it stopped, so a page that changed shape is
  // reported with its section, row or bullet rather than as a bare miss.
  const refuse = (reason: string): null => {
    onRefuse?.(reason)
    return null
  }
  const rates: Record<string, number> = {}
  let cacheReadNotOffered = false
  const blocks = pricing.split('\n### ').slice(1)
  // o3.md repeats `### Text tokens`: the first table is standard, the second
  // is the half-price batch/flex table with no heading of its own. A later
  // copy of a heading already priced is not the base rate, so it is dropped
  // rather than overwriting it. Prompt-length tiers stay a separate shape.
  const pricedHeadings = new Set<string>()
  for (const block of blocks) {
    const heading = block.split('\n')[0]?.trim() ?? ''
    if (DERIVED_SECTIONS.has(heading)) continue
    if (pricedHeadings.has(heading)) continue
    pricedHeadings.add(heading)
    if (UNIT_SECTIONS.has(heading)) {
      // A model is billed one way: a page mixing token tables with a
      // per-unit one is a shape this parser does not know.
      if (blocks.length !== 1) {
        return refuse(
          `per-unit section "${heading}" beside ${String(blocks.length - 1)} other pricing table(s)`,
        )
      }
      const parsed = parseUnitSection(block)
      if (!parsed) return refuse(`unreadable per-unit section "${heading}"`)
      return 'session' in parsed
        ? { rates: {}, tiers: [], session: parsed.session }
        : { rates: {}, tiers: [], unit: parsed.spec }
    }
    const levers = PRICING_LEVERS[heading]
    if (!levers) return refuse(`unknown section "${heading}"`)
    for (const [metric = '', price, unit] of markdownTableRows(block)) {
      if (metric === 'Metric') continue
      const lever = levers[metric]
      const cell = price?.trim() ?? ''
      if (
        lever === 'cache_read_tokens' &&
        (cell === '-' || cell === '—' || cell === '–' || cell === '')
      ) {
        cacheReadNotOffered = true
        continue
      }
      const rate = usd(price)
      if (!lever || rate === null || unit !== '1M tokens') {
        return refuse(
          `section "${heading}": unreadable row "${[metric, price ?? '', unit ?? ''].join(' | ')}"`,
        )
      }
      rates[lever] = rate / 1e6
      if (lever === 'cache_read_tokens') cacheReadNotOffered = false
    }
  }
  if (Object.keys(rates).length === 0) {
    if (blocks.length > 0) return refuse('no token rate in any section')
    // No `### ` table and no price in the section is a page that states no
    // price. A table row or dollar amount with no `### ` heading over it is
    // a section that changed shape (a heading level, a table moved up): every
    // page would come back unpriced at once, each a bare parser_miss.
    const priced = markdownTableRows(pricing).length > 0 || /\$\d/.test(pricing)
    return priced
      ? refuse('Pricing section states a price under no "### " table heading')
      : null
  }

  const bullets = [...pricing.matchAll(/^- (.+)$/gm)].map(
    ([, bullet = '']) => bullet,
  )
  const out: DocsPricing = {
    rates,
    tiers: [],
    ...(cacheReadNotOffered ? { cacheReadNotOffered: true as const } : {}),
  }
  // The table's cache write is 30 minutes. A stated 12-hour price is the
  // opt-in rate, recorded once and applied to tiers after this loop so
  // bullet order cannot quote it twice.
  let cacheWrite12h: number | undefined
  // A long-context tier the page states as amounts (GPT-6 Cyber), by
  // threshold. Its cache write is a second bullet, so the tier is checked
  // and added after the loop.
  const statedTiers = new Map<number, Record<string, number>>()
  const statedTier12h = new Map<number, number>()
  const statedTier = (threshold: number) => {
    const tier = statedTiers.get(threshold) ?? {}
    statedTiers.set(threshold, tier)
    return tier
  }

  // Rate-adding bullets first: a tier re-quotes whatever levers exist.
  for (const bullet of bullets) {
    // "Cache writes are billed at 1.25x the uncached input token rate."
    const cacheWrite = bullet.match(
      /cache writes are billed at ([\d.]+)x the uncached input token rate/i,
    )
    const input = rates.input_tokens
    if (
      cacheWrite?.[1] &&
      input !== undefined &&
      !('cache_write_tokens' in rates)
    ) {
      rates.cache_write_tokens = input * Number(cacheWrite[1])
    }
    // "…promotional pricing is available at least through November 21, 2026."
    const promo = bullet.match(
      /promotional pricing[^.]*through ([a-z]+ \d{1,2}, \d{4})/i,
    )
    if (promo?.[1]) {
      const day = parseDay(promo[1])
      if (day === null) return refuse(`unreadable promo end "${bullet}"`)
      out.expiresAt = new Date(day + DAY_MS).toISOString()
    }
  }

  for (const bullet of bullets) {
    if (/cache writes are billed at|promotional pricing/i.test(bullet)) continue
    // "Cached input tokens are priced at 10% of the uncached input token
    // rate." GPT-6 Luna and Sol restate the Cached input row. A percentage
    // that does not match that row is a different price, so the page refuses.
    const cacheRead = bullet.match(
      /cached input tokens are priced at ([\d.]+)% of the uncached input token rate/i,
    )
    if (cacheRead?.[1]) {
      const input = rates.input_tokens
      const factor = Number(cacheRead[1]) / 100
      if (input === undefined || !Number.isFinite(factor)) {
        return refuse(`cached-input bullet with no input rate "${bullet}"`)
      }
      const expected = input * factor
      const cached = rates.cache_read_tokens
      if (cached === undefined) {
        rates.cache_read_tokens = expected
      } else if (Math.abs(cached - expected) > Math.abs(expected) * 1e-9) {
        return refuse(
          `cached-input bullet disagrees with the table "${bullet}"`,
        )
      }
      continue
    }
    // GPT-6 Cyber: "For requests with more than 272K input tokens,
    // Standard prices per 1M tokens are $40 for input, $4 for cached
    // input, and $150 for output."
    const longAmounts = bullet.match(
      /^for requests with more than ([\d,.]+\s*[km]?) input tokens, standard prices per 1m tokens are (\$[\d,.]+) for input, (\$[\d,.]+) for cached input, and (\$[\d,.]+) for output\.$/i,
    )
    if (longAmounts) {
      const threshold = tokenCount(longAmounts[1])
      const [input, cached, output] = longAmounts.slice(2).map(usd)
      if (threshold === null || !input || !cached || !output) {
        return refuse(`unreadable long-context bullet "${bullet}"`)
      }
      const tier = statedTier(threshold)
      if ('input_tokens' in tier) {
        return refuse(`second long-context amounts bullet "${bullet}"`)
      }
      tier.input_tokens = input / 1e6
      tier.cache_read_tokens = cached / 1e6
      tier.output_tokens = output / 1e6
      continue
    }
    // "Short-context cache writes cost $25 per 1M tokens for 30 minutes or
    // $50 per 1M tokens for 12 hours." With a threshold in front, the same
    // sentence is the tier's cache write. The short-context 30-minute
    // amount must be the table cell.
    const writes = bullet.match(
      /^(?:short-context cache writes|for requests with more than ([\d,.]+\s*[km]?) input tokens, cache writes) cost (\$[\d,.]+) per 1m tokens for 30 minutes or (\$[\d,.]+) per 1m tokens for 12 hours\.$/i,
    )
    if (writes) {
      const thirty = usd(writes[2])
      const twelve = usd(writes[3])
      if (!thirty || !twelve) {
        return refuse(`unreadable cache-write bullet "${bullet}"`)
      }
      if (writes[1] === undefined) {
        const written = rates.cache_write_tokens
        if (
          written === undefined ||
          !near(written, thirty / 1e6) ||
          cacheWrite12h !== undefined
        ) {
          return refuse(
            `cache-write bullet disagrees with the table "${bullet}"`,
          )
        }
        cacheWrite12h = twelve / 1e6
        continue
      }
      const threshold = tokenCount(writes[1])
      if (threshold === null) {
        return refuse(`unreadable cache-write threshold "${bullet}"`)
      }
      const tier = statedTier(threshold)
      if ('cache_write_tokens' in tier) {
        return refuse(`second long-context cache-write bullet "${bullet}"`)
      }
      tier.cache_write_tokens = thirty / 1e6
      statedTier12h.set(threshold, twelve / 1e6)
      continue
    }
    // "Prompts with >272K input tokens are priced at 2x input and 1.5x
    // output for the full request" — a whole-request re-quote of every
    // rate, which is exactly a tier.
    // GPT-6.2: "For requests with more than 272K input tokens, input and
    // cache rates double and output costs 1.5 times the short-context rate
    // for the full request."
    const long =
      bullet.match(
        /prompts with (?:more than |>)([\d,.]+\s*[km]?) input tokens are priced at ([\d.]+)x input(?: and cache rates)? and ([\d.]+)x output/i,
      ) ??
      bullet
        .replace(/ rates double /i, ' rates 2 times ')
        .match(
          /^for requests with more than ([\d,.]+\s*[km]?) input tokens, input and cache rates ([\d.]+) times and output costs ([\d.]+) times the short-context rate for the full request\.$/i,
        )
    if (long) {
      const threshold = tokenCount(long[1])
      if (threshold === null) {
        return refuse(`unreadable long-prompt threshold "${bullet}"`)
      }
      const tier: Record<string, number> = {}
      for (const [lever, rate] of Object.entries(rates)) {
        const factor = INPUT_LEVERS.includes(lever)
          ? Number(long[2])
          : OUTPUT_LEVERS.includes(lever)
            ? Number(long[3])
            : null
        // A lever the sentence does not cover would be quoted at the base
        // rate inside the tier, which is a guess.
        if (factor === null) {
          return refuse(
            `long-prompt bullet does not cover ${lever} "${bullet}"`,
          )
        }
        tier[lever] = rate * factor
      }
      out.tiers.push({ minPromptTokens: threshold, rates: tier })
      continue
    }
    // "Cache-write prices shown use 30-minute retention. Standard cache
    // writes cost $1.25 … for 30-minute retention and $2.50 for 12-hour
    // retention." The 30-minute amount must be the table cell. The
    // 12-hour amount is the opt-in rate (`ttl: "12h"`).
    const cacheRetention = bullet.match(
      /cache-write prices shown use 30-minute retention\. standard cache writes cost \$([\d.]+) per million tokens for 30-minute retention and \$([\d.]+) for 12-hour retention/i,
    )
    if (cacheRetention?.[1] && cacheRetention[2]) {
      const twelve = statedTwelveHourWrite(rates, cacheRetention[2])
      const written = rates.cache_write_tokens
      const thirty = Number(cacheRetention[1]) / 1e6
      if (
        twelve === null ||
        written === undefined ||
        !Number.isFinite(thirty) ||
        Math.abs(written - thirty) > Math.abs(thirty) * 1e-9
      ) {
        return refuse(
          `cache-retention bullet disagrees with the table "${bullet}"`,
        )
      }
      if (cacheWrite12h !== undefined) {
        return refuse(`second 12-hour cache-write bullet "${bullet}"`)
      }
      cacheWrite12h = twelve
      continue
    }
    // GPT-6.2: "The cache write price is for 30 minutes of retention. A
    // 12-hour cache write costs $20 per million tokens …". The table cell
    // is the 30-minute rate; the sentence's amount is the 12-hour rate.
    const stated12h = bullet.match(
      /^the cache write price is for 30 minutes of retention\. a 12-hour cache write costs \$([\d.]+) per million tokens for short-context requests at standard pricing\.$/i,
    )
    if (stated12h?.[1]) {
      const twelve = statedTwelveHourWrite(rates, stated12h[1])
      if (twelve === null || cacheWrite12h !== undefined) {
        return refuse(`unreadable 12-hour cache-write bullet "${bullet}"`)
      }
      cacheWrite12h = twelve
      continue
    }
    if (PROSE_BULLETS.test(bullet)) continue
    // An unrecognised bullet that quotes money, a multiplier (`2x`, "1.5
    // times", "double") or a percentage may be a surcharge or a tier this
    // card would drop.
    if (/\$|\b\d+(\.\d+)?x\b|%|\b(?:times|double|twice|half)\b/i.test(bullet)) {
      return refuse(`unread pricing bullet "${bullet}"`)
    }
  }
  for (const [threshold, tier] of statedTiers) {
    // A tier that leaves a base rate unstated (the page before it priced
    // long-context cache writes, #750) would bill that lever at a guess.
    const levers = Object.keys(rates)
    if (
      Object.keys(tier).length !== levers.length ||
      levers.some((lever) => !(lever in tier))
    ) {
      return refuse(
        `long-context tier above ${String(threshold)} tokens leaves a base rate unstated`,
      )
    }
    // The card scales the 12-hour write by the tier's 30-minute factor
    // (`twelveHourRates`). The page's own tier amount must be that number.
    const twelve = statedTier12h.get(threshold)
    const write = tier.cache_write_tokens
    const baseWrite = rates.cache_write_tokens
    if (twelve !== undefined) {
      if (
        cacheWrite12h === undefined ||
        write === undefined ||
        baseWrite === undefined ||
        !near(twelve, (cacheWrite12h * write) / baseWrite)
      ) {
        return refuse(
          `long-context 12-hour cache write above ${String(threshold)} tokens does not scale with the 30-minute write`,
        )
      }
    } else if (cacheWrite12h !== undefined) {
      return refuse(
        `long-context tier above ${String(threshold)} tokens states no 12-hour cache write`,
      )
    }
    out.tiers.push({ minPromptTokens: threshold, rates: tier })
  }
  if (cacheWrite12h !== undefined) out.cacheWrite12h = cacheWrite12h
  return out
}

/** Equal prices, allowing for float error in a per-token division. */
function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.abs(b) * 1e-9
}

/**
 * USD per token for a stated 12-hour cache write. Null when the page
 * has no 30-minute cache-write rate to select against, or the amount
 * is not a positive price.
 */
function statedTwelveHourWrite(
  rates: Record<string, number>,
  perMillion: string,
): number | null {
  const written = rates.cache_write_tokens
  const twelve = Number(perMillion) / 1e6
  if (written === undefined || !(written > 0) || !(twelve > 0)) return null
  return twelve
}

const MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

/** "- May 18, 2026 knowledge cutoff" → `2026-05-18`; null when unstated. */
function parseKnowledgeCutoff(details: string): string | null {
  const line = details.match(/^- (.*knowledge cutoff.*)$/im)?.[1]
  if (line === undefined) return null
  const m = line.match(/^([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) knowledge cutoff$/)
  const month = m?.[1] ? MONTH_ABBR.indexOf(m[1]) + 1 : 0
  const day = Number(m?.[2])
  if (!m || month === 0 || day < 1 || day > 31) {
    throw new Error(`openai model page: unreadable knowledge cutoff "${line}"`)
  }
  return `${m[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function listValues(block: string, label: string): Array<string> {
  const match = block.match(new RegExp(`^- ${label}: (.+)$`, 'm'))
  return match?.[1]
    ? match[1].split(',').map((s) => s.trim().toLowerCase())
    : []
}

/** Parse one model page's details, features and snapshot ids. */
export function parseModelPage(markdown: string): OpenAiModelPage | null {
  const modelId = markdown.match(/^Model ID: `([^`]+)`/m)?.[1]
  if (!modelId) return null
  const details = markdownSection(markdown, 'Model details')
  const ids = new Set<string>([modelId])
  const pricedIds = new Set<string>([modelId])
  const snapshot = details.match(/^- Default snapshot: `([^`]+)`/m)?.[1]
  if (snapshot) {
    ids.add(snapshot)
    pricedIds.add(snapshot)
  }
  for (const m of markdownSection(markdown, 'Snapshots').matchAll(
    /^- `([^`]+)`/gm,
  )) {
    if (m[1]) ids.add(m[1])
  }

  const input = listValues(details, 'Input modalities')
  const output = listValues(details, 'Output modalities')
  const contextWindow = tokenCount(
    details.match(/^- ([\d,]+) context window/m)?.[1],
  )
  const maxOutput = tokenCount(
    details.match(/^- ([\d,]+) max output tokens/m)?.[1],
  )
  const knowledgeCutoff = parseKnowledgeCutoff(details)

  const features = new Set(
    [
      ...markdownSection(markdown, 'Supported features').matchAll(/^- (\S+)/gm),
    ].map((m) => m[1] ?? ''),
  )
  // `file_uploads` is the page's per-model statement that the model takes
  // `input_file` / `file` parts (the file-inputs guide: PDFs on every such
  // model, other documents as extracted text). Absent, nothing is said; a
  // page that states no input modalities gets none from this alone.
  if (
    features.has('file_uploads') &&
    input.length > 0 &&
    !input.includes('file')
  ) {
    input.push('file')
  }
  const reasoning = /^- Reasoning token support/m.test(details)
  const capabilities: Array<string> = []
  if (features.has('function_calling')) capabilities.push('tools')
  if (reasoning) capabilities.push('reasoning')
  // Effort levels and sampling-param support appear only in prose on the
  // page; neither is a field, so neither is asserted here.
  if (features.has('structured_outputs')) {
    capabilities.push('structured_outputs', 'response_format')
  }

  const serverTools = [
    ...markdownSection(markdown, 'Supported tools').matchAll(/^- (\S+)/gm),
  ].flatMap((m) => {
    const type = RESPONSES_TOOL_TYPES[m[1] ?? '']
    return type ? [type] : []
  })
  // Silent only when the page states the model has no route that takes
  // hosted tools: Responses, every Realtime route and Live all Not supported.
  // A Responses page with no "Supported tools" section (gpt-4, gpt-image-1
  // and 7 others on 2026-11-21) states nothing.
  const endpoints = parseEndpoints(markdown)
  const toolRoutes = [...endpoints].filter(
    ([name]) =>
      name === 'Responses' || name === 'Live' || name.startsWith('Realtime'),
  )
  const toolsSilent =
    serverTools.length === 0 &&
    endpoints.has('Responses') &&
    endpoints.has('Realtime') &&
    toolRoutes.every(([, supported]) => !supported)

  let pricingRefused: string | undefined
  const pricing = parseModelPricing(markdown, (reason) => {
    pricingRefused = reason
  })
  return {
    ids: [...ids],
    pricedIds: [...pricedIds],
    pricing,
    ...(pricingRefused === undefined ? {} : { pricingRefused }),
    ...(toolsSilent ? { toolsSilent: true as const } : {}),
    facts: {
      contextWindow,
      maxOutput,
      knowledgeCutoff,
      modalities:
        input.length > 0 || output.length > 0 ? { input, output } : null,
      capabilities: capabilities.length > 0 ? capabilities : null,
      reasoning: reasoning ? parseReasoningEffort(markdown) : null,
      serverTools: serverTools.length > 0 ? serverTools : null,
    },
  }
}

/**
 * "Supported tools" names → Responses API `tools[].type`. `function_calling`
 * is a client tool and `skills` rides on `shell`; neither is a type.
 */
const RESPONSES_TOOL_TYPES: Record<string, string> = {
  web_search: 'web_search',
  file_search: 'file_search',
  tool_search: 'tool_search',
  image_generation: 'image_generation',
  code_interpreter: 'code_interpreter',
  hosted_shell: 'shell',
  apply_patch: 'apply_patch',
  computer_use: 'computer',
  mcp: 'mcp',
}

const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * Effort levels from the page's prose: "Reasoning.effort supports: none
 * (default), low, …" or "defaults to (and only supports) `reasoning.effort:
 * high`". Reasoning is optional only when `none` is accepted. The page's
 * own exhaustive list with no off value means thinking cannot be turned
 * off. Without a list, its mode stays unknown; capability is separate.
 */
export function parseReasoningEffort(markdown: string): ModelReasoning | null {
  const prose = markdown.replace(/```[\s\S]*?```/g, '')
  const only = prose.match(
    /only supports\)?\s*`reasoning\.effort:\s*([a-z]+)`/i,
  )?.[1]
  const list =
    prose.match(
      /(?:reasoning\.effort`?\s+supports:?|supports\s+`?reasoning\.effort`?:?)\s*([^.!]+?)(?=\.(?:\s|$)|\n\s*\n|$)/i,
    ) ??
    prose.match(
      /supports\s+((?:`[a-z]+`[^.!]*?)+)\s+reasoning effort settings/i,
    ) ??
    prose.match(/Configurable reasoning effort:[^\n]*?\(([^)]+)\)/i)
  const words = only
    ? [only.toLowerCase()]
    : (list?.[1]?.toLowerCase().match(/[a-z]+/g) ?? [])
  const efforts = EFFORTS.filter((level) => words.includes(level))
  if (!efforts.length) {
    // "The API rejects requests that set reasoning effort to `none`" (GPT-6.2
    // pages, #711): the effort control exists and its off value is refused.
    if (/rejects requests that set reasoning effort to `none`/i.test(prose)) {
      return { mode: 'effort', mandatory: true }
    }
    const explicitControl = prose.split('\n').some((line) => {
      const declaration = line.match(
        /^(.*?)\bsupports configurable reasoning effort\b/i,
      )
      return (
        declaration !== null &&
        !/\b(?:not|never|cannot|no)\b|doesn't/i.test(declaration[1] ?? '')
      )
    })
    return explicitControl ? { mode: 'effort', mandatory: null } : null
  }
  // The page's own list is exhaustive and names no off value, so thinking
  // cannot be turned off. Prose that denies that ("not always on") leaves
  // it unstated. A shared family guide does not come through here.
  const denied =
    /(?:reasoning|thinking)\s+(?:is\s+)?not\s+(?:always on|mandatory|required)/i.test(
      prose,
    ) || /can be (?:disabled|turned off)/i.test(prose)
  return {
    mode: 'effort',
    mandatory: efforts.includes('none') ? false : denied ? null : true,
    ...(efforts.length > 0 ? { efforts } : {}),
  }
}

/**
 * Model pages the models index no longer links, which still publish a price.
 * Dated snapshots resolve to that page; `pricedIds` decides whether the
 * price applies. A family page is never used for an id that is not that
 * page's model id or its dated form (`tts-1-1106` is not `tts-1`).
 */
const UNINDEXED_MODEL_PAGES = new Set(['sora-2', 'sora-2-pro'])

/** Page slug a listed id resolves to, or null when the docs have no page. */
export function pageSlugFor(rawId: string, slugs: Set<string>): string | null {
  if (slugs.has(rawId)) return rawId
  const undated = undatedId(rawId)
  if (slugs.has(undated)) return undated
  if (UNINDEXED_MODEL_PAGES.has(rawId)) return rawId
  if (UNINDEXED_MODEL_PAGES.has(undated)) return undated
  return null
}

/**
 * Ids whose listing should load the GPT-5 guides. Wider than the sentences:
 * a parsed guide applies only to the ids it names.
 */
function gpt5GuideSelects(rawId: string): boolean {
  return /^gpt-5(?:-[a-z][a-z0-9-]*)?$/.test(undatedId(rawId))
}

/**
 * Ids a failed family or sampling guide may hold. The parsed family sentence
 * wins; without it, only the three ids those guides are written for.
 */
const GPT5_GUIDE_FAMILY = ['gpt-5', 'gpt-5-mini', 'gpt-5-nano']

function guideNames(rawId: string, ids: Array<string>): boolean {
  return ids.includes(rawId) || ids.includes(undatedId(rawId))
}

type OpenAiDocsFacts = ModelFacts &
  Pick<
    ModelInfo,
    | 'knowledgeCutoff'
    | 'unsupportedCapabilities'
    | 'absent'
    | 'aliases'
    | 'aliasOf'
    | 'pricingMiss'
  >

type AliasFacts = Pick<ModelInfo, 'aliases' | 'aliasOf'> & {
  factSources: ModelFactSources
}

/**
 * Alias links the model pages state (issue #709). A page's `Model ID` is
 * an alias of its `Default snapshot` when the two differ: the alias row
 * points at the snapshot, and the snapshot lists the alias. The page lists
 * "all available snapshots and aliases", so another snapshot it names has
 * no alias. Read from the parsed page: `ids[0]` is the Model ID and the
 * default snapshot is the other priced id.
 */
export function openaiAliasFacts(
  pages: ReadonlyArray<{
    url: string
    hash: string
    ids: ReadonlyArray<string>
    pricedIds: ReadonlyArray<string>
  }>,
): Map<string, AliasFacts> {
  const out = new Map<string, AliasFacts>()
  const get = (id: string) => {
    const facts = out.get(id) ?? { factSources: {} }
    out.set(id, facts)
    return facts
  }
  for (const page of pages) {
    const modelId = page.ids[0]
    if (modelId === undefined) continue
    const snapshot = page.pricedIds.find((id) => id !== modelId)
    const source = (path: string): FactSource => ({
      derivation: 'docs-derived',
      sourceUrl: page.url,
      sourceHash: page.hash,
      path,
    })
    if (snapshot !== undefined) {
      const alias = get(modelId)
      alias.aliasOf = snapshot
      alias.factSources.aliasOf = source('Default snapshot')
      const target = get(snapshot)
      target.aliases = [...new Set([...(target.aliases ?? []), modelId])].sort()
      target.factSources.aliases = source('Default snapshot')
    }
    for (const id of page.ids) {
      if (id === modelId || id === snapshot) continue
      const other = get(id)
      other.factSources.aliases ??= source('Snapshots')
    }
  }
  return out
}

/** Page facts minus those of its Model ID and default snapshot only. */
function withoutPageModelFacts(facts: OpenAiDocsFacts): OpenAiDocsFacts {
  const sources = { ...facts.factSources }
  delete sources.pricing
  delete sources.knowledgeCutoff
  return {
    ...facts,
    pricing: null,
    pricingMiss:
      'openai model page prices only its model id and default snapshot, not this id',
    knowledgeCutoff: null,
    factSources: sources,
  }
}

/** Facts a model page (via the index that names it) feeds. */
const PAGE_FACTS = [
  'contextWindow',
  'maxOutput',
  'modalities',
  'capabilities',
  'pricing',
  'knowledgeCutoff',
  'reasoning',
  'serverTools',
  'aliases',
  'aliasOf',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isList(value: unknown): value is readonly unknown[] {
  return Array.isArray(value)
}

function isVar(value: unknown, name: string): boolean {
  return isRecord(value) && value.var === name
}

/**
 * One request `ttl` prices every cache write: `30m` (the table, the
 * default) or `12h` (the stated opt-in). A long-context tier scales the
 * 12-hour rate by the same factor it applied to the 30-minute write.
 * Mixed breakpoint lifetimes in one request are not split.
 * Null when the compiled token card is not the shape this attaches to,
 * so the caller keeps no card rather than one that drops the stated rate.
 */
function withTwelveHourCacheWrite(
  card: RateCard,
  perToken: number,
): RateCard | null {
  if (!(perToken > 0) || card.inputs.ttl) return null
  const rates = twelveHourRates(card, perToken)
  const price = rates && retargetCacheWrite(card.price)
  if (!rates || !price) return null
  return {
    ...card,
    inputs: {
      ...card.inputs,
      ttl: {
        param: 'ttl',
        bound: 'request',
        kind: 'enum',
        values: ['30m', '12h'],
        default: '30m',
      },
    },
    tables: { ...card.tables, cache_write_12h: rates },
    price,
  }
}

/**
 * `cache_write_12h` table: service tier, then prompt tier, then the
 * USD-per-token rate. The stated amount is the standard short-context
 * write. Every other row scales by its 30-minute write over that base,
 * which is how a service tier and a long prompt re-quote the same write.
 * A service tier whose sheet does not price cache writes is left out.
 */
function twelveHourRates(card: RateCard, perToken: number): Table | null {
  const rate = card.tables.rate
  if (!rate) return null
  const standard = rate.standard
  if (!isRecord(standard)) return null
  const baseRow = standard.base
  if (!isRecord(baseRow)) return null
  const baseWrite = baseRow.cache_write_tokens
  if (typeof baseWrite !== 'number' || !(baseWrite > 0)) return null
  const table: Table = {}
  for (const [service, sheet] of Object.entries(rate)) {
    if (!isRecord(sheet)) return null
    const rows: Table = {}
    let writes = false
    for (const [key, row] of Object.entries(sheet)) {
      if (!isRecord(row)) return null
      const write = row.cache_write_tokens
      if (write === undefined) continue
      if (typeof write !== 'number' || write < 0) return null
      rows[key] = perToken * (write / baseWrite)
      writes = true
    }
    if (writes) table[service] = rows
  }
  return isRecord(table.standard) ? table : null
}

/**
 * Replace the cache-write lookup with a `ttl == "12h"` branch. The tier
 * key expression is the one `compileTokenCard` already built.
 */
function retargetCacheWrite(price: RateCard['price']): Expr | null {
  // Through `unknown` so the predicate replaces the expression union.
  // Indexing `+` on that union is not a property of every member.
  const root: unknown = price
  if (!isRecord(root) || !isList(root['+'])) return null
  let rewritten = false
  const terms: Expr[] = []
  for (const term of root['+']) {
    const next = rewriteCacheWriteTerm(term)
    if (next) {
      if (rewritten) return null
      rewritten = true
      terms.push(next)
      continue
    }
    if (!isExpr(term)) return null
    terms.push(term)
  }
  return rewritten ? { '+': terms } : null
}

function rewriteCacheWriteTerm(term: unknown): Expr | null {
  if (!isRecord(term) || !isList(term.if) || term.if.length !== 3) {
    return null
  }
  const [cond, product, elseZero] = term.if
  if (elseZero !== 0 || !isRecord(cond) || !isList(cond['>'])) {
    return null
  }
  const [left, zero] = cond['>']
  if (!isVar(left, 'cache_write_tokens') || zero !== 0) return null
  if (!isRecord(product) || !isList(product['*'])) return null
  const [count, lookup] = product['*']
  if (
    !isVar(count, 'cache_write_tokens') ||
    !isExpr(count) ||
    !isRecord(lookup) ||
    !isExpr(cond)
  ) {
    return null
  }
  const spec = lookup.lookup
  if (!isRecord(spec) || spec.table !== 'rate' || !isList(spec.keys)) {
    return null
  }
  const [serviceKey, tierKey, lever] = spec.keys
  if (
    lever !== 'cache_write_tokens' ||
    !isExpr(serviceKey) ||
    !isExpr(tierKey) ||
    !isExpr(lookup)
  ) {
    return null
  }
  const selected: Expr = {
    if: [
      { '==': [{ var: 'ttl' }, '12h'] },
      {
        lookup: {
          table: 'cache_write_12h',
          keys: [serviceKey, tierKey],
        },
      },
      lookup,
    ],
  }
  return { if: [cond, { '*': [count, selected] }, 0] }
}

function isExpr(value: unknown): value is Expr {
  return (
    typeof value === 'number' ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    isRecord(value)
  )
}

/**
 * A model page's parsed pricing as a card. A stated 12-hour cache write
 * becomes a request `ttl` (`30m` default, `12h` opt-in). Null when a
 * stated 12-hour rate cannot be attached, so the poll does not store a
 * card that prices that write at the 30-minute rate.
 */
/** Flex and Fast sheets for one model id, when the pricing page names it. */
function attachServiceTiers(
  pricing: DocsPricing,
  doc: OpenAiServiceTierDoc | null,
  rawId: string | undefined,
): DocsPricing {
  if (!doc || !rawId) return pricing
  const priority = doc.priority[rawId]
  const flex = doc.flex[rawId]
  if (!priority && !flex) return pricing
  return {
    ...pricing,
    serviceTiers: {
      ...(priority ? { priority } : {}),
      ...(flex ? { flex } : {}),
    },
  }
}

export function compileModelPricingCard(
  pricing: DocsPricing,
  source: RateCard['source'],
): RateCard | null {
  if (pricing.session) return compileLiveSessionCard(pricing.session, source)
  if (pricing.unit) return compileUnitCard(pricing.unit, source)
  const card = compileTokenCard(
    pricing.rates,
    pricing.tiers,
    source,
    pricing.serviceTiers ? { serviceTiers: pricing.serviceTiers } : undefined,
  )
  if (!card || pricing.cacheWrite12h === undefined) return card
  return withTwelveHourCacheWrite(card, pricing.cacheWrite12h)
}

const MODEL_INDEX = z.array(z.string())

const RATES = z.record(z.string(), z.number())

const SEARCH_PRICING = z.object({
  rates: z.record(z.string(), RATES),
  cacheReadNotOffered: z.array(z.string()),
  hash: z.string(),
  extractedAt: z.string(),
})

const SEARCH_CONTEXT = z.object({
  windows: z.record(z.string(), z.number()),
  hash: z.string(),
})

const SERVICE_TIER = z.object({
  rates: RATES,
  tiers: z
    .array(z.object({ minPromptTokens: z.number(), rates: RATES }))
    .optional(),
})

const SERVICE_TIER_DOC = z.object({
  priority: z.record(z.string(), SERVICE_TIER),
  flex: z.record(z.string(), SERVICE_TIER),
})

const MODEL_PAGE = z.object({
  ids: z.array(z.string()),
  pricedIds: z.array(z.string()),
  facts: MODEL_FACTS.extend({
    knowledgeCutoff: MODEL_INFO.shape.knowledgeCutoff,
  }),
  pricing: z
    .object({
      rates: RATES,
      tiers: z.array(z.object({ minPromptTokens: z.number(), rates: RATES })),
      expiresAt: z.string().optional(),
      unit: UNIT_CARD_SPEC.optional(),
      session: z
        .object({ activeSeconds: z.number(), standbySeconds: z.number() })
        .optional(),
      cacheReadNotOffered: z.literal(true).optional(),
      cacheWrite12h: z.number().optional(),
    })
    .nullable(),
  pricingRefused: z.string().optional(),
  toolsSilent: z.literal(true).optional(),
  hash: z.string(),
  extractedAt: z.string(),
})

/**
 * Facts for the listed ids. Pages are fetched once per slug and memoised;
 * a page's snapshot list also seeds ids the index alone couldn't resolve.
 * Every docs load goes through `tryDocs`, so a failed one leaves the facts
 * it feeds `unavailable` on the rows it speaks for and the listing still
 * polls: the index or a model page (every page fact; a failed page may be
 * the alias page that seeds an id, so unresolved ids too), the pricing
 * page (an unpriced row's pricing), the realtime guide (reasoning on a
 * realtime id whose effort-mode page lists no efforts).
 * A failed family or sampling guide marks `absent` on the ids it speaks for.
 * A failed GPT-5.1 guide does not: the family list stays, with mandatory null.
 * Every load goes through `fetcher`; the poll passes the US egress, since
 * the docs host answered 403 to loads from hkg1 (#505).
 */
export async function openaiModelFacts(
  rawIds: Array<string>,
  kv?: KVNamespace,
  run: DocsRun = docsRun(),
  fetcher: Fetcher = fetch,
): Promise<(rawId: string) => OpenAiDocsFacts> {
  const indexed = await tryDocs(run, OPENAI_MODELS_INDEX_URL, (cached) =>
    cached(
      kv,
      OPENAI_MODELS_INDEX_URL,
      async () => {
        const parsed = [
          ...parseModelIndex(
            await fetchText(OPENAI_MODELS_INDEX_URL, undefined, fetcher),
          ),
        ]
        if (parsed.length === 0) {
          throw new Error('openai models index: parsed 0 page slugs')
        }
        return parsed
      },
      MODEL_INDEX,
    ),
  )
  const slugs = new Set(indexed)
  const needed = [
    ...new Set(
      rawIds
        .map((id) => pageSlugFor(id, slugs))
        .filter((slug): slug is string => slug !== null),
    ),
  ]
  const searchDoc = await tryDocs(run, OPENAI_PRICING_URL, (cached) =>
    // v2: the cached value gained `cacheReadNotOffered`; a v1 value lacks it.
    cached(
      kv,
      `${OPENAI_PRICING_URL}#search-v2`,
      async () => {
        const markdown = await fetchText(OPENAI_PRICING_URL, undefined, fetcher)
        const parsed = parseOpenAiSearchPricing(markdown)
        assertParsed(parsed, 'openai pricing page search rows')
        return {
          rates: Object.fromEntries(parsed),
          cacheReadNotOffered: [...parsed.cacheReadNotOffered],
          hash: await sha256Text(markdown),
          extractedAt: new Date().toISOString(),
        }
      },
      SEARCH_PRICING,
    ),
  )
  const serviceTiers = await tryDocs(
    run,
    `${OPENAI_PRICING_URL}#service-tiers`,
    (cached) =>
      cached(
        kv,
        `${OPENAI_PRICING_URL}#service-tiers`,
        async () => {
          const markdown = await fetchText(
            OPENAI_PRICING_URL,
            undefined,
            fetcher,
          )
          return parseOpenAiServiceTiers(markdown)
        },
        SERVICE_TIER_DOC,
      ),
  )
  const pageLoads = await mapConcurrent(needed, 8, async (slug) => {
    const page = await tryDocs(run, OPENAI_MODEL_PAGE(slug), (cached) =>
      cached(
        kv,
        OPENAI_MODEL_PAGE(slug),
        async () => {
          const markdown = await fetchText(
            OPENAI_MODEL_PAGE(slug),
            undefined,
            fetcher,
          )
          const parsed = parseModelPage(markdown)
          if (!parsed) {
            throw new Error(`openai model page ${slug}: no Model ID`)
          }
          // The card's provenance hashes the page as served, so an unchanged
          // page keeps the stored card (and its `extractedAt`) on re-parse.
          return {
            ...parsed,
            hash: await sha256Text(markdown),
            extractedAt: new Date().toISOString(),
          }
        },
        MODEL_PAGE,
      ),
    )
    return page ? { slug, page } : null
  })
  const pages = pageLoads.filter((page) => page !== null)
  const failedSlugs = new Set(
    needed.filter((_, index) => pageLoads[index] === null),
  )
  // A page whose Pricing tables were refused is a docs failure with its
  // location, reported once. Its priced ids keep their stored cards as
  // `unavailable` rather than each logging a bare `parser_miss`.
  const refusedPricing = new Set<string>()
  for (const { slug, page } of pages) {
    if (page.pricingRefused === undefined) continue
    noteDocsFailure(
      run,
      OPENAI_MODEL_PAGE(slug),
      `openai model page ${slug}: pricing refused: ${page.pricingRefused}`,
    )
    for (const id of page.pricedIds) refusedPricing.add(id)
  }
  // A model's own page takes precedence over another alias page that names
  // it as a default snapshot. Listing order must not erase native controls.
  const primaryIds = new Set(pages.map((loaded) => loaded.page.ids[0]))
  const byId = new Map<string, OpenAiDocsFacts>()
  for (const loaded of pages) {
    const url = OPENAI_MODEL_PAGE(loaded.slug)
    const withPricing: OpenAiDocsFacts = {
      ...loaded.page.facts,
      pricing: loaded.page.pricing?.session
        ? compileLiveSessionCard(loaded.page.pricing.session, {
            url,
            hash: loaded.page.hash,
            extractedAt: loaded.page.extractedAt,
          })
        : loaded.page.pricing?.unit
          ? compileUnitCard(loaded.page.pricing.unit, {
              url,
              hash: loaded.page.hash,
              extractedAt: loaded.page.extractedAt,
            })
          : loaded.page.pricing
            ? compileModelPricingCard(
                attachServiceTiers(
                  loaded.page.pricing,
                  serviceTiers,
                  loaded.page.ids[0],
                ),
                {
                  url,
                  hash: loaded.page.hash,
                  extractedAt: loaded.page.extractedAt,
                  ...(loaded.page.pricing.expiresAt && {
                    expiresAt: loaded.page.pricing.expiresAt,
                  }),
                },
              )
            : null,
    }
    // A price the page parse read but no card can express (a service-tier
    // sheet, a 12-hour write or a unit rate the compiler refuses) used to
    // null the rows it prices with no reason: a bare `parser_miss` each.
    if (loaded.page.pricing && !withPricing.pricing) {
      noteDocsFailure(
        run,
        url,
        `openai model page ${loaded.slug}: pricing refused: the parsed price compiles to no rate card`,
      )
      for (const id of loaded.page.pricedIds) refusedPricing.add(id)
    }
    const facts: OpenAiDocsFacts = {
      ...withPricing,
      // A refused price is `unavailable` and logs nothing per row; any
      // other page with no card says so on `pricing_lost`.
      ...(withPricing.pricing
        ? {}
        : {
            pricingMiss: `openai model page ${loaded.slug}: the page states no price`,
          }),
      factSources: {
        ...tagDocsFacts(withPricing, url, loaded.page.hash),
        ...(loaded.page.toolsSilent
          ? { serverTools: serverToolsSilent(url) }
          : {}),
        ...(loaded.page.pricing?.cacheReadNotOffered &&
        loaded.page.pricing.rates.cache_read_tokens === undefined
          ? {
              cacheRead: {
                derivation: 'docs-derived' as const,
                sourceUrl: url,
                sourceHash: loaded.page.hash,
                path: 'not-offered',
              },
            }
          : {}),
      },
    }
    const priced = new Set(loaded.page.pricedIds)
    for (const id of loaded.page.ids) {
      if (id !== loaded.page.ids[0] && primaryIds.has(id)) continue
      if (priced.has(id)) {
        byId.set(id, facts)
        continue
      }
      // The family page prices the alias and the default snapshot only.
      // An older snapshot (gpt-4o-2024-05-13) is not that price, nor
      // necessarily that knowledge cutoff.
      byId.set(id, withoutPageModelFacts(facts))
    }
  }
  const realtimeListed = rawIds.some(openaiRealtimeSelects)
  const realtime = realtimeListed
    ? await tryDocs(run, OPENAI_REALTIME_EFFORT_URL, (cached) =>
        openaiRealtimeEfforts(rawIds, kv, cached, fetcher),
      )
    : null
  if (realtime) {
    const own = byId.get(realtime.rawId)
    if (own?.reasoning?.mode === 'effort' && !own.reasoning.efforts?.length) {
      byId.set(realtime.rawId, {
        ...own,
        reasoning: { ...own.reasoning, efforts: realtime.efforts },
        factSources: {
          ...own.factSources,
          reasoning: {
            derivation: 'docs-derived',
            sourceUrl: OPENAI_REALTIME_EFFORT_URL,
            sourceHash: realtime.hash,
            path: 'Set reasoning effort',
          },
        },
      })
    }
  }
  const realtimeMcp = realtimeListed
    ? await tryDocs(run, OPENAI_REALTIME_MCP_URL, (cached) =>
        openaiRealtimeMcp(kv, cached, fetcher),
      )
    : null
  const guides = rawIds.some(gpt5GuideSelects)
    ? await Promise.all([
        tryDocs(run, OPENAI_GPT5_GUIDE_URL, (cached) =>
          loadGuide(
            cached,
            kv,
            OPENAI_GPT5_GUIDE_URL,
            parseGpt5FamilyGuide,
            GPT5_FAMILY_GUIDE,
            fetcher,
          ),
        ),
        tryDocs(run, OPENAI_GPT51_GUIDE_URL, (cached) =>
          loadGuide(
            cached,
            kv,
            OPENAI_GPT51_GUIDE_URL,
            parseGpt51NoneGuide,
            GPT51_NONE_GUIDE,
            fetcher,
          ),
        ),
        tryDocs(run, OPENAI_GPT52_GUIDE_URL, (cached) =>
          loadGuide(
            cached,
            kv,
            OPENAI_GPT52_GUIDE_URL,
            parseGpt52SamplingGuide,
            GPT5_SAMPLING_GUIDE,
            fetcher,
          ),
        ),
      ])
    : null
  if (guides) {
    const [family, none, sampling] = guides
    const guideSource = (url: string, hash: string, path: string) =>
      ({
        derivation: 'docs-derived',
        sourceUrl: url,
        sourceHash: hash,
        path,
      }) satisfies FactSource
    for (const [id, own] of byId) {
      const flags: unknown = own.capabilities
      if (!Array.isArray(flags) || !flags.includes('reasoning')) continue
      const named = (ids: Array<string>) =>
        ids.includes(id) || ids.includes(undatedId(id))
      let facts: OpenAiDocsFacts = own
      if (family && named(family.parsed.rawIds) && !own.reasoning?.efforts) {
        facts = {
          ...facts,
          reasoning: {
            mode: 'effort',
            mandatory: null,
            efforts: family.parsed.efforts,
          },
          factSources: {
            ...facts.factSources,
            reasoning: guideSource(
              OPENAI_GPT5_GUIDE_URL,
              family.hash,
              'Model, API, and feature updates',
            ),
          },
        }
      }
      const reasoning = facts.reasoning
      if (
        family &&
        none &&
        named(family.parsed.rawIds) &&
        !family.parsed.efforts.includes('none') &&
        reasoning?.mandatory === null &&
        reasoning.efforts?.join() === family.parsed.efforts.join() &&
        reasoning.efforts[0] === none.parsed
      ) {
        facts = {
          ...facts,
          reasoning: { ...reasoning, mandatory: true },
          factSources: {
            ...facts.factSources,
            reasoning: guideSource(
              OPENAI_GPT51_GUIDE_URL,
              none.hash,
              'Using the "none" reasoning mode for improved efficiency',
            ),
          },
        }
      }
      if (sampling && named(sampling.parsed.rawIds)) {
        const source = guideSource(
          OPENAI_GPT52_GUIDE_URL,
          sampling.hash,
          'GPT-5.2 parameter compatibility',
        )
        facts = {
          ...facts,
          unsupportedCapabilities: sampling.parsed.flags,
          factSources: {
            ...facts.factSources,
            capabilities: {
              ...facts.factSources?.capabilities,
              ...Object.fromEntries(
                sampling.parsed.flags.map((flag) => [flag, source]),
              ),
            },
          },
        }
      }
      byId.set(id, facts)
    }
  }
  if (pages.length > 0) assertParsed(byId, 'openai model pages')
  const aliasLinks = openaiAliasFacts(
    pages.map(({ slug, page }) => ({
      url: OPENAI_MODEL_PAGE(slug),
      hash: page.hash,
      ids: page.ids,
      pricedIds: page.pricedIds,
    })),
  )
  const namedIds = new Set(pages.flatMap(({ page }) => page.ids))
  const familyIds = guides?.[0]?.parsed.rawIds ?? GPT5_GUIDE_FAMILY
  const guideGaps: OpenAiDocsFacts['absent'] = {}
  // The 5.1 sentence only upgrades mandatory. Its failure leaves the family
  // list in place with mandatory null, which is the unstated value.
  if (guides && !guides[0]) guideGaps.reasoning = 'unavailable'
  if (guides && !guides[2]) guideGaps.capabilities = 'unavailable'
  const familyFacts = (rawId: string): OpenAiDocsFacts => {
    const facts = sourcedFacts(rawId)
    if (!guides || !guideNames(rawId, familyIds)) return facts
    const absent = { ...facts.absent }
    if (guideGaps.reasoning) absent.reasoning = 'unavailable'
    if (guideGaps.capabilities) absent.capabilities = 'unavailable'
    return guideGaps.reasoning || guideGaps.capabilities
      ? { ...facts, absent }
      : facts
  }
  // Only the undated search id. A dated snapshot is a different row, and a
  // poll that does not list this id does not fetch the guide.
  const searchListed = rawIds.includes('gpt-5-search-api')
  const searchContext = searchListed
    ? await tryDocs(run, OPENAI_WEB_SEARCH_GUIDE_URL, (cached) =>
        cached(
          kv,
          OPENAI_WEB_SEARCH_GUIDE_URL,
          async () => {
            const markdown = await fetchText(
              OPENAI_WEB_SEARCH_GUIDE_URL,
              undefined,
              fetcher,
            )
            return {
              windows: Object.fromEntries(parseOpenAiSearchContext(markdown)),
              hash: await sha256Text(markdown),
            }
          },
          SEARCH_CONTEXT,
        ),
      )
    : null
  return (rawId) =>
    searchContextFacts(rawId, mcpFacts(rawId, familyFacts(rawId)))
  /**
   * The web search guide's Chat Completions table is the context window
   * for `gpt-5-search-api`. A page that already stated one wins. A failed
   * guide keeps the stored window (#839).
   */
  function searchContextFacts(
    rawId: string,
    facts: OpenAiDocsFacts,
  ): OpenAiDocsFacts {
    if (!searchListed || rawId !== 'gpt-5-search-api') return facts
    const window = searchContext?.windows[rawId]
    if (searchContext && window !== undefined && facts.contextWindow == null) {
      const absent = { ...facts.absent }
      delete absent.contextWindow
      const { absent: _prior, ...rest } = facts
      return {
        ...rest,
        ...(Object.keys(absent).length > 0 ? { absent } : {}),
        contextWindow: window,
        factSources: {
          ...facts.factSources,
          contextWindow: {
            derivation: 'docs-derived',
            sourceUrl: OPENAI_WEB_SEARCH_GUIDE_URL,
            sourceHash: searchContext.hash,
            path: 'Limitations; Chat Completions API',
          },
        },
      }
    }
    if (!searchContext && facts.contextWindow == null) {
      return {
        ...facts,
        absent: { ...facts.absent, contextWindow: 'unavailable' },
      }
    }
    return facts
  }
  /** A realtime id the MCP guide's samples name takes hosted `mcp` (#707). */
  function mcpFacts(rawId: string, facts: OpenAiDocsFacts): OpenAiDocsFacts {
    if (
      !realtimeListed ||
      !openaiRealtimeSelects(rawId) ||
      facts.absent?.serverTools === 'unavailable'
    ) {
      return facts
    }
    if (!realtimeMcp) {
      return {
        ...facts,
        absent: { ...facts.absent, serverTools: 'unavailable' },
      }
    }
    const heading = realtimeMcp.headings[rawId]
    if (heading) return withRealtimeMcp(facts, heading, realtimeMcp.hash)
    // The samples follow the newest model, so one the guide stops naming
    // may still take mcp: keep its stored tools unless its page names some.
    return facts.serverTools == null && !facts.factSources?.serverTools
      ? { ...facts, absent: { ...facts.absent, serverTools: 'unavailable' } }
      : facts
  }
  /** `docsFacts`, with the facts a failed docs load feeds left unavailable. */
  function sourcedFacts(rawId: string): OpenAiDocsFacts {
    const slug = indexed ? pageSlugFor(rawId, slugs) : null
    // A failed page may also have been the alias page that seeds this id.
    const pageLost =
      !indexed ||
      (slug !== null && failedSlugs.has(slug)) ||
      (failedSlugs.size > 0 && !byId.has(rawId) && !byId.has(undatedId(rawId)))
    if (pageLost) return { ...NO_FACTS, ...unavailable(...PAGE_FACTS) }
    const facts = withAliases(rawId, docsFacts(rawId))
    const gaps: OpenAiDocsFacts['absent'] = { ...facts.absent }
    if (!searchDoc && !facts.pricing) gaps.pricing = 'unavailable'
    if (!facts.pricing && refusedPricing.has(rawId)) {
      gaps.pricing = 'unavailable'
    }
    // The pricing page's flex and fast sheets are part of the token price.
    // A failed load keeps the stored card rather than writing standard only.
    const inputs =
      facts.pricing !== null &&
      typeof facts.pricing === 'object' &&
      'inputs' in facts.pricing
        ? facts.pricing.inputs
        : undefined
    if (
      !serviceTiers &&
      inputs !== null &&
      typeof inputs === 'object' &&
      'service_tier' in inputs
    ) {
      gaps.pricing = 'unavailable'
    }
    // The guide only fills efforts an effort-mode page left unlisted.
    const effortsUnlisted =
      facts.reasoning?.mode === 'effort' && !facts.reasoning.efforts?.length
    if (
      realtimeListed &&
      !realtime &&
      openaiRealtimeSelects(rawId) &&
      effortsUnlisted
    ) {
      gaps.reasoning = 'unavailable'
    }
    return Object.keys(gaps).length > 0 ? { ...facts, absent: gaps } : facts
  }
  /** A listed id no page names: the docs say nothing of its aliases. */
  function withAliases(rawId: string, facts: OpenAiDocsFacts): OpenAiDocsFacts {
    const link = aliasLinks.get(rawId)
    if (!link && namedIds.has(rawId)) return facts
    const slug = pageSlugFor(rawId, slugs)
    const unstated: ModelFactSources = {
      aliases: {
        derivation: 'docs-derived',
        sourceUrl: slug ? OPENAI_MODEL_PAGE(slug) : OPENAI_MODELS_INDEX_URL,
        path: 'unstated',
      },
    }
    const { factSources, ...linked } = link ?? { factSources: unstated }
    return {
      ...facts,
      ...linked,
      factSources: { ...facts.factSources, ...factSources },
    }
  }
  function docsFacts(rawId: string): OpenAiDocsFacts {
    const exact = byId.get(rawId)
    let facts: OpenAiDocsFacts
    if (exact) {
      facts = exact
    } else {
      const familyId = undatedId(rawId)
      const family = byId.get(familyId)
      if (!family || familyId === rawId) {
        facts = family ?? {
          ...NO_FACTS,
          pricingMiss: 'openai models index: no model page names this id',
        }
      } else {
        // The family page prices the alias and the default snapshot only.
        facts = withoutPageModelFacts(family)
      }
    }
    if (facts.pricing) return facts
    if (!searchDoc) return facts
    // Exact id only. A dated snapshot is not the undated search row.
    const rates = searchDoc.rates[rawId]
    if (!rates) return facts
    const sheet = attachServiceTiers({ rates, tiers: [] }, serviceTiers, rawId)
    const pricing = compileTokenCard(
      sheet.rates,
      sheet.tiers,
      {
        url: OPENAI_PRICING_URL,
        hash: searchDoc.hash,
        extractedAt: searchDoc.extractedAt,
      },
      sheet.serviceTiers ? { serviceTiers: sheet.serviceTiers } : undefined,
    )
    if (!pricing) return facts
    const { pricingMiss: _miss, ...priced } = facts
    return {
      ...priced,
      pricing,
      factSources: {
        ...facts.factSources,
        ...tagDocsFacts({ pricing }, OPENAI_PRICING_URL, searchDoc.hash),
        ...(searchDoc.cacheReadNotOffered.includes(rawId) &&
        rates.cache_read_tokens === undefined
          ? {
              cacheRead: {
                derivation: 'docs-derived' as const,
                sourceUrl: OPENAI_PRICING_URL,
                sourceHash: searchDoc.hash,
                path: 'not-offered',
              },
            }
          : {}),
      },
    }
  }
}
