/**
 * Fish Audio — TTS, speech-to-text, voice design and voice models (issue
 * #622). The REST OpenAPI 3.1 document is published at
 * docs.fish.audio/api-reference/openapi.json (linked from llms.txt).
 *
 * There is no keyless model listing: `GET /model` lists voices, and the
 * TTS/ASR model is chosen per request with the `model` HTTP header. The
 * public pricing page has one table row per model, so it is both the
 * catalog and the price source. `transcribe-stream-1` is WebSocket only,
 * so it binds no HTTP endpoint.
 */
import { compileUnitCard } from '@modelschemas/rate-card'
import type { RateCard } from '@modelschemas/rate-card'

import type { Activity } from '#/db/schema.ts'
import { bearerConnect } from '../connect.ts'
import { tagDocsFacts } from '../fact-sources.ts'
import { normalizeMediaModalities } from '../media-modalities.ts'
import { assertParsed, markdownTableRows, parseDay } from '../model-facts.ts'
import { fetchOpenApi, fetchText, sha256Text } from '../types.ts'
import type {
  ListModelsResult,
  ModelInfo,
  ProviderConfig,
  ProviderSecrets,
  SpecFetchResult,
} from '../types.ts'

export const FISH_AUDIO_OPENAPI_URL =
  'https://docs.fish.audio/api-reference/openapi.json'
export const FISH_AUDIO_PRICING_URL =
  'https://docs.fish.audio/developer-guide/models-pricing/pricing-and-rate-limits.md'
export const FISH_AUDIO_API_BASE = 'https://api.fish.audio'

/** POST routes served. `/model` POST creates a voice model. */
const AUDIO_PATHS = new Set([
  '/v1/tts',
  '/v1/tts/stream/with-timestamp',
  '/v1/asr',
  '/v1/voice-design',
  '/model',
])

/** Pricing-page section → the route its models are called on. */
const SECTIONS = [
  { heading: 'Text-to-Speech (TTS) Models', route: 'v1/tts' },
  { heading: 'Automatic Speech Recognition (ASR) Models', route: 'v1/asr' },
  { heading: 'Voice Design', route: 'v1/voice-design' },
] as const

/** WebSocket-only models: listed and priced, no HTTP route. */
const WEBSOCKET_ONLY = new Set(['transcribe-stream-1', 'transcribe-stream-2'])

/** Published price unit → the usage lever it bills and its divisor. */
const UNITS: Record<string, { param: string | null; per: number }> = {
  'M UTF-8 bytes': { param: 'utf8_bytes', per: 1_000_000 },
  'audio hour': { param: 'audio_seconds', per: 3600 },
  'session hour': { param: 'session_seconds', per: 3600 },
  'successful API request': { param: null, per: 1 },
}

const PRICE = /^\\?\$([\d,]*\.?\d+)\s*\/\s*(.+)$/
const LAUNCH_NOTE = /\s*\(launch price\)\s*$/i
// The until clock is optional: a sentence can end the window with
// `From <date>, <time> UTC` instead. The page is hard-wrapped, so a line
// break may fall inside the date, and the hour may be one digit.
const PROMO =
  /Through\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})(?:\s+\(until\s[^)]*?(\d{1,2}):(\d{2})\s+UTC\))?,\s+`([^`]+)`\s+is\s+billed\s+at\s+a\s+launch\s+promotion\s+price\s+of\s+\\?\$([\d.]+)\s*\/\s*([^,.]+?)\s*[,.]/g
const LIST_PRICE =
  /list\s+price\s+of\s+\\?\$([\d.]+)\s*\/\s*([^,.]+?)(?=\s*[,.]|\s*$)/
const FROM_CLOCK =
  /From\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4}),\s+(\d{1,2}):(\d{2})\s+UTC/
const DAY_MS = 86_400_000

export interface FishAudioRow {
  rawId: string
  route: (typeof SECTIONS)[number]['route']
  unit: string
  usd: number
  /** Launch promotion: the billed rate until `endsAt` (epoch ms). */
  promo?: { usd: number; endsAt: number }
}

function section(page: string, heading: string): string {
  const start = page.indexOf(`### ${heading}\n`)
  if (start < 0) throw new Error(`fish-audio pricing: no ${heading} section`)
  const rest = page.slice(start + heading.length + 5)
  const end = rest.search(/\n##+ /)
  return end < 0 ? rest : rest.slice(0, end)
}

/** The blank-line-delimited paragraph around `at`, on one line. */
function paragraphAt(page: string, at: number): string {
  const start = page.lastIndexOf('\n\n', at)
  const end = page.indexOf('\n\n', at)
  const text = page
    .slice(start < 0 ? 0 : start, end < 0 ? page.length : end)
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > 400 ? `${text.slice(0, 400)}…` : text
}

function paragraphRest(page: string, at: number): string {
  const end = page.indexOf('\n\n', at)
  return page.slice(at, end < 0 ? page.length : end)
}

/** `$N / unit`, with a trailing `(launch price)` note removed. */
function pricedCell(cell: string): { usd: number; unit: string } | null {
  const price = PRICE.exec(cell.trim())
  if (!price?.[1] || !price[2]) return null
  const unit = price[2].trim().replace(LAUNCH_NOTE, '')
  if (!(unit in UNITS)) return null
  const usd = Number(price[1].replace(/,/g, ''))
  return Number.isFinite(usd) ? { usd, unit } : null
}

/** Every model row on the pricing page. Unreadable rows throw. */
export function parseFishAudioPricing(page: string): Map<string, FishAudioRow> {
  const rows = new Map<string, FishAudioRow>()
  for (const { heading, route } of SECTIONS) {
    for (const cells of markdownTableRows(section(page, heading))) {
      if (cells[0] === 'Model Name') continue
      // The diarization add-on is a surcharge, not a model row.
      if ((cells[0] ?? '').includes('add-on')) continue
      const rawId = /`([^`]+)`/.exec(cells[0] ?? '')?.[1]
      if (!rawId) {
        throw new Error(
          `fish-audio pricing: ${heading} row "${cells[0] ?? ''}" names no model id`,
        )
      }
      // A second price column is the rate from the later date. A cell that
      // says the id is retired is not a model we bill.
      const later = cells.length >= 3 ? (cells[2] ?? '') : null
      if (
        later !== null &&
        pricedCell(later) === null &&
        /retired|billed as/i.test(later)
      ) {
        continue
      }
      const price = pricedCell(later ?? cells[1] ?? '')
      if (!price) {
        // Quote the row: a new unit or wording is fixed from its exact text.
        throw new Error(
          `fish-audio pricing: ${rawId} has an unread price: "| ${cells.join(' | ')} |"`,
        )
      }
      if (rows.has(rawId)) {
        throw new Error(`fish-audio pricing: ${rawId} is listed twice`)
      }
      rows.set(rawId, { rawId, route, unit: price.unit, usd: price.usd })
    }
  }
  const parsed: Array<[number, number]> = []
  for (const match of page.matchAll(PROMO)) {
    const [, through, hh, mm, rawId, usd, unit] = match
    const day = parseDay((through ?? '').replace(/\s+/g, ' '))
    const row = rows.get(rawId ?? '')
    // A line break may also fall inside the unit (`M UTF-8\nbytes`).
    const spaced = unit?.replace(/\s+/g, ' ').trim().replace(LAUNCH_NOTE, '')
    const promoUsd = Number(usd)
    const rest = paragraphRest(page, match.index + match[0].length)
    const statedList = LIST_PRICE.exec(rest)
    const statedUnit = statedList?.[2]
      ?.replace(/\s+/g, ' ')
      .trim()
      .replace(LAUNCH_NOTE, '')
    const statedUsd = statedList?.[1] ? Number(statedList[1]) : null
    let endsAt: number | null = null
    if (day !== null && hh !== undefined && mm !== undefined) {
      endsAt = day + DAY_MS + (Number(hh) * 60 + Number(mm)) * 60_000
    } else {
      const from = FROM_CLOCK.exec(rest)
      const fromDay = from?.[1] ? parseDay(from[1].replace(/\s+/g, ' ')) : null
      endsAt =
        fromDay === null || !from
          ? null
          : fromDay + (Number(from[2]) * 60 + Number(from[3])) * 60_000
    }
    if (
      day === null ||
      !row ||
      spaced !== row.unit ||
      !Number.isFinite(promoUsd) ||
      endsAt === null ||
      (statedUsd !== null && (statedUsd !== row.usd || statedUnit !== row.unit))
    ) {
      throw new Error(`fish-audio pricing: unreadable promotion for ${rawId}`)
    }
    row.promo = { usd: promoUsd, endsAt }
    parsed.push([match.index, match.index + match[0].length])
  }
  // A promotion the regex missed would quote the list price as billed, so
  // every mention of one, however the line wraps, must sit inside a parsed
  // sentence. A sentence that says the promotion ended leaves the list rate.
  for (const mention of page.matchAll(/launch\s+promotion\s+price/gi)) {
    const at = mention.index
    if (parsed.some(([start, end]) => at >= start && at < end)) continue
    const paragraph = paragraphAt(page, at)
    const endedId = /\bended\b/i.test(paragraph)
      ? /`([^`]+)`/.exec(paragraph)?.[1]
      : undefined
    const ended = endedId ? rows.get(endedId) : undefined
    if (ended) {
      delete ended.promo
      continue
    }
    throw new Error(
      `fish-audio pricing: a promotion sentence did not parse: "${paragraph}"`,
    )
  }
  return rows
}

/** The card billed at `now`: the promotion while it runs, else list. */
export function fishAudioCard(
  row: FishAudioRow,
  source: Omit<RateCard['source'], 'expiresAt'>,
  now: number,
): RateCard | null {
  const promo = row.promo && now < row.promo.endsAt ? row.promo : null
  const usd = promo ? promo.usd : row.usd
  const unit = UNITS[row.unit]
  if (!unit) throw new Error(`fish-audio pricing: unknown unit ${row.unit}`)
  const { param, per } = unit
  const sourced = promo
    ? { ...source, expiresAt: new Date(promo.endsAt).toISOString() }
    : source
  if (usd === 0) {
    // A published $0 rate is a free card, not an unknown price.
    return {
      inputs: param
        ? { [param]: { param, bound: 'usage', kind: 'number' } }
        : {},
      tables: {},
      price: 0,
      examples: [],
      source: sourced,
    }
  }
  return compileUnitCard(
    {
      ...(param && { quantity: { param, bound: 'usage' as const } }),
      // 0.36 / 3600 is 0.00009999999999999999: drop the float noise.
      rates: Number((usd / per).toPrecision(12)),
    },
    sourced,
  )
}

function modalities(route: FishAudioRow['route']) {
  const asr = route === 'v1/asr'
  return normalizeMediaModalities({
    activity: 'audio',
    listingInput: asr ? ['audio'] : ['text'],
    listingOutput: asr ? ['text'] : ['audio'],
  })
}

function classify(path: string): Activity | null {
  return AUDIO_PATHS.has(path.split('?')[0] ?? path) ? 'audio' : null
}

async function fetchSpec(_env: ProviderSecrets): Promise<SpecFetchResult> {
  const { spec, hash } = await fetchOpenApi(FISH_AUDIO_OPENAPI_URL)
  return {
    specs: [spec],
    sources: [{ url: FISH_AUDIO_OPENAPI_URL, hash }],
    outputStrategy: 'post-200',
  }
}

async function listModels(_env: ProviderSecrets): Promise<ListModelsResult> {
  const page = await fetchText(FISH_AUDIO_PRICING_URL)
  const rows = parseFishAudioPricing(page)
  assertParsed(rows, 'fish-audio pricing page')
  const hash = await sha256Text(page)
  const source = {
    url: FISH_AUDIO_PRICING_URL,
    hash,
    extractedAt: new Date().toISOString(),
  }
  const now = Date.now()
  const models: Array<ModelInfo> = [...rows.values()].map((row) => {
    const pricing = fishAudioCard(row, source, now)
    const mods = modalities(row.route)
    return {
      rawId: row.rawId,
      displayName: null,
      activity: 'audio',
      schemaEndpointId: WEBSOCKET_ONLY.has(row.rawId) ? null : row.route,
      modalities: mods,
      pricing,
      factSources: tagDocsFacts(
        { pricing, modalities: mods },
        FISH_AUDIO_PRICING_URL,
        hash,
      ),
    }
  })
  return { models }
}

export const provider: ProviderConfig = {
  id: 'fish-audio',
  makesOwnModels: true,
  displayName: 'Fish Audio',
  authEnvVar: 'FISH_AUDIO_API_KEY',
  specSourceUrl: FISH_AUDIO_OPENAPI_URL,
  modelsEndpoint: FISH_AUDIO_PRICING_URL,
  defaultDerivation: 'upstream-spec',
  connect: { ...bearerConnect(FISH_AUDIO_API_BASE), modelHeader: 'model' },
  fetchSpec,
  listModels,
  classify,
}
