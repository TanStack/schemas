/**
 * Per-token rate sheet → usage-bound token card.
 *
 * The shape every host publishes: a rate per lever (`input_tokens`,
 * `output_tokens`, cache reads/writes, media tokens), optionally re-quoted
 * above a prompt-size threshold. Counts are disjoint — `input_tokens`
 * excludes tokens billed at `cache_read_tokens`. `input_tokens` and
 * `output_tokens` are required when priced; `requests` defaults to 1, every
 * other lever to 0, so a caller only supplies what it used.
 *
 * `compileOpenRouterPricing` maps OpenRouter's listing keys onto these
 * levers; the native providers build the rate map from their own docs.
 */
import type { Expr, RateCard, Table } from './card.ts'

/** Levers a tier threshold counts as prompt tokens. */
const PROMPT_LEVERS = [
  'input_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'cache_write_1h_tokens',
]

const REQUIRED = new Set(['input_tokens', 'output_tokens'])

/** A re-quote that applies above `minPromptTokens` prompt tokens. */
export interface TokenRateTier {
  minPromptTokens: number
  /** Full rate map at this tier (missing levers fall back to the base). */
  rates: Record<string, number>
}

/**
 * The request values `service_tier` accepts. `priority` is also OpenAI Fast
 * mode and Anthropic fast mode; `flex` is the discounted synchronous tier.
 * `standard` is the rate a request prices when it omits the field.
 */
export const SERVICE_TIERS = ['standard', 'priority', 'flex'] as const

export type ServiceTier = (typeof SERVICE_TIERS)[number]

/** One service tier's rates, with the same prompt-length re-quotes as base. */
export interface TokenServiceTier {
  rates: Record<string, number>
  tiers?: Array<TokenRateTier>
}

function usable(rates: Record<string, number>): boolean {
  return Object.values(rates).every((n) => Number.isFinite(n) && n >= 0)
}

/** USD prices stay bare; any other currency wraps the expression. */
function inCurrency(
  currency: string | undefined,
  expr: Expr,
): RateCard['price'] {
  return currency === undefined || currency === 'USD'
    ? expr
    : { currency: [currency, expr] }
}

/**
 * `null` when nothing is priced: an empty, negative/NaN, or all-zero rate
 * map is "unknown", never a free card.
 *
 * `extraPromptLevers` join the threshold sum. The default set is text and
 * cache tokens; a host whose prompt length also counts audio passes those
 * levers here so other hosts stay on the default. `currency` is the
 * ISO-4217 code the rates are in; omit it for USD.
 *
 * Every card reads `service_tier` (`standard`, the default, `priority` or
 * `flex`). `tables.rate` is keyed by that tier, then by prompt length
 * (`base`, or the threshold), then by lever. A tier the caller does not
 * pass is absent, so a request for it refuses instead of paying standard.
 */
export function compileTokenCard(
  base: Record<string, number>,
  tiers: Array<TokenRateTier>,
  source: RateCard['source'],
  options?: {
    extraPromptLevers?: ReadonlyArray<string>
    currency?: string
    /** Published non-standard tiers. An omitted tier is not priced. */
    serviceTiers?: { priority?: TokenServiceTier; flex?: TokenServiceTier }
  },
): RateCard | null {
  const sheets: Array<[ServiceTier, TokenServiceTier]> = [
    ['standard', { rates: base, tiers }],
  ]
  for (const tier of ['priority', 'flex'] as const) {
    const sheet = options?.serviceTiers?.[tier]
    if (sheet) sheets.push([tier, sheet])
  }
  if (sheets.some(([, sheet]) => !sheetOk(sheet))) return null

  const levers = [
    ...new Set(
      sheets.flatMap(([, sheet]) =>
        [sheet.rates, ...(sheet.tiers ?? []).map((tier) => tier.rates)].flatMap(
          Object.keys,
        ),
      ),
    ),
  ]
  const promptTotal = promptSum(levers, options?.extraPromptLevers ?? [])
  const tierKey = serviceTierKey(
    Object.fromEntries(
      sheets.map(([name, sheet]) => [name, promptTierKey(sheet, promptTotal)]),
    ),
  )
  const table: Table = {}
  for (const [name, sheet] of sheets) {
    table[name] = promptTable(sheet)
  }

  return {
    inputs: {
      service_tier: {
        param: 'service_tier',
        bound: 'request',
        kind: 'enum',
        values: [...SERVICE_TIERS],
        default: 'standard',
      },
      ...Object.fromEntries(
        levers.map((lever) => [
          lever,
          {
            param: lever,
            bound: 'usage' as const,
            kind: 'number' as const,
            ...(!REQUIRED.has(lever) && {
              default: lever === 'requests' ? 1 : 0,
            }),
          },
        ]),
      ),
    },
    tables: { rate: table },
    price: inCurrency(options?.currency, {
      '+': levers.map((lever): Expr => ({
        // A zero count skips the lookup, so a lever a tier leaves unpriced
        // refuses only when it is actually used.
        if: [
          { '>': [{ var: lever }, 0] },
          {
            '*': [
              { var: lever },
              {
                lookup: {
                  table: 'rate',
                  keys: [{ var: 'service_tier' }, tierKey, lever],
                },
              },
            ],
          },
          0,
        ],
      })),
    }),
    examples: [],
    source,
  }
}

function sheetOk(sheet: TokenServiceTier): boolean {
  if (Object.keys(sheet.rates).length === 0 || !usable(sheet.rates)) {
    return false
  }
  if (Object.values(sheet.rates).every((n) => n === 0)) return false
  return (sheet.tiers ?? []).every((tier) => usable(tier.rates))
}

function promptSum(levers: Array<string>, extra: ReadonlyArray<string>): Expr {
  return {
    '+': [...PROMPT_LEVERS, ...extra]
      .filter((lever, index, all) => all.indexOf(lever) === index)
      .filter((lever) => levers.includes(lever))
      .map((lever) => ({ var: lever })),
  }
}

/** Highest matching threshold wins; at or below every threshold is `base`. */
function promptTierKey(sheet: TokenServiceTier, promptTotal: Expr): Expr {
  const sorted = [...(sheet.tiers ?? [])].sort(
    (a, b) => b.minPromptTokens - a.minPromptTokens,
  )
  if (sorted.length === 0) return 'base'
  return {
    if: [
      ...sorted.flatMap((tier): Expr[] => [
        { '>': [promptTotal, tier.minPromptTokens] },
        String(tier.minPromptTokens),
      ]),
      'base',
    ],
  }
}

/**
 * Prompt-length key for the tier the request asked for. An unpublished
 * tier falls through to the standard key; the rate lookup then misses.
 */
function serviceTierKey(keys: Partial<Record<ServiceTier, Expr>>): Expr {
  const branches: Expr[] = []
  for (const tier of ['priority', 'flex'] as const) {
    const key = keys[tier]
    if (key === undefined) continue
    branches.push({ '==': [{ var: 'service_tier' }, tier] }, key)
  }
  const standard = keys.standard ?? 'base'
  return branches.length === 0 ? standard : { if: [...branches, standard] }
}

function promptTable(sheet: TokenServiceTier): Table {
  const sorted = [...(sheet.tiers ?? [])].sort(
    (a, b) => b.minPromptTokens - a.minPromptTokens,
  )
  const table: Table = { base: sheet.rates }
  for (const tier of sorted) {
    table[String(tier.minPromptTokens)] = { ...sheet.rates, ...tier.rates }
  }
  return table
}
