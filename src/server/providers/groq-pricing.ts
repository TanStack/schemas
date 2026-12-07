/**
 * Groq prices from GroqCloud's supported-models page (issue #73). The
 * markdown mirror is one table per lifecycle (production, preview) whose
 * price cell is `$0.15 input$0.60 output`, `$0.111 per hour`, or
 * `$40.00 per 1M characters`. "Contact Sales" publishes no number, so that
 * row gets no card. The models table has no cached-input column: the
 * prompt-caching doc lists the models that cache, and each of their model
 * pages states its own `Cached Input` price (issue #411), read as
 * `cache_read_tokens`. A listed caching model whose page states none
 * throws. A price cell in any other shape refuses that model rather than
 * quoting part of it. A page that prices nothing throws.
 */
import { z } from 'zod'

import { compileTokenCard, compileUnitCard } from '@modelschemas/rate-card'
import type { UnitCardSpec } from '@modelschemas/rate-card'

import { tagDocsFacts } from './fact-sources.ts'
import {
  assertParsed,
  cachedDocs,
  markdownSection,
  markdownTableRows,
} from './model-facts.ts'
import { fetchText, sha256Text } from './types.ts'
import type { ModelInfo } from './types.ts'
import { UNIT_CARD_SPEC } from './unit-card-shape.ts'

export const GROQ_PRICING_URL = 'https://console.groq.com/docs/models.md'
export const GROQ_CACHING_URL =
  'https://console.groq.com/docs/prompt-caching.md'
export const groqModelPageUrl = (id: string): string =>
  `https://console.groq.com/docs/model/${id}.md`

export type GroqPrice =
  | { kind: 'tokens'; rates: Record<string, number> }
  | { kind: 'unit'; unit: UnitCardSpec }

/** API id glued on after the docs link. `Enterprise` is a badge, not the id. */
export function groqModelId(cell: string): string | null {
  // The cell leads with an image link; the model id follows the docs link.
  const matches = [
    ...cell.matchAll(/\]\([^)]+\)([A-Za-z0-9][A-Za-z0-9./_-]*)/g),
  ]
  const id = matches.at(-1)?.[1]?.replace(/^Enterprise(?=[a-z0-9])/, '')
  return id && id.length > 0 ? id : null
}

/**
 * One price cell. `null` skips a row with no public price. A cell that
 * quotes `$` in a shape this does not know refuses the model (`'refuse'`).
 */
export function parseGroqPrice(cell: string): GroqPrice | null | 'refuse' {
  const text = cell.replace(/\\/g, '').replace(/\s+/g, '')
  if (text === '' || text === '-' || /^contactsales$/i.test(text)) {
    return null
  }
  const tokens = text.match(/^\$(\d+(?:\.\d+)?)input\$(\d+(?:\.\d+)?)output$/)
  if (tokens?.[1] && tokens[2]) {
    return {
      kind: 'tokens',
      rates: {
        input_tokens: Number(tokens[1]) / 1e6,
        output_tokens: Number(tokens[2]) / 1e6,
      },
    }
  }
  const hour = text.match(/^\$(\d+(?:\.\d+)?)perhour$/)
  if (hour?.[1]) {
    return {
      kind: 'unit',
      unit: {
        quantity: { param: 'audio_seconds', bound: 'usage' },
        rates: Number(hour[1]) / 3600,
      },
    }
  }
  const characters = text.match(/^\$(\d+(?:\.\d+)?)per1Mcharacters$/)
  if (characters?.[1]) {
    return {
      kind: 'unit',
      unit: {
        quantity: { param: 'characters', bound: 'usage' },
        rates: Number(characters[1]) / 1e6,
      },
    }
  }
  return text.includes('$') ? 'refuse' : null
}

/** Model id → the price the models page states. Refused rows are absent. */
export function parseGroqPricing(markdown: string): Map<string, GroqPrice> {
  const out = new Map<string, GroqPrice>()
  for (const cells of markdownTableRows(markdown)) {
    const id = groqModelId(cells[0] ?? '')
    const price = parseGroqPrice(cells[2] ?? '')
    if (!id || price === null || price === 'refuse' || out.has(id)) continue
    out.set(id, price)
  }
  return out
}

/** Model ids in the prompt-caching doc's Supported Models table; throws on none. */
export function parseGroqCachingModels(markdown: string): Array<string> {
  const ids = markdownTableRows(markdownSection(markdown, '[Supported Models]'))
    .map((cells) => cells[0] ?? '')
    .filter((id) => id !== 'Model ID' && /^[a-z0-9][a-z0-9./_-]*$/i.test(id))
  if (ids.length === 0) {
    throw new Error('groq prompt-caching doc: no Supported Models rows')
  }
  return ids
}

/** USD per token from a model page's `Cached Input` price; throws on none. */
export function parseGroqCachedInput(markdown: string, id: string): number {
  const match = markdown.match(/^Cached Input\s*\n\s*\$(\d+(?:\.\d+)?)\s*$/m)
  if (!match?.[1]) {
    throw new Error(`groq model page ${id}: no Cached Input price`)
  }
  return Number(match[1]) / 1e6
}

type PricedFacts = Pick<ModelInfo, 'pricing' | 'factSources'>

const MODEL_PRICES = z.object({
  rates: z.record(
    z.string(),
    z.union([
      z.object({
        kind: z.literal('tokens'),
        rates: z.record(z.string(), z.number()),
      }),
      z.object({ kind: z.literal('unit'), unit: UNIT_CARD_SPEC }),
    ]),
  ),
  hash: z.string(),
  extractedAt: z.string(),
})

/** Card lookup by listed model id. */
export async function groqModelPricing(
  kv: KVNamespace | undefined,
  cached: typeof cachedDocs = cachedDocs,
): Promise<(rawId: string) => PricedFacts> {
  const doc = await cached(
    kv,
    GROQ_PRICING_URL,
    async () => {
      const markdown = await fetchText(GROQ_PRICING_URL)
      const parsed = parseGroqPricing(markdown)
      assertParsed(parsed, 'groq models page')
      const caching = await fetchText(GROQ_CACHING_URL)
      const pages = await Promise.all(
        parseGroqCachingModels(caching).map(async (id) => {
          const price = parsed.get(id)
          // A caching model the models page does not token-price has no card.
          if (price?.kind !== 'tokens') return ''
          const page = await fetchText(groqModelPageUrl(id))
          price.rates.cache_read_tokens = parseGroqCachedInput(page, id)
          return page
        }),
      )
      return {
        rates: Object.fromEntries(parsed),
        hash: await sha256Text([markdown, caching, ...pages].join('\n')),
        extractedAt: new Date().toISOString(),
      }
    },
    MODEL_PRICES,
  )
  return (rawId) => {
    const row = doc.rates[rawId]
    if (!row) return {}
    const source = {
      url: GROQ_PRICING_URL,
      hash: doc.hash,
      extractedAt: doc.extractedAt,
    }
    const pricing =
      row.kind === 'unit'
        ? compileUnitCard(row.unit, source)
        : compileTokenCard(row.rates, [], source)
    if (!pricing) return {}
    return {
      pricing,
      factSources: tagDocsFacts({ pricing }, GROQ_PRICING_URL, doc.hash),
    }
  }
}
