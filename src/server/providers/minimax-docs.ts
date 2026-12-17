/**
 * MiniMax chat facts from platform.minimax.io. Since 2026-12 the Compare
 * Models page (`guides/text-models-matrix.md`) states input, context,
 * output cap, and thinking per model, and the chat spec only points at it
 * (`parseMinimaxMatrix`). The China platform still reads the Anthropic SDK
 * page's tables and the chat spec's output cap. The pricing overview page
 * has the token prices, USD per 1M tokens. A parse that finds no rows
 * throws.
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
import type { ModelInfo, ModelReasoning } from './types.ts'

/** One chat id's facts; `maker` is stated only for a third-party row. */
type MinimaxFacts = Partial<ModelFacts> & Pick<ModelInfo, 'maker'>

const DOCS = 'https://platform.minimax.io/docs'
export const MINIMAX_SDK_URL = `${DOCS}/api-reference/text-anthropic-api.md`
export const MINIMAX_PRICING_URL = `${DOCS}/pricing/overview`
export const MINIMAX_CHAT_SPEC_URL = `${DOCS}/api-reference/text/api/openapi-chat-openai.json`
export const MINIMAX_MESSAGES_SPEC_URL = `${DOCS}/api-reference/text/api/openapi-chat-anthropic.json`
export const MINIMAX_MATRIX_URL = `${DOCS}/guides/text-models-matrix.md`

const ID_PREFIX = 'MiniMax-'

/** One platform's page URLs and the wording its tables and spec use. */
export interface MinimaxPlatform {
  /** Names the platform in a zero-row parse error. */
  label: string
  /** Hosts allowed to answer a page fetch, redirects included. */
  hosts: Array<string>
  sdkUrl: string
  chatSpecUrl: string
  /**
   * The Compare Models page (`parseMinimaxMatrix`). When set, it is the
   * source of every chat fact but the price, and the SDK page and chat
   * spec are not read: since 2026-12 the spec's `max_completion_tokens`
   * and `thinking` descriptions only point at it.
   */
  matrixUrl?: string
  /** The pricing overview HTML page, whose compiled MDX holds the prices. */
  pricingUrl: string
  /** ISO-4217 code of the pricing page's amounts; absent for USD. */
  currency?: string
  /** `## <heading>` of the token-price tables. */
  priceSection: string
  /**
   * `### <heading>` titles inside the price section that only group its
   * tables (`Official Models`, `Third-Party Models`, since 2026-12). Any
   * other heading there still refuses the section.
   */
  priceSubHeadings: Array<string>
  /** Title of the standard-tier `<Tab>`; every other tab is dropped. */
  standardTab: string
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

export const MINIMAX: MinimaxPlatform = {
  label: 'minimax',
  hosts: ['platform.minimax.io'],
  sdkUrl: MINIMAX_SDK_URL,
  chatSpecUrl: MINIMAX_CHAT_SPEC_URL,
  matrixUrl: MINIMAX_MATRIX_URL,
  pricingUrl: MINIMAX_PRICING_URL,
  priceSection: 'LLM',
  priceSubHeadings: ['Official Models', 'Third-Party Models'],
  standardTab: 'Standard',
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
  priceSubHeadings: [],
  standardTab: '标准',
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
  for (const cells of markdownTableRows(dedent(markdown))) {
    const header = cells.indexOf(platform.contextWindow)
    if (header >= 0) {
      column = header
      continue
    }
    const id = (cells[0] ?? '').replace(/<[^>]+>/g, '').trim()
    const window = cells[column] ?? ''
    if (!id.startsWith(ID_PREFIX) || !/^[\d,]+$/.test(window)) continue
    const tokens = tokenCount(window)
    if (tokens !== null) out.set(id, tokens)
  }
  return out
}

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
  for (const cells of markdownTableRows(dedent(markdown))) {
    const type = cells[0]?.match(/^`type="(\w+)"`$/)?.[1]
    const status = cells[1] ?? ''
    if (!type || !INPUT_TYPES.has(type)) continue
    const everyModel = platform.allModels.test(status)
    const only = status.match(platform.onlyModels)?.[1]
    if (!everyModel && only === undefined) return new Map()
    const named = everyModel
      ? ids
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
  const rows = markdownTableRows(dedent(markdown))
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

/** A cell of an HTML `<table>` in a `.md` page: its lines, split at `\` breaks. */
type HtmlCell = Array<string>

/**
 * Every `<table>` of a `.md` page as rows of cells. A cell is the list of
 * its lines: Mintlify writes a line break inside a cell as `\` at the end
 * of a line. Whitespace runs are one space and empty lines are dropped, so
 * a self-closing `<td colSpan="4" />` is an empty cell.
 */
function htmlTables(markdown: string): Array<Array<Array<HtmlCell>>> {
  return [...markdown.matchAll(/<table>([\s\S]*?)<\/table>/g)].map((table) =>
    [...(table[1] ?? '').matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) =>
      [
        ...(row[1] ?? '').matchAll(
          /<(td|th)\b[^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/g,
        ),
      ].map((cell) =>
        (cell[2] ?? '')
          .split(/\\\n/)
          .map((line) => line.replace(/\s+/g, ' ').trim())
          .filter((line) => line !== ''),
      ),
    ),
  )
}

/** Ids of a model cell whose every line is one backtick id; else null. */
function cellIds(cell: HtmlCell | undefined): Array<string> | null {
  if (!cell || cell.length === 0) return null
  const ids: Array<string> = []
  for (const line of cell) {
    const id = /^`([A-Za-z0-9][\w.-]*)`$/.exec(line)?.[1]
    if (id === undefined) return null
    ids.push(id)
  }
  return ids
}

/** One model's facts from the Compare Models page. */
export interface MinimaxMatrixFacts {
  contextWindow: number | null
  maxOutput: number | null
  input: Array<string> | null
  reasoning: ModelReasoning | null
  /** Listed under a `Third-Party Models` group row: another company makes it. */
  thirdParty: boolean
}

/** `a / b / c` of backtick values, the whole line. */
const VALUE_LIST = /^`[a-z]+`(?: \/ `[a-z]+`)*$/

function valueList(line: string | undefined): Array<string> | null {
  if (line === undefined || !VALUE_LIST.test(line)) return null
  return [...line.matchAll(/`([a-z]+)`/g)].flatMap((match) =>
    match[1] ? [match[1]] : [],
  )
}

/**
 * `Core Capabilities` cells → input, context, and the output cap.
 * `Max 256K` is read with K = 1024: the chat spec stated MiniMax-M4's cap
 * as 262144 and MiniMax-M3's as 524288 before it moved the limits to this
 * page, and the SDK page states the `1M` contexts as 1,000,000, so M is a
 * million. A cap cell with no `Max`, two of them, or another unit is not
 * read; neither is an input type outside text, image, video, audio.
 */
function coreFacts(
  input: HtmlCell | undefined,
  context: HtmlCell | undefined,
  output: HtmlCell | undefined,
): Pick<MinimaxMatrixFacts, 'contextWindow' | 'maxOutput' | 'input'> {
  const types =
    input?.length === 1
      ? (input[0] ?? '').split(/,\s*/).map((type) => type.toLowerCase())
      : []
  const window =
    context?.length === 1 && /^\d+(?:\.\d+)?[KM]$/.test(context[0] ?? '')
      ? tokenCount(context[0])
      : null
  const caps = [...(output ?? []).join(' ').matchAll(/\bMax (\S+)/g)]
  const cap = caps.length === 1 ? /^(\d+)K$/.exec(caps[0]?.[1] ?? '') : null
  return {
    input:
      types.includes('text') && types.every((type) => INPUT_TYPES.has(type))
        ? types
        : null,
    contextWindow: window,
    maxOutput: cap ? Number(cap[1]) * 1024 : null,
  }
}

/** The effort cell line that adds `none` to the level list. */
const NONE_LINE = '`none`: disables thinking'

/**
 * `Parameter Support` cells → reasoning. The `thinking` cell's first line
 * lists the accepted types: with `adaptive` the mode is adaptive;
 * `disabled` among them states thinking can be turned off, and a list
 * ending in ` only` without it states it cannot. The effort cell's first
 * line is the level list, and a `` `none`: disables thinking `` line adds
 * `none`. Another shape (`No depth tuning`) gives no efforts, and `none`
 * on a model that cannot turn thinking off gives no reasoning at all.
 */
function matrixReasoning(
  thinking: HtmlCell | undefined,
  effort: HtmlCell | undefined,
): ModelReasoning | null {
  const first = thinking?.[0] ?? ''
  const only = first.endsWith(' only')
  const types = valueList(only ? first.slice(0, -' only'.length) : first)
  if (!types?.includes('adaptive')) return null
  const mandatory = types.includes('disabled') ? false : only ? true : null
  const levels = valueList(effort?.[0])
  const none = (effort ?? []).includes(NONE_LINE)
  if (none && mandatory === true) return null
  if (!levels || levels.length < 2) return { mode: 'adaptive', mandatory }
  return {
    mode: 'adaptive',
    mandatory,
    efforts: none && !levels.includes('none') ? [...levels, 'none'] : levels,
  }
}

/**
 * The Compare Models page's two tables, found by header: `Core
 * Capabilities` (Input, Context, Output (Default / Max)) and `Parameter
 * Support` (`thinking`, `output_config.effort`). A model cell lists one or
 * more backtick ids, one per line; group rows (`Official Models`) are
 * skipped. An id in two rows of one table gets nothing from that table.
 */
export function parseMinimaxMatrix(
  markdown: string,
): Map<string, MinimaxMatrixFacts> {
  const out = new Map<string, MinimaxMatrixFacts>()
  const entry = (id: string): MinimaxMatrixFacts => {
    const known = out.get(id)
    if (known) return known
    const fresh: MinimaxMatrixFacts = {
      contextWindow: null,
      maxOutput: null,
      input: null,
      reasoning: null,
      thirdParty: false,
    }
    out.set(id, fresh)
    return fresh
  }
  for (const [header = [], ...rows] of htmlTables(markdown)) {
    const titles = header.map((cell) => cell.join(' '))
    const input = titles.indexOf('Input')
    const context = titles.indexOf('Context')
    const output = titles.indexOf('Output (Default / Max)')
    const thinking = titles.indexOf('`thinking`')
    const effort = titles.findIndex((title) =>
      title.startsWith('`output_config.effort`'),
    )
    const core = input > 0 && context > 0 && output > 0
    const params = thinking > 0 && effort > 0
    if (titles[0] !== 'Model' || core === params) continue
    // A group row is its title and empty cells: `Official Models`.
    let group = ''
    const named = rows.flatMap((cells) => {
      const ids = cellIds(cells[0])
      if (ids === null) {
        const empty = cells.slice(1).every((cell) => cell.length === 0)
        group = empty && cells[0]?.length === 1 ? (cells[0][0] ?? '') : ''
        return []
      }
      return ids.map((id) => [id, cells, group] as const)
    })
    const count = new Map<string, number>()
    for (const [id] of named) count.set(id, (count.get(id) ?? 0) + 1)
    for (const [id, cells, title] of named) {
      if (count.get(id) !== 1) continue
      const facts = entry(id)
      if (title === 'Third-Party Models') facts.thirdParty = true
      if (core) {
        Object.assign(
          facts,
          coreFacts(cells[input], cells[context], cells[output]),
        )
      } else {
        facts.reasoning = matrixReasoning(cells[thinking], cells[effort])
      }
    }
  }
  return out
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
 * bold text alone (`**Batch API**`). A model gets no price when a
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
  const grouping = new Set(
    platform.priceSubHeadings.map((title) => `### ${title}`),
  )
  const tabbed = markdownSection(dedent(markdown), platform.priceSection)
    .replace(/<\/section>[\s\S]*/i, '')
    .split('\n')
    .filter((line) => !grouping.has(line))
    .join('\n')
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
  const content = tabbed.slice(tabbed.indexOf('\n'))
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
      maker: true,
      factSources: true,
    }),
  ),
})

/** Facts for one chat id; `{}` when the docs do not name it. */
export async function minimaxModelFacts(
  kv?: KVNamespace,
  platform: MinimaxPlatform = MINIMAX,
): Promise<(rawId: string) => MinimaxFacts> {
  const { label, sdkUrl, chatSpecUrl, pricingUrl, matrixUrl } = platform
  const fetchPage = (url: string) => fetchMinimaxPage(url, platform)
  if (matrixUrl !== undefined) {
    const doc = await cachedDocs(
      kv,
      matrixUrl,
      async () => {
        const [matrix, pricingHtml] = await Promise.all([
          fetchPage(matrixUrl),
          fetchPage(pricingUrl),
        ])
        // Hashed as the rendered section: the HTML around it changes with
        // every docs deploy.
        const pricingPage = minimaxPricingSection(
          pricingHtml,
          platform.priceSection,
          `${label} pricing page`,
        )
        const rows = parseMinimaxMatrix(matrix)
        const stated = (key: keyof MinimaxMatrixFacts) =>
          new Map([...rows].filter(([, facts]) => facts[key] !== null))
        assertParsed(stated('contextWindow'), `${label} matrix context`)
        assertParsed(stated('input'), `${label} matrix input`)
        assertParsed(stated('maxOutput'), `${label} matrix output cap`)
        assertParsed(stated('reasoning'), `${label} matrix thinking`)
        const prices = parseMinimaxPricing(pricingPage, platform)
        assertParsed(prices, `${label} pricing page`)

        const [matrixHash, pricingHash] = await Promise.all([
          sha256Text(matrix),
          sha256Text(pricingPage),
        ])
        const extractedAt = new Date().toISOString()
        const facts: Record<string, MinimaxFacts> = {}
        for (const [id, row] of rows) {
          const fromMatrix = {
            contextWindow: row.contextWindow,
            // A maximum as large as the whole context is the context
            // bound, not an output cap: nothing is stored for it.
            maxOutput:
              row.maxOutput !== null &&
              row.contextWindow !== null &&
              row.maxOutput >= row.contextWindow
                ? null
                : row.maxOutput,
            modalities: row.input
              ? { input: row.input, output: ['text'] }
              : null,
            reasoning: row.reasoning,
          }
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
            ...fromMatrix,
            pricing,
            // A third-party row names no maker: `firstParty` is then false.
            ...(row.thirdParty ? { maker: null } : {}),
            factSources: {
              ...tagDocsFacts(fromMatrix, matrixUrl, matrixHash),
              ...tagDocsFacts({ pricing }, pricingUrl, pricingHash),
              ...(row.thirdParty
                ? {
                    maker: {
                      derivation: 'docs-derived',
                      sourceUrl: matrixUrl,
                      sourceHash: matrixHash,
                      path: 'third-party',
                    },
                  }
                : {}),
            },
          }
        }
        return { facts }
      },
      MINIMAX_FACTS,
    )
    return (rawId) => doc.facts[rawId] ?? {}
  }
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
      const caps = parseMinimaxMaxOutput(
        maxCompletionTokensDescription(JSON.parse(specText) as unknown),
        ids,
        platform,
      )
      assertParsed(caps, `${label} max output`)
      const prices = parseMinimaxPricing(pricingPage, platform)
      assertParsed(prices, `${label} pricing page`)

      const [sdkHash, pricingHash, specHash] = await Promise.all([
        sha256Text(sdk),
        sha256Text(pricingPage),
        sha256Text(specText),
      ])
      const extractedAt = new Date().toISOString()
      const facts: Record<string, MinimaxFacts> = {}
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
