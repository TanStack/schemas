/**
 * MiniMax chat facts from platform.minimax.io. The Anthropic SDK page has
 * the context-window, thinking, and content-type tables. The chat spec
 * states the output cap. The pricing overview page has the token prices,
 * USD per 1M tokens. A parse that finds no rows throws.
 *
 * The pricing section is read from the HTML page's compiled MDX
 * (`minimax-pricing-mdx.ts`): the `.md` export (#379) and, since
 * 2026-10-21, `llms-full.txt` (#399) render `<Tab>` titles as bold lines,
 * which leaves no tab boundary to tell the tiers apart.
 *
 * The China platform (platform.minimaxi.com) publishes the same pages in
 * Chinese: `MINIMAX_CN` holds its URLs and wording. Its prices are yuan
 * per 1M tokens, stored as CNY cards.
 */
import { z } from 'zod'

import { compileTokenCard } from '@modelschemas/rate-card'
import type { TokenRateTier } from '@modelschemas/rate-card'

import { tagDocsFacts } from './fact-sources.ts'
import {
  assertParsed,
  cachedDocs,
  markdownSection,
  markdownTableRows,
  tokenCount,
} from './model-facts.ts'
import type { ModelFacts } from './model-facts.ts'
import { minimaxPricingSection } from './minimax-pricing-mdx.ts'
import { MODEL_INFO } from './model-info-shape.ts'
import { sha256Text } from './types.ts'
import type { ModelReasoning } from './types.ts'

const DOCS = 'https://platform.minimax.io/docs'
export const MINIMAX_SDK_URL = `${DOCS}/api-reference/text-anthropic-api.md`
export const MINIMAX_PRICING_URL = `${DOCS}/pricing/overview`
export const MINIMAX_CHAT_SPEC_URL = `${DOCS}/api-reference/text/api/openapi-chat-openai.json`
export const MINIMAX_MESSAGES_SPEC_URL = `${DOCS}/api-reference/text/api/openapi-chat-anthropic.json`

const ID_PREFIX = 'MiniMax-'

/** One platform's page URLs and the wording its tables and spec use. */
export interface MinimaxPlatform {
  /** Names the platform in a zero-row parse error. */
  label: string
  /** Hosts allowed to answer a page fetch, redirects included. */
  hosts: Array<string>
  sdkUrl: string
  chatSpecUrl: string
  /** The pricing overview HTML page, whose compiled MDX holds the prices. */
  pricingUrl: string
  /** ISO-4217 code of the pricing page's amounts; absent for USD. */
  currency?: string
  /** `## <heading>` of the token-price tables. */
  priceSection: string
  /** Title of the standard-tier `<Tab>`; every other tab is dropped. */
  standardTab: string
  /**
   * `### <title>` sub-headings of the price section whose tables are
   * standard prices (since 2026-12 the current models' table sits under
   * `### Official Models`, outside any tab). Any other heading refuses
   * the section.
   */
  standardHeadings: Array<string>
  /**
   * Title of the only `<Accordion>` whose rows are standard prices. One
   * with any other title is ignored when it holds no price row, and
   * refuses the section when it does.
   */
  legacyAccordion: string
  /** First header cell of a price table. */
  modelHeader: string
  /** Price-table header cell → the usage lever it prices. */
  priceLevers: Record<string, string>
  /** A billed price cell, whole: group 1 is the amount per 1M tokens. */
  price: RegExp
  /** The badge that makes a struck price the standing one. */
  permanent: RegExp
  /** A model cell's tier bound: group 1 is `≤` or `>`, group 2 the count. */
  inputBound: RegExp
  /** Header of the context-window column. */
  contextWindow: string
  /**
   * `Messages Field Support` status: every model. `Supported` since
   * 2026-12; `Fully supported` on the page fetched before that.
   */
  allModels: RegExp
  /**
   * Status naming the only models that take the type: group 1 is the
   * `M3.1-Flash-Preview / M3` list and nothing else may follow it.
   */
  onlyModels: RegExp
  /**
   * `type="video"` and the like as `Partial support`, with the models
   * that lack it named in the description: `(not supported on `X`)`.
   * Group 1 of `except` is that backtick list. Absent: a partial status
   * refuses the table.
   */
  partialSupport?: { status: RegExp; except: RegExp }
  /**
   * The HTML `Thinking Control` table (2026-12): one column per
   * `thinking` value and the default effort. Absent: only the markdown
   * table is read.
   */
  thinkingTable?: MinimaxThinkingTable
  /** `Thinking Control` cells, each anchored to the end of the cell. */
  thinkingOn: RegExp
  cannotDisable: RegExp
  thinkingOff: RegExp
  /** Group 1 is the effort list in the `output_config.effort` row. */
  efforts: RegExp
  /** Splits the `max_completion_tokens` description into clauses. */
  clause: RegExp
  /** Group 1 is a clause's maximum, a plain token count. */
  maximum: RegExp
  otherModels: RegExp
}

/** Headers and cells of the HTML `Thinking Control` table. */
export interface MinimaxThinkingTable {
  adaptiveHeader: string
  disabledHeader: string
  effortHeader: string
  noneHeader: string
  /** The `adaptive` cell of a model that takes adaptive thinking. */
  on: RegExp
  /** The `disabled` cell: thinking cannot be turned off. */
  cannotDisable: RegExp
  /** The `disabled` cell: `disabled` turns thinking off. */
  disables: RegExp
  /** An `effort: "none"` cell that refuses `none`. */
  noneRefused: RegExp
}

export const MINIMAX: MinimaxPlatform = {
  label: 'minimax',
  hosts: ['platform.minimax.io'],
  sdkUrl: MINIMAX_SDK_URL,
  chatSpecUrl: MINIMAX_CHAT_SPEC_URL,
  pricingUrl: MINIMAX_PRICING_URL,
  priceSection: 'LLM',
  standardTab: 'Standard',
  standardHeadings: ['Official Models', 'Third-Party Models'],
  legacyAccordion: 'Legacy Models',
  modelHeader: '**Model**',
  // The header carries the unit, so a reworded unit prices nothing.
  priceLevers: {
    '**Input**<br />$ / M tokens': 'input_tokens',
    '**Output**<br />$ / M tokens': 'output_tokens',
    '**Prompt caching Read**<br />$ / M tokens': 'cache_read_tokens',
    '**Prompt caching Write**<br />$ / M tokens': 'cache_write_tokens',
  },
  price: /^\$(\d+(?:\.\d+)?)$/,
  permanent: /<span[^>]*>\s*Permanent\b/,
  inputBound: /([≤>])\s*([\d.]+[kKmM]?) input tokens/,
  contextWindow: 'Context Window',
  allModels: /^(?:fully )?supported$/i,
  onlyModels: /^(M\d[\w.-]*(?:\s*\/\s*M\d[\w.-]*)*) only$/i,
  partialSupport: {
    status: /^partial support$/i,
    except: /\(not supported on (`[^`]+`(?:(?:, |,? and )`[^`]+`)*)\)$/,
  },
  thinkingTable: {
    adaptiveHeader: '`adaptive` / `enabled`',
    disabledHeader: '`disabled`',
    effortHeader: 'Default `effort`',
    noneHeader: '`effort: "none"`',
    on: /^Thinking on \(`adaptive`(?: \/ `enabled`)?\)$/,
    cannotDisable: /^Not supported$/,
    disables: /^Disables thinking$/,
    noneRefused: /^Not supported$/,
  },
  thinkingOn: /^thinking on$/i,
  cannotDisable: /(?:^|[—;,] )thinking (?:cannot be disabled|remains on)$/i,
  thinkingOff: /^thinking stays off$/i,
  efforts: /accepts ([^;.•]+)/i,
  clause: /;|\.\s/,
  maximum: /(?:the maximum is|maximum) ([\d,]+)/i,
  otherModels: /other models/i,
}

const DOCS_CN = 'https://platform.minimaxi.com/docs'
export const MINIMAX_CN_MESSAGES_SPEC_URL = `${DOCS_CN}/api-reference/text/api/openapi-chat-anthropic.json`

export const MINIMAX_CN: MinimaxPlatform = {
  label: 'minimax-cn',
  // platform.minimaxi.com answers 302 to the same path on platform.minimax.cn.
  hosts: ['platform.minimaxi.com', 'platform.minimax.cn'],
  sdkUrl: `${DOCS_CN}/api-reference/text-anthropic-api.md`,
  chatSpecUrl: `${DOCS_CN}/api-reference/text/api/openapi-chat-openai.json`,
  pricingUrl: `${DOCS_CN}/pricing/overview`,
  currency: 'CNY',
  priceSection: '语言模型',
  standardTab: '标准',
  standardHeadings: [],
  legacyAccordion: '历史模型',
  modelHeader: '**模型**',
  // The header carries the unit, so a reworded unit prices nothing.
  priceLevers: {
    '**输入价格**<br /> 元/百万 tokens': 'input_tokens',
    '**输出价格**<br /> 元/百万 tokens': 'output_tokens',
    '**缓存读取**<br /> 元/百万 tokens': 'cache_read_tokens',
    '**缓存写入**<br /> 元/百万 tokens': 'cache_write_tokens',
  },
  price: /^(\d+(?:\.\d+)?)$/,
  permanent: /<span[^>]*>\s*永久/,
  inputBound: /([≤>])\s*([\d.]+[kKmM]?) 输入 tokens/,
  contextWindow: '上下文窗口',
  allModels: /^(?:完全)?支持$/,
  onlyModels: /^仅\s*(M\d[\w.-]*(?:\s*\/\s*M\d[\w.-]*)*)$/,
  thinkingOn: /^开启 thinking$/,
  cannotDisable: /(?:^|，)thinking (?:无法关闭|仍保持开启)$/,
  thinkingOff: /^保持 thinking 关闭$/,
  efforts: /可取([^；。•]+)/,
  clause: /；|。/,
  // `推荐值上限为` is a cap on the recommended value, not on output.
  maximum: /(?<!推荐值)上限为\s*([\d,]+)/,
  otherModels: /其他模型/,
}

/**
 * The pages indent what sits inside a `<section>` or `<Accordion>` (the
 * legacy models' table), and `markdownTableRows` reads only lines that
 * start with `|`: every page parser reads the page dedented.
 */
function dedent(markdown: string): string {
  return markdown
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
}

/** A cell's text: a hard break (`\\` at a line end) and runs of space as one space. */
function cellText(html: string): string {
  return html
    .replace(/\\\s*\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Every `<table>` as `| a | b |` rows, one line per `<tr>`, so
 * `markdownTableRows` reads it. Since 2026-12 the SDK page writes its
 * model and thinking tables in HTML. A self-closing cell
 * (`<td colSpan="5" />`) is one empty cell; a `|` in a cell reads as `/`.
 */
export function htmlTables(markdown: string): string {
  return markdown.replace(
    /<table>([\s\S]*?)<\/table>/g,
    (_whole, body: string) =>
      [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
        .map(([, row = '']) => {
          const cells = [
            ...row.matchAll(/<t([hd])\b[^>]*?(?:\/>|>([\s\S]*?)<\/t\1>)/g),
          ].map((cell) => cellText(cell[2] ?? '').replace(/\|/g, '/'))
          return `| ${cells.join(' | ')} |`
        })
        .join('\n'),
  )
}

/** The table rows of an SDK page, markdown or HTML. */
function sdkRows(markdown: string): Array<Array<string>> {
  return markdownTableRows(htmlTables(dedent(markdown)))
}

/** `MiniMax-M3` must not match inside `MiniMax-M3.1-Flash-Preview`. */
function names(text: string, id: string): boolean {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![\\w.-])${escaped}(?![\\w-]|\\.\\w)`).test(text)
}

/** The `Model Name | Context Window` table. */
export function parseMinimaxContextWindows(
  markdown: string,
  platform: MinimaxPlatform = MINIMAX,
): Map<string, number> {
  const out = new Map<string, number>()
  let column = -1
  for (const cells of sdkRows(markdown)) {
    const header = cells.indexOf(platform.contextWindow)
    if (header >= 0) {
      column = header
      continue
    }
    const id = (cells[0] ?? '').replace(/<[^>]+>/g, '').trim()
    const window = cells[column] ?? ''
    // A wire id: `MiniMax-M4`, or a third-party model (`DeepSeek-Flash`).
    // A group row (`Official Models`) has a space and no window.
    if (!WIRE_ID.test(id) || !/^[\d,]+$/.test(window)) continue
    const tokens = tokenCount(window)
    if (tokens !== null) out.set(id, tokens)
  }
  return out
}

const WIRE_ID = /^[A-Za-z][\w.-]*$/

const INPUT_TYPES = new Set(['text', 'image', 'video', 'audio'])

/**
 * The `Messages Field Support` table. A `type="image"` row is every model
 * when its status is `Supported` (or `Fully supported`), and otherwise only
 * the models the status names (`M3.1-Flash-Preview / M3 only`). Empty when
 * a status reads as neither or names a model the page does not list, so a
 * reworded row (`M2.x not supported`) cannot move a type between models.
 */
export function parseMinimaxInputModalities(
  markdown: string,
  ids: Array<string>,
  platform: MinimaxPlatform = MINIMAX,
): Map<string, Array<string>> {
  const out = new Map<string, Array<string>>()
  for (const cells of sdkRows(markdown)) {
    const type = cells[0]?.match(/^`type="(\w+)"`$/)?.[1]
    const status = cells[1] ?? ''
    if (!type || !INPUT_TYPES.has(type)) continue
    const everyModel = platform.allModels.test(status)
    const only = status.match(platform.onlyModels)?.[1]
    const partial = platform.partialSupport?.status.test(status)
      ? (cells[2] ?? '').match(platform.partialSupport.except)?.[1]
      : undefined
    if (!everyModel && only === undefined && partial === undefined) {
      return new Map()
    }
    const lacking = [...(partial ?? '').matchAll(/`([^`]+)`/g)].map(
      (match) => match[1] ?? '',
    )
    if (lacking.some((id) => !ids.includes(id))) return new Map()
    const named = everyModel
      ? ids
      : partial !== undefined
        ? ids.filter((id) => !lacking.includes(id))
        : [...(only ?? '').matchAll(/\bM\d[\w.-]*/g)].map(
            (match) => `${ID_PREFIX}${match[0]}`,
          )
    if (named.some((id) => !ids.includes(id))) return new Map()
    for (const id of named) {
      out.set(id, [...(out.get(id) ?? []), type])
    }
  }
  return out
}

/**
 * Backtick ids when the cell is only that list. Null when it is not a list
 * (`M2.x`, or prose around one id).
 */
function backtickList(cell: string): Array<string> | null {
  const listed = [...cell.matchAll(/`([^`]+)`/g)].flatMap((match) =>
    match[1] ? [match[1]] : [],
  )
  if (listed.length === 0) return null
  const rest = cell.replace(/`[^`]+`/g, '').replace(/[\s,、，]+/g, '')
  return rest === '' ? listed : null
}

/** A clause that says the model does not take `output_config.effort`. */
const EFFORT_REFUSAL = /does not support|ignores this field|不支持|会被忽略/

/**
 * The `Thinking Control` table: every model takes `thinking.type: adaptive`,
 * and the `disabled` column says whether thinking can be turned off. A cell
 * may name several backtick ids (`MiniMax-M4`, `MiniMax-M3.1-Flash`); a
 * list that names an id the page does not list is skipped. A `M2.x` row
 * covers the listed `MiniMax-M2…` ids that have no row of their own. Effort
 * names come from the `output_config.effort` row, for a model that row
 * names in a clause that does not say the field is ignored.
 */
export function parseMinimaxReasoning(
  markdown: string,
  ids: Array<string>,
  platform: MinimaxPlatform = MINIMAX,
): Map<string, ModelReasoning> {
  const out = new Map<string, ModelReasoning>()
  const families: Array<[string, ModelReasoning]> = []
  const rows = sdkRows(markdown)
  let adaptive = -1
  let disabled = -1
  for (const cells of rows) {
    if (cells.includes('`{"type": "disabled"}`')) {
      adaptive = cells.indexOf('`{"type": "adaptive"}`')
      disabled = cells.indexOf('`{"type": "disabled"}`')
      continue
    }
    if (adaptive < 0 || !platform.thinkingOn.test(cells[adaptive] ?? ''))
      continue
    const off = cells[disabled] ?? ''
    const mandatory = platform.cannotDisable.test(off)
    if (!mandatory && !platform.thinkingOff.test(off)) continue
    const reasoning: ModelReasoning = { mode: 'adaptive', mandatory }
    const model = cells[0] ?? ''
    const listed = backtickList(model)
    const family = model.match(/^(M\d+)\.x$/)?.[1]
    if (listed !== null) {
      if (listed.every((id) => ids.includes(id))) {
        for (const id of listed) out.set(id, reasoning)
      }
    } else if (family) families.push([`${ID_PREFIX}${family}`, reasoning])
  }
  for (const [prefix, reasoning] of families) {
    for (const id of ids) {
      const rest = id.startsWith(prefix) ? id.slice(prefix.length) : null
      if (rest === null || out.has(id)) continue
      if (rest === '' || /^[.-]/.test(rest)) out.set(id, reasoning)
    }
  }
  const effort = rows.find((cells) => cells[0] === '`output_config.effort`')
  const description = effort?.[2] ?? ''
  const efforts: Array<string> = []
  for (const match of (description.match(platform.efforts)?.[1] ?? '').matchAll(
    /`([a-z]+)`/g,
  )) {
    const name = match[1]
    if (name && !efforts.includes(name)) efforts.push(name)
  }
  const refused = new Set<string>()
  for (const segment of description.split('•')) {
    if (!EFFORT_REFUSAL.test(segment)) continue
    for (const id of ids) if (names(segment, id)) refused.add(id)
  }
  if (efforts.length > 0) {
    for (const [id, reasoning] of out) {
      if (names(description, id) && !refused.has(id)) {
        out.set(id, { ...reasoning, efforts })
      }
    }
  }
  if (platform.thinkingTable) {
    const levels = effortLevels(description, ids)
    const table = thinkingTableRows(rows, ids, platform.thinkingTable, levels)
    for (const [id, reasoning] of table) {
      if (!out.has(id)) out.set(id, reasoning)
    }
  }
  return out
}

interface EffortLevels {
  /** Levels every model with a default effort takes. */
  shared: Array<string>
  /** Levels a `plus … on` clause gives one listed model. */
  only: Map<string, Array<string>>
}

/**
 * The `output_config.effort` row's level list:
 * `(`low`, `medium`, …, `max`, plus `none` on `DeepSeek-Flash`)`.
 * Null when any part of the list reads otherwise or names a model the
 * page does not list.
 */
function effortLevels(
  description: string,
  ids: Array<string>,
): EffortLevels | null {
  const list = description.match(/\(([^()]+)\)/)?.[1]
  if (list === undefined) return null
  const shared: Array<string> = []
  const only = new Map<string, Array<string>>()
  for (const part of list.split(/,\s*/)) {
    const level = part.match(/^`([a-z]+)`$/)?.[1]
    const plus = part.match(/^plus `([a-z]+)` on `([^`]+)`$/)
    if (level) shared.push(level)
    else if (plus?.[1] && plus[2] && ids.includes(plus[2])) {
      only.set(plus[2], [...(only.get(plus[2]) ?? []), plus[1]])
    } else return null
  }
  return shared.length > 0 ? { shared, only } : null
}

/**
 * The HTML `Thinking Control` table. A model row whose `adaptive` cell
 * reads `Thinking on` is adaptive; its `disabled` cell says whether
 * thinking can be turned off, and a row that says neither is skipped. A
 * model whose default-effort cell is one level takes the effort list,
 * only when that list holds the default and does not offer `none` where
 * the `effort: "none"` cell refuses it or thinking cannot be turned off.
 * The model cell is a backtick list of ids the page lists, or the row is
 * skipped.
 */
function thinkingTableRows(
  rows: Array<Array<string>>,
  ids: Array<string>,
  table: MinimaxThinkingTable,
  levels: EffortLevels | null,
): Map<string, ModelReasoning> {
  const out = new Map<string, ModelReasoning>()
  let columns: Array<number> | null = null
  for (const cells of rows) {
    const header = [
      table.adaptiveHeader,
      table.disabledHeader,
      table.effortHeader,
      table.noneHeader,
    ].map((name) => cells.indexOf(name))
    if (header.every((index) => index > 0)) {
      columns = header
      continue
    }
    if (!columns) continue
    const [adaptive = -1, disabled = -1, effort = -1, none = -1] = columns
    const listed = backtickList(cells[0] ?? '')
    if (!listed || !listed.every((id) => ids.includes(id))) continue
    if (!table.on.test(cells[adaptive] ?? '')) continue
    const off = cells[disabled] ?? ''
    const mandatory = table.cannotDisable.test(off)
    if (!mandatory && !table.disables.test(off)) continue
    const fallback = (cells[effort] ?? '').match(/^`([a-z]+)`$/)?.[1]
    const noneRefused = table.noneRefused.test(cells[none] ?? '')
    for (const id of listed) {
      const efforts =
        fallback !== undefined && levels
          ? [...levels.shared, ...(levels.only.get(id) ?? [])]
          : []
      const offersNone = efforts.includes('none')
      const valid =
        fallback !== undefined &&
        efforts.includes(fallback) &&
        !(offersNone && (noneRefused || mandatory))
      out.set(id, {
        mode: 'adaptive',
        mandatory,
        ...(valid ? { efforts } : {}),
      })
    }
  }
  return out
}

/**
 * The spec's `max_completion_tokens` description: `For A and B … the
 * maximum is N; for other models … the maximum is M`, or a bullet
 * `maximum N` per named model. The `other models`
 * number goes only to ids the description never names. Empty unless every
 * id it does name got a maximum from its own clause, so a reworded clause
 * cannot hand a named model the catch-all. Also empty when one clause
 * holds two maximums or names ids beside `other models` (the clauses ran
 * together), or when a maximum carries a unit (`512K`) or a decimal.
 */
export function parseMinimaxMaxOutput(
  description: string,
  ids: Array<string>,
  platform: MinimaxPlatform = MINIMAX,
): Map<string, number> {
  const out = new Map<string, number>()
  let others: number | null = null
  for (const clause of description.split(platform.clause)) {
    const maximums = [...clause.matchAll(new RegExp(platform.maximum, 'g'))]
    const [found] = maximums
    if (!found) continue
    const after = clause.slice(found.index + found[0].length)
    if (maximums.length > 1 || /^(?:\.\d|\s*[kKmM万千亿])/.test(after)) {
      return new Map()
    }
    const tokens = tokenCount(found[1])
    if (tokens === null) continue
    const named = ids.filter((id) => names(clause, id))
    if (named.length > 0 && platform.otherModels.test(clause)) return new Map()
    for (const id of named) out.set(id, tokens)
    if (named.length === 0 && platform.otherModels.test(clause)) others = tokens
  }
  const named = ids.filter((id) => names(description, id))
  if (named.length === 0 || named.some((id) => !out.has(id))) return new Map()
  if (others !== null) {
    for (const id of ids) if (!out.has(id)) out.set(id, others)
  }
  return out
}

function maxCompletionTokensDescription(spec: unknown): string {
  let found = ''
  const walk = (node: unknown) => {
    if (found || typeof node !== 'object' || node === null) return
    const cap = (node as Record<string, unknown>).max_completion_tokens
    const description =
      typeof cap === 'object' && cap !== null
        ? (cap as Record<string, unknown>).description
        : undefined
    if (typeof description === 'string') found = description
    else for (const value of Object.values(node)) walk(value)
  }
  walk(spec)
  return found
}

/**
 * `~~$0.60~~ $0.30` → 0.30: the struck list price is not
 * billed. The caller takes a struck row only under a `Permanent` badge.
 */
function perMillion(cell: string, price: RegExp): number | null {
  const billed = cell.replace(/~~[^~]*~~/g, '').trim()
  const amount = billed.match(price)?.[1]
  return amount ? Number(amount) : null
}

/** A price row's first cell: the bold id, then any bound or badge. */
const MODEL_CELL = /^\*\*([A-Za-z0-9][\w.-]*)\*\*(.*)$/

/** A Mintlify callout: group 2 is its body, to the close or the end. */
const CALLOUT =
  /<(Note|Info|Tip|Warning|Check|Danger|Callout)\b[^>]*>([\s\S]*?)(?:<\/\1>|$)/g

export interface MinimaxRates {
  base: Record<string, number>
  tiers: Array<TokenRateTier>
}

/**
 * The `## LLM` tables, standard tier only: the `Priority` tab is dropped.
 * A `> 512k input tokens` row is a tier over the same model's base row.
 * Rates are per token, in the platform's currency.
 *
 * What it cannot attribute it refuses. Nothing is priced when a `<Tab`
 * other than the standard one survives, a tab or accordion nests another,
 * a price row sits in a callout (`<Note>`, `<Info>`, …), or the section
 * holds a heading of its own: markdown, `<h1>`–`<h6>`, or a line that is
 * bold text alone (`**Batch API**`). The platform's `standardHeadings`
 * are the only `###` headings read as part of the standard tier. A model gets no price when a
 * row of its has text beside the id that is not a bound or the permanent
 * badge, a price cell that does not read, a second base row, or a
 * repeated tier threshold.
 */
export function parseMinimaxPricing(
  markdown: string,
  platform: MinimaxPlatform = MINIMAX,
): Map<string, MinimaxRates> {
  // MDX text nests each `## ` section in a `<section>` element, which
  // closes the section even when the next heading is not `## `.
  // `minimaxPricingSection` output already ends where the section does.
  const tabbed = markdownSection(dedent(markdown), platform.priceSection)
    .replace(/<\/section>[\s\S]*/i, '')
    .replace(
      new RegExp(
        `<Tab title="(?!${platform.standardTab}")[^"]*">[\\s\\S]*?</Tab>`,
        'g',
      ),
      '',
    )
  const out = new Map<string, MinimaxRates>()
  // A tab the strip did not recognise, or a sub-heading, may hold another
  // tier's table under the same headers. A tab nested in a dropped one
  // ends the strip early and leaves a `</Tab>` with no standard opening.
  const standard = `<Tab title="${platform.standardTab}">`
  const content = tabbed
    .slice(tabbed.indexOf('\n'))
    .split('\n')
    .filter(
      (line) =>
        !line.startsWith('### ') ||
        !platform.standardHeadings.includes(line.slice(4)),
    )
    .join('\n')
  if (
    /<Tab(?!s>)/.test(tabbed.replaceAll(standard, '')) ||
    tabbed.split(standard).length !== tabbed.split('</Tab>').length ||
    /^#{1,6} /m.test(content) ||
    /^\*\*[^*\n]+\*\*:?$/m.test(content) ||
    /<h[1-6]\b/i.test(tabbed)
  ) {
    return out
  }
  // So may an accordion that is not the legacy models, or a callout. One
  // with no price row (a FAQ, a note) is dropped; one with a price row
  // cannot be attributed. A nested accordion ends the match early, so the
  // outer body holds the inner opening and its own `</Accordion>` is left.
  const priceRow = (cells: Array<string>) =>
    cells[0] === platform.modelHeader || MODEL_CELL.test(cells[0] ?? '')
  const foreign: Array<string> = []
  const section = tabbed.replace(
    /<Accordion\b([^>]*)>([\s\S]*?)<\/Accordion>/g,
    (whole, attributes: string, body: string) => {
      const title = /\btitle="([^"]*)"/.exec(attributes)?.[1]
      if (/<Accordion\b/.test(body)) foreign.push(whole)
      if (title === platform.legacyAccordion) return whole
      if (markdownTableRows(body).some(priceRow)) foreign.push(whole)
      return ''
    },
  )
  for (const [, , body = ''] of section.matchAll(CALLOUT)) {
    if (markdownTableRows(body).some(priceRow)) return out
  }
  // An accordion the section cut left open was never checked at all.
  const unclosed = section.replace(
    /<Accordion\b[^>]*>[\s\S]*?<\/Accordion>/g,
    '',
  )
  if (foreign.length > 0 || /<\/?Accordion\b/.test(unclosed)) return out
  const refused = new Set<string>()
  const based = new Set<string>()
  /** A base row's `≤ N` bound; the first tier must start at the same N. */
  const baseBound = new Map<string, number | null>()
  let header: Array<string> = []
  for (const cells of markdownTableRows(section)) {
    if (cells[0] === platform.modelHeader) {
      header = cells
      continue
    }
    const model = cells[0]?.match(MODEL_CELL)
    const id = model?.[1]
    if (!id) continue
    // A struck price without a `Permanent` badge may be a promotion that
    // ends: the model gets no card.
    const struck = cells.some((cell) => cell.includes('~~'))
    if (struck && !platform.permanent.test(model[2] ?? '')) {
      refused.add(id)
      continue
    }
    const rates: Record<string, number> = {}
    // Every column beside the model is a price this must read: an unknown
    // header or a cell that does not parse refuses the model, so a lever
    // is never dropped from a card that still prices the rest.
    let unread = cells.length !== header.length
    header.slice(1).forEach((name, index) => {
      const lever = platform.priceLevers[name]
      const amount = lever
        ? perMillion(cells[index + 1] ?? '', platform.price)
        : null
      if (lever && amount !== null) rates[lever] = amount / 1e6
      else unread = true
    })
    const bound = model[2]?.match(platform.inputBound)
    const above = bound?.[1] === '>' ? tokenCount(bound[2]) : null
    // Beside the id: a bound, the permanent badge, a footnote mark. Any
    // other text qualifies the price in a way this does not read.
    const qualifier = (model[2] ?? '')
      .replace(/<span[^>]*>[^<]*<\/span>/g, (span) =>
        platform.permanent.test(span) ? '' : span,
      )
      .replace(bound?.[0] ?? '', '')
      .replace(/<br \/>|\\\*/g, '')
      .trim()
    const entry = out.get(id) ?? { base: {}, tiers: [] }
    const repeated =
      above === null
        ? based.has(id)
        : entry.tiers.some((tier) => tier.minPromptTokens === above)
    if (
      unread ||
      rates.input_tokens === undefined ||
      rates.output_tokens === undefined ||
      qualifier !== '' ||
      (bound && bound[1] === '>' && above === null) ||
      repeated
    ) {
      refused.add(id)
      continue
    }
    if (above !== null) entry.tiers.push({ minPromptTokens: above, rates })
    else {
      entry.base = rates
      based.add(id)
      if (bound) baseBound.set(id, tokenCount(bound[2]))
    }
    out.set(id, entry)
  }
  for (const [id, entry] of out) {
    // `≤ 256k` beside `> 512k` leaves 256k–512k unpriced, and a bounded
    // base with no tier leaves everything above it: neither is a card.
    const tiers = entry.tiers.map((tier) => tier.minPromptTokens)
    const first = tiers.length > 0 ? Math.min(...tiers) : undefined
    if (baseBound.has(id) ? baseBound.get(id) !== first : first !== undefined) {
      refused.add(id)
    }
  }
  for (const id of refused) out.delete(id)
  return out
}

const FETCH_TIMEOUT_MS = 30_000

/**
 * One docs page. Throws when a redirect lands on a host that is not the
 * platform's own: the two platforms publish the same paths, so a redirect
 * across them would hand one platform the other's document.
 */
export async function fetchMinimaxPage(
  url: string,
  platform: MinimaxPlatform,
): Promise<string> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!response.ok) {
    throw new Error(
      `fetch failed: ${url} → ${String(response.status)} ${response.statusText}`,
    )
  }
  const host = new URL(response.url || url).host
  if (!platform.hosts.includes(host)) {
    throw new Error(`${platform.label}: ${url} was answered by ${host}`)
  }
  return response.text()
}

const MINIMAX_FACTS = z.object({
  facts: z.record(
    z.string(),
    MODEL_INFO.pick({
      contextWindow: true,
      maxOutput: true,
      modalities: true,
      capabilities: true,
      pricing: true,
      reasoning: true,
      serverTools: true,
      factSources: true,
    }),
  ),
})

/** Facts for one chat id; `{}` when the docs do not name it. */
export async function minimaxModelFacts(
  kv?: KVNamespace,
  platform: MinimaxPlatform = MINIMAX,
): Promise<(rawId: string) => Partial<ModelFacts>> {
  const { label, sdkUrl, chatSpecUrl, pricingUrl } = platform
  const fetchPage = (url: string) => fetchMinimaxPage(url, platform)
  const doc = await cachedDocs(
    kv,
    sdkUrl,
    async () => {
      const [sdk, pricingHtml, specText] = await Promise.all([
        fetchPage(sdkUrl),
        fetchPage(pricingUrl),
        fetchPage(chatSpecUrl),
      ])
      // Hashed as the rendered section: the HTML around it changes with
      // every docs deploy.
      const pricingPage = minimaxPricingSection(
        pricingHtml,
        platform.priceSection,
        `${label} pricing page`,
      )
      const windows = parseMinimaxContextWindows(sdk, platform)
      assertParsed(windows, `${label} context windows`)
      const ids = [...windows.keys()]
      const inputs = parseMinimaxInputModalities(sdk, ids, platform)
      assertParsed(inputs, `${label} input modalities`)
      const reasoning = parseMinimaxReasoning(sdk, ids, platform)
      assertParsed(reasoning, `${label} thinking table`)
      const capText = maxCompletionTokensDescription(
        JSON.parse(specText) as unknown,
      )
      const caps = parseMinimaxMaxOutput(capText, ids, platform)
      // Since 2026-12 the spec states no maximum and points to the Compare
      // Models page, which rounds it (`Max 256K`): nothing to read. A
      // description that still states one must parse.
      if (platform.maximum.test(capText)) {
        assertParsed(caps, `${label} max output`)
      }
      const prices = parseMinimaxPricing(pricingPage, platform)
      assertParsed(prices, `${label} pricing page`)

      const [sdkHash, pricingHash, specHash] = await Promise.all([
        sha256Text(sdk),
        sha256Text(pricingPage),
        sha256Text(specText),
      ])
      const extractedAt = new Date().toISOString()
      const facts: Record<string, Partial<ModelFacts>> = {}
      for (const id of ids) {
        const input = inputs.get(id)
        const fromSdk = {
          contextWindow: windows.get(id) ?? null,
          modalities: input ? { input, output: ['text'] } : null,
          reasoning: reasoning.get(id) ?? null,
        }
        // A maximum equal to the model's whole context window is the context
        // bound, not an output cap: nothing is stored for it.
        const cap = caps.get(id)
        const maxOutput =
          cap === undefined || cap === fromSdk.contextWindow ? null : cap
        const rates = prices.get(id)
        const pricing = rates
          ? compileTokenCard(
              rates.base,
              rates.tiers,
              { url: pricingUrl, hash: pricingHash, extractedAt },
              { currency: platform.currency },
            )
          : null
        facts[id] = {
          ...fromSdk,
          maxOutput,
          pricing,
          factSources: {
            ...tagDocsFacts(fromSdk, sdkUrl, sdkHash),
            ...tagDocsFacts({ maxOutput }, chatSpecUrl, specHash),
            ...tagDocsFacts({ pricing }, pricingUrl, pricingHash),
          },
        }
      }
      return { facts }
    },
    MINIMAX_FACTS,
  )
  return (rawId) => doc.facts[rawId] ?? {}
}
