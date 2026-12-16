import { z } from 'zod'

import { modelReasoningSchema } from '#/server/api-schemas.ts'

import {
  GEMINI_LIVE_GUIDE_URL,
  geminiNativeAudioThinking,
} from './gemini-live-thinking.ts'
/**
 * Gemini thinking configuration and Google-hosted tools (issue #77).
 *
 * Pages are aistudio.google.com Markdoc (issue #568); `markdocTables`
 * rewrites their tables as the `| a | b |` rows these parsers read.
 *
 * Tools: every model page (`/docs/models/{slug}.md`) has a Capabilities
 * row of `**[Name](url)** Supported|Not supported` pairs. An agent page
 * has none; its Documentation section links a guide whose Supported tools
 * table names the tools instead (#707).
 * Thinking: the generateContent thinking page has a `thinkingLevel` table
 * whose columns name Gemini 3 families, and a `thinkingBudget` table whose
 * rows name Gemini 2.5 families. Both key by family, so an id resolves to
 * the longest family it extends with a `-preview…`/`-latest`/`-NNN` suffix.
 * `mandatory` on a thinking-level column is true only when the page's prose
 * says that family cannot turn thinking off.
 * A model page that lists thinking levels in backticks fills a family the
 * table does not name. Modalities: the same page's `Supported data types`
 * row, bound to the model-code and version ids on that page, and to the
 * endpoint ids the models index names for that page.
 */
import {
  assertParsed,
  docsReport,
  docsRun,
  mapConcurrent,
  markdocTables,
  markdownTableRows,
  tryDocs,
  unavailable,
} from './model-facts.ts'
import { serverToolsSilent } from './fact-sources.ts'
import { fetchOptional } from './provider-aliases.ts'
import { fetchText, sha256Text } from './types.ts'
import type {
  DocsFailures,
  FactSource,
  ModelFact,
  ModelFactSources,
  ModelInfo,
  ModelReasoning,
} from './types.ts'

export const GEMINI_MODELS_INDEX_URL =
  'https://aistudio.google.com/docs/models.md'
const GEMINI_DOCS_ORIGIN = 'https://aistudio.google.com'
const GEMINI_MODEL_PAGE_BASE = `${GEMINI_DOCS_ORIGIN}/docs/models/`
export const GEMINI_THINKING_URL =
  'https://aistudio.google.com/docs/thinking.md?generate-content=true'

/** Capabilities entry → generateContent `Tool` field. */
const TOOL_FIELDS: Record<string, string> = {
  'Code execution': 'codeExecution',
  'Computer use': 'computerUse',
  'File search': 'fileSearch',
  'Grounding with Google Maps': 'googleMaps',
  // The label pages served until 2026-11; current pages say the long form.
  'Grounding with Google Search': 'googleSearch',
  'Search grounding': 'googleSearch',
  'URL context': 'urlContext',
}

/** The generateContent `Tool` fields a stored Gemini tool id may name. */
export const GEMINI_TOOL_FIELDS: ReadonlySet<string> = new Set(
  Object.values(TOOL_FIELDS),
)

function capabilitiesRow(markdown: string): string | undefined {
  return markdown
    .split('\n')
    .find((line) => line.startsWith('| Capabilities |'))
}

/** Tool fields a model page marks Supported (including "(Preview)"). */
export function parsePageTools(markdown: string): Array<string> {
  const row = capabilitiesRow(markdown)
  if (!row) return []
  const out: Array<string> = []
  for (const m of row.matchAll(/\*\*\[([^\]]+)\]\([^)]*\)\*\*\s*([^*|]*)/g)) {
    const field = TOOL_FIELDS[m[1] ?? '']
    if (field && (m[2] ?? '').trim().startsWith('Supported')) out.push(field)
  }
  return out
}

/**
 * The guide a model page's `## Documentation` section sends readers to for
 * "full coverage of features" (agent pages have no Capabilities row).
 */
export function parsePageGuide(markdown: string): string | null {
  const path =
    /^## Documentation\b[^\n]*\n+[^\n]*?\]\((\/docs\/[a-z0-9-]+)\)/m.exec(
      markdown,
    )?.[1]
  return path ? pageUrl(`${GEMINI_DOCS_ORIGIN}${path}`) : null
}

/** Interactions `type` values that are not Google-hosted tools. */
const GUIDE_NON_HOSTED = new Set(['function'])

/**
 * Agent guides also list `mcp_server` (Remote MCP Server). It has no
 * Capabilities label, so the same snake-to-camel rule stores `mcpServer`.
 */
const GUIDE_TOOL_FIELDS: ReadonlySet<string> = new Set([
  ...GEMINI_TOOL_FIELDS,
  'mcpServer',
])

/**
 * The first pipe table in `text`. A later table in the same section is a
 * different statement (Deep Research types the MCP `type` field as JSON
 * `string` under `### MCP servers`, #773).
 */
function firstMarkdownTable(text: string): Array<Array<string>> {
  const lines: Array<string> = []
  for (const line of text.split('\n')) {
    if (line.startsWith('|')) lines.push(line)
    else if (lines.length > 0) break
  }
  return markdownTableRows(lines.join('\n'))
}

/**
 * A guide's `## Supported tools` catalog: each backticked Type value is the
 * Interactions API name of a generateContent `Tool` field
 * (`google_search` → `googleSearch`). Only that first table is the catalog.
 * A guide with no such section states nothing; a catalog that yields no
 * Type value, or a Type value outside the known fields, throws (#707).
 */
export function parseGuideTools(markdown: string): Array<string> {
  const start = markdown.search(/^## Supported tools\b/m)
  if (start < 0) return []
  const section = markdown.slice(start).split(/^## /m)[1] ?? ''
  const [header, ...rows] = firstMarkdownTable(section)
  const column = header?.findIndex((cell) => /^type value$/i.test(cell)) ?? -1
  if (column < 0)
    throw new Error('gemini guide: Supported tools has no Type value column')
  const out: Array<string> = []
  let values = 0
  for (const row of rows) {
    const value = /^`([a-z][a-z0-9_]*)`$/.exec(row[column] ?? '')?.[1]
    if (value) values++
    if (!value || GUIDE_NON_HOSTED.has(value)) continue
    const field = value.replace(/_([a-z0-9])/g, (_, c: string) =>
      c.toUpperCase(),
    )
    if (!GUIDE_TOOL_FIELDS.has(field)) {
      throw new Error(`gemini guide: unknown Supported tools type "${value}"`)
    }
    if (!out.includes(field)) out.push(field)
  }
  if (values === 0) {
    throw new Error('gemini guide: Supported tools table has no Type value')
  }
  return out
}

/** Native capability cells are model evidence even when listing omits thinking. */
export function parsePageThinkingSupported(markdown: string): boolean {
  return /\*\*\[Thinking\]\([^)]*\)\*\*\s*Supported\b/.test(markdown)
}

/** Words a `Supported data types` cell uses → medium, in stored order. */
const MEDIA: Record<string, string> = {
  text: 'text',
  image: 'image',
  images: 'image',
  audio: 'audio',
  video: 'video',
  videos: 'video',
  pdf: 'file',
  pdfs: 'file',
  document: 'file',
  documents: 'file',
}
const MEDIA_ORDER = [...new Set(Object.values(MEDIA))]

/**
 * Whole items a page uses for one medium. "Streaming audio" is the
 * Transcribe Live input (raw 16-bit PCM is the qualifier in parentheses).
 * "Streaming text transcripts" is that page's output. A shorter or
 * different phrase is still unread (#885).
 */
const MEDIA_PHRASES: Record<string, string> = {
  'streaming audio': 'audio',
  'streaming text transcripts': 'text',
}

/**
 * Word-level timestamp metadata on the transcribe page. It is not a medium.
 * Dropping only this phrase keeps Text and Audio; any other unknown word
 * still rejects the whole list.
 */
const NOT_MEDIA = new Set(['word annotation', 'word annotations'])

/**
 * `Text, Image, Video, Audio, and PDF` → media, or null on any other word.
 * A markdown link is its label (`[Documents](/docs/document-processing)`).
 * A parenthetical is a qualifier (`Audio (MP3)`, `Video (up to 10s)`,
 * `Documents (PDF, Office, OpenDocument)`) and is dropped when every medium
 * it names is already in the list. A medium only the parenthetical names
 * (`Text (and Image, Audio)`) is not read: the list may be inside it.
 */
function mediaList(cell: string): Array<string> | null {
  const text = cell.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  const outer = text.replace(/\([^)]*\)/g, '')
  const found = new Set<string>()
  const items = outer
    .split(/,|\band\b/i)
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item !== '')
  for (const item of items) {
    if (NOT_MEDIA.has(item)) continue
    const medium = MEDIA_PHRASES[item] ?? MEDIA[item]
    if (!medium) return null
    found.add(medium)
  }
  if (found.size === 0) return null
  for (const [, inside = ''] of text.matchAll(/\(([^)]*)\)/g)) {
    const words = inside.toLowerCase().match(/[a-z]+/g) ?? []
    if (words.some((word) => word in MEDIA && !found.has(MEDIA[word] ?? ''))) {
      return null
    }
  }
  return MEDIA_ORDER.filter((medium) => found.has(medium))
}

/** The page has a Supported data types row. Null modalities then means unread. */
function statesDataTypes(markdown: string): boolean {
  return /^\| Supported data types \|/m.test(markdown)
}

/** The Supported data types cell, one line, for an unread-cell report. */
function dataTypesCell(markdown: string): string {
  const cell = markdown.match(
    /^\| Supported data types \|\s*(.*?)\s*\|\s*$/m,
  )?.[1]
  return (cell ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * An embedding page says `Text embeddings`. It is not a chat row, so an
 * unread cell there keeps the stored list and is not a docs failure (#839).
 */
function embeddingDataTypes(cell: string): boolean {
  return /\btext embeddings\b/i.test(cell)
}

/**
 * The Decisions API model's whole Output cell (#854): scores, 0 output
 * tokens, so no output medium. Any other wording is still unread.
 */
const DECISION_OUTPUT = /^\s*Calibrated probabilities\s*(\([^)]*\))?\s*$/i

/**
 * A model page's `| Supported data types | **Inputs** … **Output** … |` row.
 * `output: []` is the decision model: the page states scores, not a medium.
 * Null when the row is missing or either side names something that is not a
 * medium ("Text embeddings", "Video with audio"): a partial list would read
 * as the whole answer.
 */
export function parsePageModalities(
  markdown: string,
): { input: Array<string>; output: Array<string> } | null {
  const row = markdown.match(
    /^\| Supported data types \|\s*\*\*Inputs?\*\*(.*?)\*\*Outputs?\*\*(.*?)\|\s*$/m,
  )
  const input = mediaList(row?.[1] ?? '')
  const stated = row?.[2] ?? ''
  const output = DECISION_OUTPUT.test(stated) ? [] : mediaList(stated)
  return input && output ? { input, output } : null
}

/** `Gemini 3.8 \& 3.7 Flash` → [`gemini-3.8-flash`, `gemini-3.7-flash`]. */
function familyIds(label: string): Array<string> {
  const clean = label
    .replace(/\*\*|\\/g, '')
    .replace(/^Gemini\s+/i, '')
    .trim()
  const match = clean.match(/^([\d.]+(?:\s*&\s*[\d.]+)*)\s+(.+)$/)
  const slug = (rest: string) => rest.toLowerCase().replace(/\s+/g, '-')
  if (!match?.[1] || !match[2]) return [`gemini-${slug(clean)}`]
  const tail = slug(match[2])
  return match[1].split('&').map((v) => `gemini-${v.trim()}-${tail}`)
}

const CANNOT_DISABLE =
  /cannot (be )?disable|cannot be turned off|do not support full thinking-off/i

/**
 * Families the thinking page says cannot turn thinking fully off.
 * `flashLite` is the bare "Flash-Lite" mention, which covers every
 * flash-lite column. A versioned "Gemini 3.1 Flash-Lite" is one exact id.
 */
function mandatoryEffortFamilies(markdown: string): {
  exact: Set<string>
  flashLite: boolean
} {
  const exact = new Set<string>()
  let flashLite = false
  for (const para of markdown.split(/\n\s*\n/)) {
    for (const sentence of para.split(/(?<=[.!?])\s+/)) {
      if (!CANNOT_DISABLE.test(sentence)) continue
      if (
        /flash-lite/i.test(sentence) &&
        !/Gemini\s+\d+(?:\.\d+)*\s+Flash-Lite/i.test(sentence)
      ) {
        flashLite = true
      }
      for (const match of sentence.matchAll(
        /Gemini\s+(\d+(?:\.\d+)*)\s+([A-Za-z][\w-]*)/g,
      )) {
        const version = match[1]
        const tail = (match[2] ?? '').toLowerCase()
        if (version && tail) exact.add(`gemini-${version}-${tail}`)
      }
    }
  }
  return { exact, flashLite }
}

function effortMandatory(
  id: string,
  named: { exact: Set<string>; flashLite: boolean },
): boolean | null {
  if (named.exact.has(id)) return true
  if (named.flashLite && id.endsWith('-flash-lite')) return true
  return null
}

/** Family id → reasoning, from both thinking tables. */
export function parseThinkingPage(page: string): Map<string, ModelReasoning> {
  const markdown = markdocTables(page)
  const out = new Map<string, ModelReasoning>()
  const named = mandatoryEffortFamilies(markdown)
  const rows = markdownTableRows(markdown)
  const levelHeader = rows.find((row) => row[0] === 'Thinking Level')
  if (levelHeader) {
    const levelRows = rows.filter((row) =>
      /^\*\*`[a-z]+`\*\*$/.test(row[0] ?? ''),
    )
    levelHeader.forEach((label, col) => {
      if (col === 0 || label === 'Description') return
      const efforts = levelRows
        .filter((row) => /^supported/i.test(row[col] ?? ''))
        .map((row) => (row[0] ?? '').replace(/[*`]/g, ''))
      if (efforts.length === 0) return
      for (const id of familyIds(label)) {
        out.set(id, {
          mode: 'effort',
          mandatory: effortMandatory(id, named),
          efforts,
        })
      }
    })
  }
  for (const [model = '', , range, disable] of rows) {
    if (!/^\*\*[\d.]+ /.test(model) || !range?.includes('`')) continue
    for (const id of budgetIds(model)) {
      out.set(id, {
        mode: 'budget',
        mandatory: (disable ?? '').startsWith('N/A'),
      })
    }
  }
  return out
}

/** `thinkingBudget = -1` from a budget-table cell, or null. */
function budgetNumber(cell: string | undefined): number | null {
  const match = cell?.match(/thinkingBudget\s*=\s*(-?\d+)/)
  if (!match?.[1]) return null
  const value = Number(match[1])
  return Number.isInteger(value) ? value : null
}

export interface GeminiBudgetBody {
  /** Dynamic-thinking cell. Gemini publishes -1, not an effort name. */
  on: number
  /** Disable cell, when it publishes a `thinkingBudget` number. */
  off: number | null
}

/**
 * Budget-table model cell → API ids. The native-audio row says
 * "Flash Live Native Audio" and dates the snapshot in parentheses; the
 * API id drops "Live" and keeps that date only.
 */
export function budgetIds(modelCell: string): Array<string> {
  const plain = modelCell.replace(/\*\*/g, '').trim()
  const dated = plain.match(/^(.*?)\s*\((\d{2}-\d{4})\)$/)
  const name = (dated?.[1] ?? plain).trim()
  const date = dated?.[2]
  const native = name.match(/^([\d.]+)\s+Flash Live Native Audio Preview$/i)
  if (native) {
    return native[1] && date
      ? [`gemini-${native[1]}-flash-native-audio-preview-${date}`]
      : []
  }
  return familyIds(modelCell.replace(/\s*\([^)]*\)/, ''))
}

/** Family id → dynamic and disable `thinkingBudget` numbers. */
export function parseThinkingBudgets(
  markdown: string,
): Map<string, GeminiBudgetBody> {
  const out = new Map<string, GeminiBudgetBody>()
  for (const row of markdownTableRows(markdocTables(markdown))) {
    const [model = '', , range, disable, dynamic] = row
    if (!/^\*\*[\d.]+ /.test(model) || !range?.includes('`')) continue
    const on = budgetNumber(dynamic)
    if (on === null) continue
    for (const id of budgetIds(model)) {
      out.set(id, { on, off: budgetNumber(disable) })
    }
  }
  return out
}

const EFFORT_WORDS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * Backtick thinking levels on a model page. Quoted samples do not count.
 * Two paragraphs that list different levels return null. `mandatory` is
 * true only when the paragraph that lists the levels says thinking cannot
 * be turned off.
 */
export function parsePageThinking(page: string): ModelReasoning | null {
  const prose = markdocTables(page).replace(/```[\s\S]*?```/g, '')
  const sets: Array<Array<string>> = []
  let mandatory: boolean | null = null
  const cell = prose.match(
    /\*\*\[Thinking\]\([^)]*\)\*\*\s*Supported\s*\(([^)]+)\)/,
  )?.[1]
  if (cell) {
    if (cell.trim() === 'interleaved reasoning') return null
    // `configurable` (gemini-4-live, #832) says levels exist and lists
    // none: the page's prose is then the only place that names them.
    if (cell.trim() !== 'configurable') {
      const declared = cell.split(/,|\band\b/).map((value) => value.trim())
      if (!declared.every((value) => EFFORT_WORDS.includes(value))) {
        throw new Error(
          `gemini model page: unreadable native thinking levels "${cell.trim().slice(0, 80)}"`,
        )
      }
      sets.push(declared)
    }
  }
  for (const para of prose.split(/\n\s*\n/)) {
    if (!/thinking[_\s-]?levels?/i.test(para)) continue
    const unsupported = new Set<string>()
    for (const match of para.matchAll(
      /\b(minimal|low|medium|high|xhigh|max)\b[^.]{0,80}?not supported/gi,
    )) {
      unsupported.add((match[1] ?? '').toLowerCase())
    }
    const efforts: Array<string> = []
    for (const match of para.matchAll(/`([^`]+)`/g)) {
      const word = (match[1] ?? '').trim().toLowerCase()
      if (!EFFORT_WORDS.includes(word) || unsupported.has(word)) continue
      if (!efforts.includes(word)) efforts.push(word)
    }
    if (efforts.length === 0) continue
    sets.push(efforts)
    if (CANNOT_DISABLE.test(para)) mandatory = true
  }
  const efforts = sets[0]
  if (!efforts) return null
  if (sets.some((set) => set.join() !== efforts.join())) return null
  return { mode: 'effort', mandatory, efforts }
}

const MODEL_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/

function backtickIds(line: string): Array<string> {
  const chunks: Array<string> = []
  const stripped = line.replace(/```([^`]*)```/g, (_match, body: string) => {
    chunks.push(body)
    return ' '
  })
  for (const match of stripped.matchAll(/`([^`]+)`/g)) {
    chunks.push(match[1] ?? '')
  }
  const ids: Array<string> = []
  for (const chunk of chunks) {
    for (const token of chunk.split(/\s+/)) {
      // The Models API id drops a leading `models/` (`models/genie-4`).
      const bare = token.replace(/^models\//, '')
      if (MODEL_ID.test(bare)) ids.push(bare)
    }
  }
  return ids
}

export interface GeminiIndexDoc {
  url: string
  ids: Array<string>
}

function cleanDocUrl(raw: string): string {
  return `${GEMINI_DOCS_ORIGIN}${raw.replace(/[),.;]+$/, '').replace(/\.md$/, '')}`
}

/**
 * Models index: each `/docs/…` link (relative, as the page writes them),
 * plus endpoint ids from table rows only.
 */
export function parseModelIndexDocs(markdown: string): Array<GeminiIndexDoc> {
  const byUrl = new Map<string, Set<string>>()
  for (const line of markdocTables(markdown).split('\n')) {
    const urls = [
      ...line.matchAll(
        /(?<=[("]|https:\/\/aistudio\.google\.com)\/docs\/[a-z0-9._/-]+/g,
      ),
    ]
    if (urls.length === 0) continue
    const ids = line.startsWith('|') ? backtickIds(line) : []
    for (const match of urls) {
      const url = cleanDocUrl(match[0])
      const set = byUrl.get(url) ?? new Set<string>()
      for (const id of ids) set.add(id)
      byUrl.set(url, set)
    }
  }
  return [...byUrl].map(([url, ids]) => ({ url, ids: [...ids] }))
}

function modelSlug(url: string): string | null {
  return url.match(/\/models\/([a-z0-9.-]+?)(?:\.md)?$/)?.[1] ?? null
}

export function parseModelIndex(markdown: string): Array<string> {
  return [
    ...new Set(
      parseModelIndexDocs(markdown).flatMap((doc) => {
        const slug = modelSlug(doc.url)
        return slug ? [slug] : []
      }),
    ),
  ]
}

/** Whole seconds a model page's `Output video` limit states, both ends included. */
export interface GeminiClipVideo {
  minSeconds: number
  maxSeconds: number
}

/**
 * A real-time stream. The page states a frame size and a token rate, and
 * no clip duration. `Max session duration` on the same row is a session
 * cap, not a duration to invent.
 */
export interface GeminiStreamVideo {
  width: number
  height: number
  fps: number
  tokensPerFrame: number
  tokensPerSecond: number
}

/** A stated `Output video` limit: a fixed clip, or a real-time stream. */
export type GeminiOutputVideo = GeminiClipVideo | { stream: GeminiStreamVideo }

function wholeNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null
  const value = Number(raw.replace(/,/g, ''))
  return Number.isInteger(value) && value >= 1 ? value : null
}

/**
 * `**Output video**` in a model page's limits row. Null when the page has
 * no such limit. `Ns-Ms` is a clip. A resolution, fps and token rate is a
 * stream and carries no duration. Anything else throws: an unknown shape
 * must not publish an unbounded duration.
 */
export function parsePageOutputVideo(
  markdown: string,
): GeminiOutputVideo | null {
  const stated = markdown.match(/\*\*Output video\*\*\s*([^|\n]*)/)?.[1]
  if (stated === undefined) return null
  const range = stated.match(/^(\d+)s\s*[-–]\s*(\d+)s\b/)
  const minSeconds = Number(range?.[1])
  const maxSeconds = Number(range?.[2])
  if (range && minSeconds >= 1 && maxSeconds >= minSeconds) {
    return { minSeconds, maxSeconds }
  }
  const stream = stated.match(
    /^`?(\d+)x(\d+)`?\s*\([^)]*\b(\d+)\s*fps\b[^)]*\)\s*,\s*`?([\d,]+)`?\s*video output tokens per frame\s*\(\s*`?([\d,]+)`?\s*tokens\/sec\)/i,
  )
  const width = wholeNumber(stream?.[1])
  const height = wholeNumber(stream?.[2])
  const fps = wholeNumber(stream?.[3])
  const tokensPerFrame = wholeNumber(stream?.[4])
  const tokensPerSecond = wholeNumber(stream?.[5])
  if (
    stream &&
    width !== null &&
    height !== null &&
    fps !== null &&
    tokensPerFrame !== null &&
    tokensPerSecond !== null
  ) {
    return {
      stream: { width, height, fps, tokensPerFrame, tokensPerSecond },
    }
  }
  throw new Error(
    `gemini model page: unreadable Output video limit "${stated.trim().slice(0, 80)}"`,
  )
}

export interface GeminiPageSection {
  /** Model-code, agent-code, then version ids, in that order. */
  ids: Array<string>
  codes: Array<string>
  versions: Array<string>
  modalities: { input: Array<string>; output: Array<string> } | null
  /**
   * The Supported data types row is present and names something that is not
   * a medium. The poll keeps stored modalities instead of writing null.
   * `modalitiesCell` is that row, for the docs failure a chat page reports.
   */
  modalitiesUnreadable?: true
  modalitiesCell?: string
  tools: Array<string>
  /** The section has a Capabilities row, so `tools` is its whole list. */
  statesTools?: true
  thinking?: true
  /** Present on a video model's section only. */
  outputVideo?: GeminiOutputVideo
}

function labeledIds(chunk: string, label: string): Array<string> {
  const ids: Array<string> = []
  for (const line of chunk.split('\n')) {
    if (!line.startsWith(`| ${label} |`)) continue
    // "(… automatically routed to `gemini-3.5-flash-lite`)" names another
    // model, not a version of this one.
    ids.push(...backtickIds(line.replace(/\([^)]*\)/g, '')))
  }
  return [...new Set(ids)]
}

function sectionFrom(chunk: string): GeminiPageSection {
  const codes = [
    ...new Set([
      ...labeledIds(chunk, 'Model code'),
      ...labeledIds(chunk, 'Agent code'),
    ]),
  ]
  const versions = labeledIds(chunk, 'Versions').filter(
    (id) => !codes.includes(id),
  )
  const outputVideo = parsePageOutputVideo(chunk)
  const modalities = parsePageModalities(chunk)
  return {
    ids: [...codes, ...versions],
    codes,
    versions,
    modalities,
    ...(statesDataTypes(chunk) && !modalities
      ? {
          modalitiesUnreadable: true as const,
          modalitiesCell: dataTypesCell(chunk),
        }
      : {}),
    tools: parsePageTools(chunk),
    ...(capabilitiesRow(chunk) ? { statesTools: true as const } : {}),
    ...(parsePageThinkingSupported(chunk) ? { thinking: true as const } : {}),
    ...(outputVideo ? { outputVideo } : {}),
  }
}

/**
 * One section per model-code heading. A page with no model code stays one
 * anonymous section, so a property table with no heading still parses.
 * Preamble in front of the first model code is dropped.
 */
export function parsePageSections(page: string): Array<GeminiPageSection> {
  const markdown = markdocTables(page)
  const chunks = markdown
    .split(/^(?=#{2,3} )/m)
    .filter((chunk) => /^#{2,3} /.test(chunk))
  const sections = (chunks.length > 0 ? chunks : [markdown]).map(sectionFrom)
  const named = sections.filter((section) => section.ids.length > 0)
  if (named.length > 0) return named
  const modalities = parsePageModalities(markdown)
  const tools = parsePageTools(markdown)
  const statesTools = capabilitiesRow(markdown) !== undefined
  const unreadable = statesDataTypes(markdown) && !modalities
  return modalities || statesTools || unreadable
    ? [
        {
          ids: [],
          codes: [],
          versions: [],
          modalities,
          ...(unreadable
            ? {
                modalitiesUnreadable: true as const,
                modalitiesCell: dataTypesCell(markdown),
              }
            : {}),
          tools,
          ...(statesTools ? { statesTools: true as const } : {}),
        },
      ]
    : []
}

/** Longest family `rawId` is, or extends with a version suffix. */
export function familyOf(
  rawId: string,
  families: Iterable<string>,
): string | null {
  let best: string | null = null
  for (const family of families) {
    const exact = rawId === family
    const extends_ =
      rawId.startsWith(`${family}-`) &&
      /^(preview|latest|exp|\d)/.test(rawId.slice(family.length + 1))
    if ((exact || extends_) && (!best || family.length > best.length)) {
      best = family
    }
  }
  return best
}

type GeminiFeatures = Pick<ModelInfo, 'absent'> & {
  capabilities?: Array<string>
  reasoning: ModelReasoning | null
  budget: GeminiBudgetBody | null
  serverTools: Array<string> | null
  modalities: { input: Array<string>; output: Array<string> } | null
  /** The model page states an output video limit: a video model. */
  outputVideo?: GeminiOutputVideo
  /**
   * The models index or this id's page was not read. A data-types cell that
   * does not parse is not this: the page was read (#839).
   */
  pageUnread?: true
  factSources: ModelFactSources
}

interface LoadedPage {
  url: string
  sections: Array<GeminiPageSection>
  reasoning: ModelReasoning | null
  hash: string
  guide: string | null
}

interface BoundSection {
  modalities: GeminiPageSection['modalities']
  modalitiesUnreadable?: true
  outputVideo?: GeminiOutputVideo
  tools: Array<string>
  statesTools?: true
  reasoning: ModelReasoning | null
  thinking: boolean
  sourceUrl: string
  hash: string
}

function pageUrl(url: string): string {
  return `${url.replace(/\.md$/, '')}.md`
}

function docMatches(rawId: string, doc: GeminiIndexDoc): boolean {
  if (doc.ids.includes(rawId)) return true
  const slug = modelSlug(doc.url)
  return slug !== null && familyOf(rawId, [slug]) === slug
}

const MODEL_INDEX = z.array(
  z.object({ url: z.string(), ids: z.array(z.string()) }),
)

const THINKING_PAGE = z.object({
  reasoning: z.record(z.string(), modelReasoningSchema),
  budgets: z.record(
    z.string(),
    z.object({ on: z.number(), off: z.number().nullable() }),
  ),
  hash: z.string(),
})

const MODEL_PAGE = z.object({
  url: z.string(),
  sections: z.array(
    z.object({
      ids: z.array(z.string()),
      codes: z.array(z.string()),
      versions: z.array(z.string()),
      modalities: z
        .object({ input: z.array(z.string()), output: z.array(z.string()) })
        .nullable(),
      modalitiesUnreadable: z.literal(true).optional(),
      modalitiesCell: z.string().optional(),
      tools: z.array(z.string()),
      statesTools: z.literal(true).optional(),
      thinking: z.literal(true).optional(),
      outputVideo: z
        .union([
          z.object({ minSeconds: z.number(), maxSeconds: z.number() }),
          z.object({
            stream: z.object({
              width: z.number(),
              height: z.number(),
              fps: z.number(),
              tokensPerFrame: z.number(),
              tokensPerSecond: z.number(),
            }),
          }),
        ])
        .optional(),
    }),
  ),
  reasoning: modelReasoningSchema.nullable(),
  hash: z.string(),
  guide: z.string().nullable(),
})

const GUIDE_TOOLS = z.object({
  tools: z.array(z.string()),
  hash: z.string(),
})

/**
 * Why no loaded page stated modalities, for the throw below: how many pages
 * had no section, how many had a Supported data types cell the parser does
 * not read, and the first page with what it showed: an unread cell, else a
 * page with sections. The throw is all the
 * monitor sees, so it names the page and cell to read next.
 */
export function modalitiesMissReport(
  loaded: ReadonlyArray<{
    url: string
    sections: ReadonlyArray<
      Pick<GeminiPageSection, 'modalitiesUnreadable' | 'modalitiesCell'>
    >
  }>,
): string {
  const unread = loaded.filter((page) =>
    page.sections.some((section) => section.modalitiesUnreadable),
  )
  const empty = loaded.filter((page) => page.sections.length === 0).length
  // A page with sections says more than an empty one (an unindexed 404).
  const first =
    unread[0] ?? loaded.find((page) => page.sections.length > 0) ?? loaded[0]
  const cell = first?.sections.find(
    (section) => section.modalitiesUnreadable,
  )?.modalitiesCell
  const shown =
    cell === undefined
      ? 'no Supported data types row'
      : `Supported data types "${cell.slice(0, 80)}"`
  return `${String(empty)} with no section, ${String(unread.length)} with an unread data types cell; first: ${first?.url ?? 'none'}: ${shown}`
}

/**
 * Reasoning, server tools and modalities per listed id, with provenance.
 * A model page that fails to load is that family's alone: its rows keep the
 * stored tools and modalities (`absent`) and the failure is in
 * `docsFailures`. The models index and the thinking page are the same kind
 * of load: a throw is counted and the facts they feed stay `unavailable`,
 * so one reshaped docs host does not drop the listing (#567). Reasoning
 * the thinking table does not name is kept the same way, so a stored
 * page-derived object survives a blip.
 */
export async function geminiModelFeatures(
  rawIds: Array<string>,
  kv?: KVNamespace,
): Promise<{
  features: (rawId: string, thinking: boolean | undefined) => GeminiFeatures
  docsFailures: DocsFailures
  /** False when the thinking page failed. The request map stays stored. */
  thinkingLoaded: boolean
}> {
  const run = docsRun()
  const [index, thinking, nativeAudio] = await Promise.all([
    tryDocs(run, GEMINI_MODELS_INDEX_URL, (cached) =>
      cached(
        kv,
        GEMINI_MODELS_INDEX_URL,
        async () => {
          const parsed = parseModelIndexDocs(
            await fetchText(GEMINI_MODELS_INDEX_URL),
          )
          if (!parsed.some((doc) => modelSlug(doc.url))) {
            throw new Error('gemini models index: 0 slugs')
          }
          return parsed
        },
        MODEL_INDEX,
      ),
    ),
    tryDocs(run, GEMINI_THINKING_URL, (cached) =>
      cached(
        kv,
        GEMINI_THINKING_URL,
        async () => {
          const markdown = await fetchText(GEMINI_THINKING_URL)
          const parsed = parseThinkingPage(markdown)
          assertParsed(parsed, 'gemini thinking page')
          return {
            reasoning: Object.fromEntries(parsed),
            budgets: Object.fromEntries(parseThinkingBudgets(markdown)),
            hash: await sha256Text(markdown),
          }
        },
        THINKING_PAGE,
      ),
    ),
    tryDocs(run, GEMINI_LIVE_GUIDE_URL, (cached) =>
      geminiNativeAudioThinking(rawIds, kv, cached),
    ),
  ])
  // Null is also "no native audio id listed"; only a listed one can fail.
  const nativeAudioFailed =
    nativeAudio === null && rawIds.some((id) => id.includes('native-audio'))
  const indexDocs = index ?? []
  const thinkingDoc = thinking ?? {
    reasoning: {},
    budgets: {},
    hash: '',
  }
  const slugs = indexDocs.flatMap((doc) => {
    const slug = modelSlug(doc.url)
    return slug ? [slug] : []
  })
  // Google serves some model pages the index does not link (gemini-3.5-flash,
  // #409). A listed id no index page covers is looked up at its own
  // `/models/{id}` path. A 404 there is no page. Such a page names no ids
  // for the index. A family page repeats its siblings' tables; those bind only
  // where no other page states the sibling (`sibling` placements).
  const unindexed: Array<GeminiIndexDoc> = rawIds
    .filter(
      (id) =>
        /^[a-z0-9][a-z0-9.-]*$/.test(id) &&
        !indexDocs.some((doc) => docMatches(id, doc)),
    )
    .map((id) => ({ url: `${GEMINI_MODEL_PAGE_BASE}${id}`, ids: [] }))
  // No index: the per-id URLs are a guess, and a 404 there would write
  // null modalities. Keep the stored page facts instead of fetching.
  const docs = index ? [...index, ...unindexed] : []
  const needed = index
    ? [
        ...index.filter((doc) => rawIds.some((id) => docMatches(id, doc))),
        ...unindexed,
      ]
    : []
  const pages = await mapConcurrent(needed, 8, (doc) => {
    const url = pageUrl(doc.url)
    const optional = unindexed.includes(doc)
    return tryDocs(run, url, (cached) =>
      cached(
        kv,
        url,
        async () => {
          const markdown = optional
            ? ((await fetchOptional(url)) ?? '')
            : await fetchText(url)
          const sections = markdown === '' ? [] : parsePageSections(markdown)
          const named = sections.filter((section) => section.ids.length > 0)
          return {
            url,
            sections,
            reasoning: named.length <= 1 ? parsePageThinking(markdown) : null,
            hash: await sha256Text(markdown),
            guide: parsePageGuide(markdown),
          }
        },
        MODEL_PAGE,
      ),
    )
  })
  const loaded = pages.flatMap((page) => (page ? [page] : []))
  // Every page read and none states modalities is a reshaped site, not a
  // catalog without media. Throwing keeps the stored column.
  if (
    loaded.length > 0 &&
    !loaded.some((page) => page.sections.some((section) => section.modalities))
  ) {
    throw new Error(
      `gemini model pages: 0 of ${String(loaded.length)} state modalities; ${modalitiesMissReport(loaded)}`,
    )
  }
  // A chat cell the parser does not read keeps the stored list and is
  // reported here, so the next rewording shows up in docsFailing. An
  // embedding page ("Text embeddings") is not a chat row. A video model
  // states its output-video limit on the same section and is not one either.
  for (const page of loaded) {
    for (const section of page.sections) {
      if (!section.modalitiesUnreadable || section.outputVideo) continue
      const cell = section.modalitiesCell ?? ''
      if (embeddingDataTypes(cell)) continue
      run.failed++
      if (run.first.length < 5) {
        run.first.push({
          source: page.url,
          error: `unreadable Supported data types: ${cell.slice(0, 80)}`,
          elapsedMs: 0,
        })
      }
    }
  }
  // A page with no Capabilities row states tools only through the guide it
  // links (#707). Each guide loads once, under its own cache key.
  const guideOf = new Map(
    loaded.flatMap((page) =>
      page.guide && !page.sections.some((section) => section.statesTools)
        ? [[page.url, page.guide] as const]
        : [],
    ),
  )
  const guides = new Map(
    await Promise.all(
      [...new Set(guideOf.values())].map(
        async (url) =>
          [
            url,
            await tryDocs(run, url, (cached) =>
              cached(
                kv,
                url,
                async () => {
                  const markdown = await fetchText(url)
                  return {
                    tools: parseGuideTools(markdown),
                    hash: await sha256Text(markdown),
                  }
                },
                GUIDE_TOOLS,
              ),
            ),
          ] as const,
      ),
    ),
  )
  const byId = new Map<string, BoundSection>()
  const bySlug = new Map<string, BoundSection>()
  const loadedUrls = new Set(loaded.map((page) => page.url))
  const placements = loaded.flatMap((page) =>
    pagePlacements(page, indexDocs, bySlug),
  )
  for (const kind of ['code', 'version', 'index', 'sibling'] as const) {
    for (const place of placements) {
      if (place.kind !== kind) continue
      const prev = byId.get(place.id)
      byId.set(
        place.id,
        prev ? chooseBound(place.id, prev, place.bound, kind) : place.bound,
      )
    }
  }
  const lookup = (rawId: string): BoundSection | undefined => {
    const exact = byId.get(rawId)
    if (exact) return exact
    const fromId = familyOf(rawId, byId.keys())
    if (fromId) {
      const bound = byId.get(fromId)
      if (bound) return bound
    }
    const slug = familyOf(rawId, slugs)
    return slug ? bySlug.get(slug) : undefined
  }
  const keepFailedDocs = (
    rawId: string,
    result: GeminiFeatures,
    modelThinks: boolean | undefined,
  ): GeminiFeatures => {
    const facts: Array<ModelFact> = []
    if (!index) facts.push('serverTools', 'modalities')
    // The thinking page (or, for a native audio id, the live guide) failed
    // and no model page stated a replacement. `false` from the listing is
    // the API saying this model does not think.
    const sourceFailed =
      !thinking || (nativeAudioFailed && rawId.includes('native-audio'))
    if (
      sourceFailed &&
      modelThinks !== false &&
      result.reasoning == null &&
      result.absent?.reasoning !== 'unavailable'
    ) {
      facts.push('reasoning')
    }
    if (facts.length === 0) return result
    return {
      ...result,
      ...(!index
        ? { serverTools: null, modalities: null, pageUnread: true as const }
        : {}),
      absent: { ...result.absent, ...unavailable(...facts).absent },
    }
  }
  const features = (
    rawId: string,
    modelThinks: boolean | undefined,
  ): GeminiFeatures =>
    keepFailedDocs(rawId, readFeatures(rawId, modelThinks), modelThinks)
  const readFeatures = (
    rawId: string,
    modelThinks: boolean | undefined,
  ): GeminiFeatures => {
    const factSources: ModelFactSources = {}
    const budgetId = familyOf(rawId, Object.keys(thinkingDoc.budgets))
    const budget =
      modelThinks !== false && budgetId
        ? (thinkingDoc.budgets[budgetId] ?? null)
        : null
    const bound = lookup(rawId)
    const documentedThinking =
      modelThinks !== false &&
      (bound?.thinking === true || bound?.reasoning != null)
    const thinks = modelThinks === true || documentedThinking
    const family = thinks
      ? familyOf(rawId, Object.keys(thinkingDoc.reasoning))
      : null
    let reasoning = family ? (thinkingDoc.reasoning[family] ?? null) : null
    if (reasoning && family && thinking) {
      factSources.reasoning = {
        derivation: 'docs-derived',
        sourceUrl: GEMINI_THINKING_URL,
        sourceHash: thinking.hash,
        path: family,
      }
    }
    if (nativeAudio?.rawId === rawId && modelThinks !== false) {
      reasoning = nativeAudio.reasoning
      factSources.reasoning = {
        derivation: 'docs-derived',
        sourceUrl: GEMINI_LIVE_GUIDE_URL,
        sourceHash: nativeAudio.hash,
        path: 'Model comparison; Thinking; exact native audio model',
      }
    }
    const failed = docs
      .filter((doc) => docMatches(rawId, doc))
      .some((doc) => !loadedUrls.has(pageUrl(doc.url)))
    if (failed) {
      const absentFacts: Array<ModelFact> = ['serverTools', 'modalities']
      if (modelThinks !== false && !reasoning) absentFacts.push('reasoning')
      return {
        reasoning,
        budget,
        serverTools: null,
        modalities: null,
        factSources,
        pageUnread: true,
        ...unavailable(...absentFacts),
      }
    }
    if (!reasoning && thinks && !family && bound?.reasoning) {
      reasoning = bound.reasoning
      factSources.reasoning = {
        derivation: 'docs-derived',
        sourceUrl: bound.sourceUrl,
        sourceHash: bound.hash,
        path: 'thinking level',
      }
    } else if (thinking && thinks && !reasoning) {
      factSources.reasoning = {
        derivation: 'docs-derived',
        sourceUrl: GEMINI_THINKING_URL,
        sourceHash: thinking.hash,
        path: 'silent',
      }
    }
    if (!bound) {
      return {
        reasoning,
        budget,
        serverTools: null,
        modalities: null,
        factSources,
      }
    }
    const source = (path: string): FactSource => ({
      derivation: 'docs-derived',
      sourceUrl: bound.sourceUrl,
      sourceHash: bound.hash,
      path,
    })
    if (bound.modalities) {
      factSources.modalities = source(
        bound.modalities.output.length === 0
          ? 'Supported data types; Output is calibrated probabilities, no medium'
          : 'Supported data types',
      )
    }
    // Silent only on a Capabilities row that marks no tool Supported. A page
    // with no Capabilities row states tools only through its linked guide's
    // Supported tools table; a guide with none states nothing.
    let tools = bound.tools
    const guideUrl = guideOf.get(bound.sourceUrl)
    const guide = guideUrl ? guides.get(guideUrl) : undefined
    if (bound.tools.length > 0) {
      factSources.serverTools = Object.fromEntries(
        bound.tools.map((tool) => [tool, source('Capabilities')]),
      )
    } else if (bound.statesTools) {
      factSources.serverTools = serverToolsSilent(bound.sourceUrl)
    } else if (guideUrl && guide && guide.tools.length > 0) {
      tools = guide.tools
      factSources.serverTools = Object.fromEntries(
        guide.tools.map((tool) => [
          tool,
          {
            derivation: 'docs-derived' as const,
            sourceUrl: guideUrl,
            sourceHash: guide.hash,
            path: `Supported tools; linked from ${bound.sourceUrl}`,
          },
        ]),
      )
    }
    const guideFailed = guideUrl !== undefined && guide === null
    const absent = {
      ...(guideFailed ? { serverTools: 'unavailable' as const } : {}),
      // A row that had modalities must not be nulled by a cell the parser
      // no longer reads (#839). `unavailable` keeps the stored value. A
      // chat cell is also a docs failure, recorded above.
      ...(!bound.modalities && bound.modalitiesUnreadable
        ? { modalities: 'unavailable' as const }
        : {}),
    }
    return {
      ...(Object.keys(absent).length > 0 ? { absent } : {}),
      reasoning,
      budget,
      serverTools: tools.length > 0 ? tools : null,
      modalities: bound.modalities,
      ...(bound.outputVideo ? { outputVideo: bound.outputVideo } : {}),
      ...(documentedThinking ? { capabilities: ['reasoning'] } : {}),
      factSources: {
        ...factSources,
        ...(documentedThinking
          ? {
              capabilities: {
                reasoning: source(
                  bound.thinking ? 'Capabilities.Thinking' : 'thinking level',
                ),
              },
            }
          : {}),
      },
    }
  }
  return {
    features,
    docsFailures: docsReport(run),
    thinkingLoaded: thinking !== null,
  }
}

interface Placement {
  id: string
  kind: 'code' | 'version' | 'index' | 'sibling'
  bound: BoundSection
}

/**
 * A dedicated `/models/{id}` page wins over another page that repeats the
 * id. Two model codes and no dedicated page is a real conflict. A version
 * row, or a sibling table a looked-up page repeats, keeps the earlier page.
 */
function chooseBound(
  id: string,
  prev: BoundSection,
  next: BoundSection,
  kind: Placement['kind'],
): BoundSection {
  if (prev.sourceUrl === next.sourceUrl) return prev
  const prevExact = modelSlug(prev.sourceUrl) === id
  const nextExact = modelSlug(next.sourceUrl) === id
  if (nextExact && !prevExact) return next
  if (prevExact && !nextExact) return prev
  if (kind === 'code') {
    throw new Error(`gemini model pages: ${id} is documented twice`)
  }
  return prev
}

function pagePlacements(
  page: LoadedPage,
  index: Array<GeminiIndexDoc>,
  bySlug: Map<string, BoundSection>,
): Array<Placement> {
  const doc = index.find((item) => pageUrl(item.url) === page.url)
  const slug = modelSlug(page.url)
  const placements = sectionPlacements(page, doc, slug, bySlug)
  if (doc || !slug) return placements
  // A page the index does not link was looked up for its own id. Another
  // model's table on it is a repeat, outranked by any page that states it.
  return placements.map((place) =>
    familyOf(place.id, [slug]) === slug ||
    familyOf(slug, [place.id]) === place.id
      ? place
      : { ...place, kind: 'sibling' as const },
  )
}

function sectionPlacements(
  page: LoadedPage,
  doc: GeminiIndexDoc | undefined,
  slug: string | null,
  bySlug: Map<string, BoundSection>,
): Array<Placement> {
  const named = page.sections.filter((section) => section.ids.length > 0)
  const out: Array<Placement> = []
  const add = (
    ids: Array<string>,
    kind: Placement['kind'],
    bound: BoundSection,
  ) => {
    for (const id of ids) out.push({ id, kind, bound })
  }
  if (named.length === 1 && named[0]) {
    const bound: BoundSection = {
      modalities: named[0].modalities,
      modalitiesUnreadable: named[0].modalitiesUnreadable,
      outputVideo: named[0].outputVideo,
      tools: named[0].tools,
      statesTools: named[0].statesTools,
      reasoning: page.reasoning,
      thinking: page.sections.some((section) => section.thinking === true),
      sourceUrl: page.url,
      hash: page.hash,
    }
    add(named[0].codes, 'code', bound)
    add(named[0].versions, 'version', bound)
    if (slug) bySlug.set(slug, bound)
    add(
      (doc?.ids ?? []).filter((id) => !named[0]?.ids.includes(id)),
      'index',
      bound,
    )
    return out
  }
  if (named.length === 0 && page.sections[0]) {
    const bound: BoundSection = {
      modalities: page.sections[0].modalities,
      modalitiesUnreadable: page.sections[0].modalitiesUnreadable,
      outputVideo: page.sections[0].outputVideo,
      tools: page.sections[0].tools,
      statesTools: page.sections[0].statesTools,
      reasoning: page.reasoning,
      thinking: page.sections.some((section) => section.thinking === true),
      sourceUrl: page.url,
      hash: page.hash,
    }
    if (slug) bySlug.set(slug, bound)
    add(doc?.ids ?? [], 'index', bound)
    return out
  }
  for (const section of named) {
    const bound: BoundSection = {
      modalities: section.modalities,
      modalitiesUnreadable: section.modalitiesUnreadable,
      outputVideo: section.outputVideo,
      tools: section.tools,
      statesTools: section.statesTools,
      reasoning: null,
      thinking: section.thinking === true,
      sourceUrl: page.url,
      hash: page.hash,
    }
    add(section.codes, 'code', bound)
    add(section.versions, 'version', bound)
  }
  return out
}
