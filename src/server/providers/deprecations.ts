/**
 * Provider deprecation pages (issue #410): when a model was deprecated, when
 * it shuts down, and what the provider says to use instead. Every value is
 * read off the page as written; a cell the parser cannot read throws, so a
 * reshaped page fails the source (`tryDocs`) instead of writing guesses.
 */
import { z } from 'zod'

import type { MistralCatalogModel } from './mistral-catalog.ts'
import {
  mistralCatalogInstant,
  parseMistralCatalog,
} from './mistral-catalog.ts'
import type { DocsRun } from './model-facts.ts'
import { tryDocs } from './model-facts.ts'
import { fetchText } from './types.ts'
import type { ModelDeprecation } from './types.ts'

export const GROQ_DEPRECATIONS_URL =
  'https://console.groq.com/docs/deprecations.md'
/**
 * The models overview. `/models.md` redirects to a section index with no
 * table (checked 2026-11-27). The HTML page's catalog holds current and
 * deprecated rows.
 */
export const MISTRAL_DEPRECATIONS_URL = 'https://docs.mistral.ai/models'

/**
 * Voxtral 2 → Voxtral 3 mapping. The models overview dropped Voxtral
 * Small 25.07 when its page 404'd (#787). This guide still names the old
 * id. The Deprecation timeline section is empty, so it states no dates.
 */
export const MISTRAL_VOXTRAL_MIGRATION_URL =
  'https://docs.mistral.ai/llms/studio/audio/migrate-from-voxtral-2/llms.txt'

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]

const MODEL_ID = /^[a-z0-9][a-z0-9._/:-]*$/

function utc(year: number, month: number, day: number, text: string): number {
  const ms = Date.UTC(year, month - 1, day)
  const date = new Date(ms)
  if (
    month < 1 ||
    month > 12 ||
    date.getUTCFullYear() !== year ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`deprecations: not a date: ${JSON.stringify(text)}`)
  }
  return ms / 1000
}

/** `August 24, 2026` → epoch seconds, or null when `text` is not one. */
function monthDayYear(text: string): number | null {
  const m = /^([A-Za-z]+) (\d{1,2}), (\d{4})$/.exec(text.trim())
  const month = m ? MONTHS.indexOf((m[1] ?? '').toLowerCase()) + 1 : 0
  if (!m || month === 0) return null
  return utc(Number(m[3]), month, Number(m[2]), text)
}

/** Table rows of a markdown block, header and divider dropped. */
function tableRows(block: string): Array<Array<string>> {
  const lines = block.split('\n').filter((line) => line.startsWith('|'))
  return lines.slice(2).map((line) =>
    line
      .slice(
        1,
        line.trimEnd().endsWith('|') ? line.trimEnd().length - 1 : undefined,
      )
      .split('|')
      .map((cell) => cell.trim()),
  )
}

function requireId(id: string, source: string): string {
  if (!MODEL_ID.test(id)) {
    throw new Error(`${source}: not a model id: ${JSON.stringify(id)}`)
  }
  return id
}

/** A replacement id: an id with a digit, `-` or `/`, never a bare word. */
function requireReplacement(id: string, source: string): string {
  if (!/[0-9/-]/.test(id)) {
    throw new Error(`${source}: not a replacement id: ${JSON.stringify(id)}`)
  }
  return requireId(id, source)
}

/**
 * Groq's deprecation history: one `###` section per shutdown, each with a
 * table of Model ID | Shutdown Date (`MM/DD/YY`) | Recommended Replacement
 * Model ID. A replacement cell names one or more ids (`a or b`, `a b`,
 * `a (text-only workloads)`), or `—` for none. The announcement date is
 * the section prose's "on <Month D, YYYY>, we emailed/announced"; a
 * section that states none, or only a month, leaves `deprecatedAt` null.
 * The page is newest first, so an id listed twice keeps its latest entry.
 */
export function parseGroqDeprecations(
  markdown: string,
): Array<ModelDeprecation> {
  const source = 'groq deprecations'
  const history = markdown.split(/^## \[Deprecation History\]/m)[1]
  if (history === undefined)
    throw new Error(`${source}: no Deprecation History`)
  const out = new Map<string, ModelDeprecation>()
  for (const section of history.split(/^### /m).slice(1)) {
    const announced =
      /\b[Oo]n ([A-Z][a-z]+ \d{1,2}, \d{4}), we (?:emailed|announced)\b/.exec(
        section,
      )?.[1]
    const deprecatedAt = announced ? monthDayYear(announced) : null
    const header = section
      .split('\n')
      .find((line) => line.startsWith('|'))
      ?.split('|')
      .map((cell) => cell.trim())
      .filter(Boolean)
    if (
      !header ||
      !/^(Deprecated Model|Model ID)$/.test(header[0] ?? '') ||
      header[1] !== 'Shutdown Date' ||
      header[2] !== 'Recommended Replacement Model ID'
    ) {
      throw new Error(
        `${source}: unexpected table in ${JSON.stringify(section.split('\n')[0])}`,
      )
    }
    for (const row of tableRows(section)) {
      if (row.length !== 3) {
        throw new Error(`${source}: row has ${String(row.length)} cells`)
      }
      const [rawId, shutdown, replacement] = row as [string, string, string]
      const date = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(shutdown)
      if (!date) {
        throw new Error(`${source}: shutdown date ${JSON.stringify(shutdown)}`)
      }
      const replacedBy =
        replacement === '—' || replacement === ''
          ? null
          : replacement
              .replace(/\([^)]*\)/g, ' ')
              .split(/\s+/)
              .filter((word) => word !== '' && word !== 'or')
              .map((id) => requireReplacement(id, source))
      requireId(rawId, source)
      if (out.has(rawId)) continue
      out.set(rawId, {
        rawId,
        deprecatedAt,
        retiresAt: utc(
          2000 + Number(date[3]),
          Number(date[1]),
          Number(date[2]),
          shutdown,
        ),
        replacedBy,
        sourceUrl: GROQ_DEPRECATIONS_URL,
      })
    }
  }
  if (out.size === 0) throw new Error(`${source}: parsed 0 model rows`)
  return [...out.values()]
}

/** Mistral date cell: `2026-05-22` or `April 30, 2026`; empty is unstated. */
function mistralDate(cell: string, source: string): number | null {
  if (cell === '') return null
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cell)
  if (iso) return utc(Number(iso[1]), Number(iso[2]), Number(iso[3]), cell)
  const prose = monthDayYear(cell)
  if (prose === null) {
    throw new Error(`${source}: date ${JSON.stringify(cell)}`)
  }
  return prose
}

const LINKED = /^\[[^\]]+\]\((\/models\/[a-z0-9-]+)\)$/
const API_NAME = /^`([^`]+)`$/

/**
 * Deprecated and retired catalog rows. Each API id on the row is one
 * entry. The replacement is the successor's primary API id (the first
 * `modelIds` entry). A row with no API id names nothing callable and is
 * skipped. The same id from two rows keeps the first only when the facts
 * agree; a disagreement throws.
 */
function deprecationsFromCatalog(
  models: Array<MistralCatalogModel>,
): Array<ModelDeprecation> {
  const source = 'mistral deprecations'
  const out = new Map<string, ModelDeprecation>()
  for (const model of models) {
    if (model.status !== 'deprecated' && model.status !== 'retired') continue
    if (model.modelIds.length === 0) continue
    const replacedBy = model.replacementIds?.[0]
      ? [model.replacementIds[0]]
      : null
    const entry = {
      deprecatedAt: mistralCatalogInstant(model.deprecatedAt, source),
      retiresAt: mistralCatalogInstant(model.retiredAt, source),
      replacedBy,
      sourceUrl: MISTRAL_DEPRECATIONS_URL,
    }
    for (const rawId of model.modelIds) {
      requireId(rawId, source)
      const prior = out.get(rawId)
      if (!prior) {
        out.set(rawId, { rawId, ...entry })
        continue
      }
      if (
        prior.deprecatedAt !== entry.deprecatedAt ||
        prior.retiresAt !== entry.retiresAt ||
        JSON.stringify(prior.replacedBy) !== JSON.stringify(entry.replacedBy)
      ) {
        throw new Error(`${source}: ${rawId} is listed twice`)
      }
    }
  }
  if (out.size === 0) throw new Error(`${source}: parsed 0 model rows`)
  return [...out.values()]
}

/**
 * Mistral's models overview. The HTML catalog is the live page. The
 * markdown table remains for the pre-2026-11-25 shape: "Deprecated and
 * retired models", Model | API name | Status | Context | Summary |
 * Deprecation | Retirement | Replacement. The replacement is a link to a
 * model page; its API name is the one the same page's tables give that
 * link; a link no table names throws. Rows with no API name are skipped.
 * An API name listed twice keeps its first row.
 */
export function parseMistralDeprecations(
  markdown: string,
): Array<ModelDeprecation> {
  const catalog = parseMistralCatalog(markdown)
  if (catalog.length > 0) return deprecationsFromCatalog(catalog)
  if (markdown.includes('__next_f')) {
    throw new Error('mistral deprecations: parsed 0 model rows')
  }
  const source = 'mistral deprecations'
  const [current, retired] = markdown.split(
    /^## Deprecated and retired models$/m,
  )
  if (retired === undefined) {
    throw new Error(`${source}: no "Deprecated and retired models" section`)
  }
  const header = retired
    .split('\n')
    .find((line) => line.startsWith('|'))
    ?.split('|')
    .map((cell) => cell.trim())
    .filter(Boolean)
    .join(' | ')
  const expected =
    'Model | API name | Status | Context | Summary | Deprecation | Retirement | Replacement'
  if (header !== expected) {
    throw new Error(`${source}: table header ${JSON.stringify(header)}`)
  }
  const apiNameOf = new Map<string, string>()
  for (const row of [...tableRows(current ?? ''), ...tableRows(retired)]) {
    const path = LINKED.exec(row[0] ?? '')?.[1]
    const id = API_NAME.exec(row[1] ?? '')?.[1]
    if (path && id && !apiNameOf.has(path)) apiNameOf.set(path, id)
  }
  const out = new Map<string, ModelDeprecation>()
  for (const row of tableRows(retired)) {
    if (row.length !== 8) {
      throw new Error(`${source}: row has ${String(row.length)} cells`)
    }
    const [, apiName, status, , , deprecation, retirement, replacement] =
      row as [string, string, string, string, string, string, string, string]
    if (status !== 'Deprecated' && status !== 'Retired') {
      throw new Error(`${source}: status ${JSON.stringify(status)}`)
    }
    if (apiName === '') continue
    const rawId = API_NAME.exec(apiName)?.[1]
    if (!rawId)
      throw new Error(`${source}: API name ${JSON.stringify(apiName)}`)
    requireId(rawId, source)
    let replacedBy: Array<string> | null = null
    if (replacement !== '') {
      const path = LINKED.exec(replacement)?.[1]
      if (!path) {
        throw new Error(`${source}: replacement ${JSON.stringify(replacement)}`)
      }
      const id = apiNameOf.get(path)
      if (!id) {
        throw new Error(`${source}: replacement ${path} has no API name`)
      }
      replacedBy = [id]
    }
    if (out.has(rawId)) continue
    out.set(rawId, {
      rawId,
      deprecatedAt: mistralDate(deprecation, source),
      retiresAt: mistralDate(retirement, source),
      replacedBy,
      sourceUrl: MISTRAL_DEPRECATIONS_URL,
    })
  }
  if (out.size === 0) throw new Error(`${source}: parsed 0 model rows`)
  return [...out.values()]
}

const MIGRATION_HEADER =
  'Voxtral 2 model | Voxtral 3 model | Model ID | Aliases'
const ONE_ID = /^`([^`]+)`$/

/** One row of the Voxtral migration guide's Model mapping table. */
export interface MistralVoxtralMove {
  from: string
  /** The Model ID cell, as written. Not the successor's other aliases. */
  to: string
}

/**
 * The guide's Model mapping table. The Deprecation timeline section
 * states no dates today; any text there is unread and throws, so a
 * published date is not dropped. A missing table or a changed header
 * throws. Other sections are ignored.
 */
export function parseMistralVoxtralMigration(
  markdown: string,
): Array<MistralVoxtralMove> {
  const source = 'mistral voxtral migration'
  const mapping = markdown.split(/^### Model mapping$/m)[1]
  if (mapping === undefined) {
    throw new Error(`${source}: no Model mapping section`)
  }
  const table = mapping.split(/^### /m)[0] ?? ''
  const header = table
    .split('\n')
    .find((line) => line.startsWith('|'))
    ?.split('|')
    .map((cell) => cell.trim())
    .filter(Boolean)
    .join(' | ')
  if (header !== MIGRATION_HEADER) {
    throw new Error(`${source}: table header ${JSON.stringify(header)}`)
  }
  const timeline = markdown.split(/^### Deprecation timeline$/m)[1]
  if (timeline === undefined) {
    throw new Error(`${source}: no Deprecation timeline section`)
  }
  const timelineBody = (timeline.split(/^### /m)[0] ?? '').trim()
  if (timelineBody !== '') {
    throw new Error(`${source}: deprecation timeline is unread`)
  }
  const out: Array<MistralVoxtralMove> = []
  for (const row of tableRows(table)) {
    if (row.length !== 4) {
      throw new Error(`${source}: row has ${String(row.length)} cells`)
    }
    const from = ONE_ID.exec(row[0] ?? '')?.[1]
    const to = ONE_ID.exec(row[2] ?? '')?.[1]
    if (!from || !to) {
      throw new Error(
        `${source}: row ${JSON.stringify(row[0])} / ${JSON.stringify(row[2])}`,
      )
    }
    requireId(from, source)
    requireReplacement(to, source)
    const prior = out.find((move) => move.from === from)
    if (prior && prior.to !== to) {
      throw new Error(`${source}: ${from} is listed twice`)
    }
    if (!prior) out.push({ from, to })
  }
  if (out.length === 0) throw new Error(`${source}: parsed 0 model rows`)
  return out
}

/**
 * Catalog entries win when they name the same id: they carry the dates
 * the guide does not. A guide row the catalog does not list is added
 * with null dates and the guide's Model ID. A different replacement
 * throws. The caller skips the merge when either source failed, so a
 * short list cannot wipe stored entries.
 */
export function mergeMistralDeprecations(
  catalog: Array<ModelDeprecation>,
  moves: Array<MistralVoxtralMove>,
): Array<ModelDeprecation> {
  const out = new Map(catalog.map((entry) => [entry.rawId, entry]))
  for (const move of moves) {
    const prior = out.get(move.from)
    if (prior) {
      if (prior.replacedBy?.[0] !== move.to) {
        throw new Error(
          `mistral voxtral migration: ${move.from} replacement ${move.to} disagrees with the catalog ${JSON.stringify(prior.replacedBy)}`,
        )
      }
      continue
    }
    out.set(move.from, {
      rawId: move.from,
      deprecatedAt: null,
      retiresAt: null,
      replacedBy: [move.to],
      sourceUrl: MISTRAL_VOXTRAL_MIGRATION_URL,
    })
  }
  return [...out.values()]
}

const DEPRECATIONS: z.ZodType<Array<ModelDeprecation>> = z.array(
  z.object({
    rawId: z.string(),
    deprecatedAt: z.number().nullable(),
    retiresAt: z.number().nullable(),
    replacedBy: z.array(z.string()).nullable(),
    sourceUrl: z.string(),
  }),
)

/** Load one deprecations page through `tryDocs`; null when it failed. */
export function loadDeprecations(
  run: DocsRun,
  kv: KVNamespace | undefined,
  url: string,
  parse: (markdown: string) => Array<ModelDeprecation>,
): Promise<Array<ModelDeprecation> | null> {
  return tryDocs(run, url, (cached) =>
    // The key and the parser both come from the caller, so the read checks
    // the entry: the static key guard cannot see this call.
    cached(kv, url, async () => parse(await fetchText(url)), DEPRECATIONS),
  )
}
