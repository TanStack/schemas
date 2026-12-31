/**
 * MiniMax chat facts from platform.minimax.io. The Compare Models page has
 * each model's input types, context window, output cap and thinking control:
 * the chat spec and the SDK pages point there for limits. The pricing
 * overview page has the token prices, USD per 1M tokens. A parse that finds
 * no rows throws, and so does a Compare Models cell that does not read.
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
import { tables } from './meta-docs.ts'
import { minimaxPricingSection } from './minimax-pricing-mdx.ts'
import { MODEL_INFO } from './model-info-shape.ts'
import { sha256Text } from './types.ts'
import type { ModelReasoning } from './types.ts'

const DOCS = 'https://platform.minimax.io/docs'
export const MINIMAX_MATRIX_URL = `${DOCS}/guides/text-models-matrix.md`
export const MINIMAX_PRICING_URL = `${DOCS}/pricing/overview`
export const MINIMAX_CHAT_SPEC_URL = `${DOCS}/api-reference/text/api/openapi-chat-openai.json`
export const MINIMAX_MESSAGES_SPEC_URL = `${DOCS}/api-reference/text/api/openapi-chat-anthropic.json`

/** The Compare Models page's wording. A header names the column it heads. */
interface MatrixWording {
  official: string
  thirdParty: string
  /** What follows the id in a row for another host: the row is skipped. */
  otherHost?: string
  model: string
  input: string
  context: string
  output: string
  thinking: string
  inputTypes: Record<string, string>
  /** Group 1 is the context window (`1M`). */
  contextWindow: RegExp
  /** Group 1 is the output cap in K (1,024) tokens. */
  maxOutput: RegExp
  alwaysOn: RegExp
  canDisable: RegExp
  /** An effort cell for a model with no effort levels. */
  noEfforts: RegExp
}

/** One platform's page URLs and the wording its tables and spec use. */
export interface MinimaxPlatform {
  /** Names the platform in a zero-row parse error. */
  label: string
  /** Hosts allowed to answer a page fetch, redirects included. */
  hosts: Array<string>
  matrixUrl: string
  matrix: MatrixWording
  chatSpecUrl: string
  /** The pricing overview HTML page, whose compiled MDX holds the prices. */
  pricingUrl: string
  /** ISO-4217 code of the pricing page's amounts; absent for USD. */
  currency?: string
  /** `## <heading>` of the token-price tables. */
  priceSection: string
  /** The section's own `### ` headings whose tables are standard prices. */
  priceSubheadings: Array<string>
  /**
   * What follows the id in a row priced for another host than this
   * platform's API: the row is skipped, not a second price for the id.
   */
  otherHost?: RegExp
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
}

export const MINIMAX: MinimaxPlatform = {
  label: 'minimax',
  hosts: ['platform.minimax.io'],
  matrixUrl: MINIMAX_MATRIX_URL,
  matrix: {
    official: 'Official Models',
    thirdParty: 'Third-Party Models',
    otherHost: 'US Hosting (by partners)',
    model: 'Model',
    input: 'Input',
    context: 'Context',
    output: 'Output (Default / Max)',
    thinking: 'Thinking & `effort`',
    inputTypes: { Text: 'text', Image: 'image', Video: 'video' },
    contextWindow: /^(\d+M)$/,
    maxOutput: / \/ Max (\d+)K$/,
    alwaysOn: /^Always on\b/,
    canDisable: /^(?:Toggleable|On by default \(toggleable\))(?: |$)/,
    noEfforts: /^No depth tuning\b/,
  },
  chatSpecUrl: MINIMAX_CHAT_SPEC_URL,
  pricingUrl: MINIMAX_PRICING_URL,
  priceSection: 'LLM',
  priceSubheadings: ['Official Models', 'Third-Party Models'],
  // Served from api-us.minimax.io, which the SDK page calls optional.
  otherHost: /^<br \/><span[^>]*>US Hosting \(by partners\)<\/span>$/,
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
}

const DOCS_CN = 'https://platform.minimaxi.com/docs'
export const MINIMAX_CN_MESSAGES_SPEC_URL = `${DOCS_CN}/api-reference/text/api/openapi-chat-anthropic.json`

export const MINIMAX_CN: MinimaxPlatform = {
  label: 'minimax-cn',
  // platform.minimaxi.com answers 302 to the same path on platform.minimax.cn.
  hosts: ['platform.minimaxi.com', 'platform.minimax.cn'],
  matrixUrl: `${DOCS_CN}/guides/text-models-matrix.md`,
  matrix: {
    official: '官方模型',
    thirdParty: '三方模型',
    model: '模型',
    input: '输入模态',
    context: '上下文 / 输出（默认 / 最大）',
    output: '上下文 / 输出（默认 / 最大）',
    thinking: '思考与 `effort`',
    inputTypes: { 文本: 'text', 图片: 'image', 视频: 'video' },
    contextWindow: /^上下文 (\d+M) /,
    maxOutput: /\/ 最大 (\d+)K$/,
    alwaysOn: /^强制开启(?:（|$)/,
    canDisable: /^(?:可开关|默认开启（可关闭）)(?: |$)/,
    noEfforts: /^不支持深度调节(?: |$)/,
  },
  chatSpecUrl: `${DOCS_CN}/api-reference/text/api/openapi-chat-openai.json`,
  pricingUrl: `${DOCS_CN}/pricing/overview`,
  currency: 'CNY',
  priceSection: '语言模型',
  priceSubheadings: ['官方模型', '三方模型'],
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

/** Header of the Compare Models column that lists effort levels. */
const EFFORT_HEADER =
  '`output_config.effort` `reasoning_effort` `reasoning.effort`'

export interface MinimaxModel {
  input: Array<string>
  contextWindow: number
  maxOutput: number
  reasoning: ModelReasoning
  thirdParty: boolean
}

/**
 * The Compare Models page: `Core Capabilities` joined to the effort column of
 * `Parameter Support`. Every cell read here must read in full: a reworded
 * one throws, so it cannot null a stored fact or pass for another value.
 */
export function parseMinimaxMatrix(
  markdown: string,
  { label, matrix }: MinimaxPlatform = MINIMAX,
): Map<string, MinimaxModel> {
  const fail = (what: string, cell: string): never => {
    throw new Error(
      `${label} compare models: unread ${what} ${JSON.stringify(cell)}`,
    )
  }
  // A backslash at the end of a line is a line break within a cell.
  const all = tables(markdown.replace(/\\\n/g, '\n'))
  /** Rows keyed by id, each holding the cells under `headers`. */
  const read = (headers: Array<string>) => {
    const table = all.find((rows) =>
      [matrix.model, ...headers].every((header) => rows[0]?.includes(header)),
    )
    if (!table) return fail('page, no table with columns', headers.join(', '))
    const columns = headers.map((header) => table[0]?.indexOf(header) ?? -1)
    const out = new Map<string, { cells: Array<string>; group: string }>()
    let group = ''
    for (const row of table.slice(1)) {
      const name = row[0] ?? ''
      if (name === matrix.official || name === matrix.thirdParty) {
        group = name
        continue
      }
      const [, id, qualifier] = /^`([\w.-]+)`(?: (.+))?$/.exec(name) ?? []
      if (qualifier !== undefined && qualifier === matrix.otherHost) continue
      if (!id || qualifier !== undefined || group === '' || out.has(id)) {
        return fail('model', name)
      }
      out.set(id, { cells: columns.map((column) => row[column] ?? ''), group })
    }
    return out
  }

  const effortCells = read([EFFORT_HEADER])
  const out = new Map<string, MinimaxModel>()
  for (const [id, { cells, group }] of read([
    matrix.input,
    matrix.context,
    matrix.output,
    matrix.thinking,
  ])) {
    const [input = '', context = '', output = '', thinking = ''] = cells
    const effort = effortCells.get(id)?.cells[0] ?? ''
    const levels = /^`[a-z]+`(?: \/ `[a-z]+`)*(?= |$)/.exec(effort)?.[0]
    if (!levels && !matrix.noEfforts.test(effort)) fail(`${id} effort`, effort)
    const mandatory = matrix.alwaysOn.test(thinking)
    if (!mandatory && !matrix.canDisable.test(thinking)) {
      fail(`${id} thinking`, thinking)
    }
    // A model that takes `none` states it after its levels.
    const efforts = [
      ...(/ `none`[:：]/.test(effort) ? ['none'] : []),
      ...[...(levels ?? '').matchAll(/[a-z]+/g)].map(([level]) => level),
    ]
    out.set(id, {
      input: input
        .split(/, |、/)
        .map((type) => matrix.inputTypes[type] ?? fail(`${id} input`, input)),
      contextWindow:
        tokenCount(matrix.contextWindow.exec(context)?.[1]) ??
        fail(`${id} context`, context),
      // MiniMax's K is 1,024: its docs write 512K as 524,288 tokens.
      maxOutput:
        Number(
          matrix.maxOutput.exec(output)?.[1] ?? fail(`${id} output`, output),
        ) * 1024,
      reasoning: {
        mode: 'adaptive',
        mandatory,
        ...(levels ? { efforts } : {}),
      },
      thirdParty: group === matrix.thirdParty,
    })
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
 * holds a heading of its own that is not in `priceSubheadings`: markdown,
 * `<h1>`–`<h6>`, or a line that is bold text alone (`**Batch API**`). A
 * model gets no price when a row of its has text beside the id that is not
 * a bound or the permanent badge (an `otherHost` row is skipped), a price
 * cell that does not read, a second base row, or a repeated tier threshold.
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
    .replace(/^### (.+)$/gm, (line, title: string) =>
      platform.priceSubheadings.includes(title) ? '' : line,
    )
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
    if (!id || platform.otherHost?.test(model[2] ?? '')) continue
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
  const { label, matrixUrl, pricingUrl } = platform
  const fetchPage = (url: string) => fetchMinimaxPage(url, platform)
  const doc = await cachedDocs(
    kv,
    matrixUrl,
    async () => {
      const [matrixPage, pricingHtml] = await Promise.all([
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
      const models = parseMinimaxMatrix(matrixPage, platform)
      assertParsed(models, `${label} compare models`)
      const prices = parseMinimaxPricing(pricingPage, platform)
      assertParsed(prices, `${label} pricing page`)

      const [matrixHash, pricingHash] = await Promise.all([
        sha256Text(matrixPage),
        sha256Text(pricingPage),
      ])
      const extractedAt = new Date().toISOString()
      const facts: Record<string, Partial<ModelFacts>> = {}
      for (const [id, model] of models) {
        const { contextWindow, maxOutput, reasoning } = model
        const stated = {
          contextWindow,
          maxOutput,
          reasoning,
          modalities: { input: model.input, output: ['text'] },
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
          ...stated,
          pricing,
          factSources: {
            ...tagDocsFacts(stated, matrixUrl, matrixHash),
            // The page says another company makes it, and not which.
            ...(model.thirdParty
              ? {
                  maker: {
                    derivation: 'docs-derived',
                    sourceUrl: matrixUrl,
                    sourceHash: matrixHash,
                    path: 'third-party',
                  },
                }
              : {}),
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
