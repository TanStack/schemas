/**
 * FAL Pricing sections are overwhelmingly a single unit rate —
 * `- **Price**: $0.04 per megapixels`, `Your request will cost **$0.08** per
 * image.`, `**$0.045/sec**`. Compile those without an LLM (issue #70); only
 * the genuinely multi-rate pages fall through to the extract model.
 */
import { compileUnitCard } from '@modelschemas/rate-card'
import type { RateCard } from '@modelschemas/rate-card'

import { compileFalImageTokenCard } from './fal-image-token-rate.ts'
import type { FalImageTokenNotes } from './fal-image-token-rate.ts'
import { compileFalTokenCard } from './fal-token-rate.ts'

/** `$0.04`, `$**0.04**`, `**0.17** $` — FAL emits all three. */
const MONEY = String.raw`(?:\$[ \t]*\*{0,2}[ \t]*([0-9]+(?:\.[0-9]+)?)[ \t]*\*{0,2}|\*{0,2}[ \t]*([0-9]+(?:\.[0-9]+)?)[ \t]*\*{0,2}[ \t]*\$)`

function moneyRe(): RegExp {
  return new RegExp(MONEY, 'g')
}

function amountOf(match: RegExpExecArray): number {
  return Number(match[1] ?? match[2])
}

/** Every positive USD amount named anywhere in the section. */
export function usdAmounts(section: string): Array<number> {
  const found: Array<number> = []
  for (const match of section.matchAll(moneyRe())) {
    const amount = amountOf(match)
    if (Number.isFinite(amount) && amount > 0) found.push(amount)
  }
  return found
}

/** `$X per [N] <unit>` or `$X/<unit>`, the money in any of the three spellings.
 * Up to four words so "per output video second" still finds a known unit. */
const UNIT_RATE = new RegExp(
  `${MONEY}[ \\t]*(?:per[ \\t]+|/)\\*{0,2}[ \\t]*([0-9][0-9,]*)?[ \\t]*\\*{0,2}[ \\t]*([A-Za-z]+(?:[ \\t]+[A-Za-z]+){0,3})`,
  'gi',
)

/**
 * Unit phrase → the card's quantity param. Anything not listed falls
 * through to the LLM rather than being guessed at.
 */
const UNIT_PARAMS: Record<string, string> = {
  second: 'seconds',
  seconds: 'seconds',
  sec: 'seconds',
  secs: 'seconds',
  'compute second': 'compute_seconds',
  'compute seconds': 'compute_seconds',
  'gpu second': 'compute_seconds',
  'gpu seconds': 'compute_seconds',
  'input second': 'input_seconds',
  'input seconds': 'input_seconds',
  'audio second': 'audio_seconds',
  'audio seconds': 'audio_seconds',
  'video second': 'video_seconds',
  'video seconds': 'video_seconds',
  minute: 'minutes',
  minutes: 'minutes',
  'compute minute': 'compute_minutes',
  'compute minutes': 'compute_minutes',
  'audio minute': 'audio_minutes',
  'audio minutes': 'audio_minutes',
  image: 'images',
  images: 'images',
  megapixel: 'megapixels',
  megapixels: 'megapixels',
  character: 'characters',
  characters: 'characters',
  word: 'words',
  words: 'words',
  generation: 'generations',
  generations: 'generations',
  video: 'videos',
  videos: 'videos',
  frame: 'frames',
  frames: 'frames',
  page: 'pages',
  pages: 'pages',
  request: 'requests',
  requests: 'requests',
  run: 'requests',
  runs: 'requests',
}

export interface FalUnitRate {
  /** USD for `count` units. */
  amount: number
  count: number
  /** Card input param the quantity binds to. */
  param: string
  /** The line the rate was read from, for the example's `quote`. */
  quote: string
}

function lineAt(section: string, index: number): string {
  const start = section.lastIndexOf('\n', index) + 1
  const end = section.indexOf('\n', index)
  return section.slice(start, end < 0 ? section.length : end).trim()
}

function paramFor(unit: string): string | undefined {
  const words = unit
    .toLowerCase()
    .replace(/[ \t]+/g, ' ')
    .trim()
    .split(' ')
    .filter((word) => word.length > 0)
  let best: string | undefined
  let bestLen = 0
  for (let i = 0; i < words.length; i++) {
    const room = words.length - i
    for (let len = 1; len <= room && len <= 4; len++) {
      const param = UNIT_PARAMS[words.slice(i, i + len).join(' ')]
      if (param !== undefined && len > bestLen) {
        best = param
        bestLen = len
      }
    }
  }
  return best
}

/**
 * The section's single unit rate, or `null` when it names more than one
 * price, no price, or a unit we do not have a param for. Deliberately
 * fail-closed: a page with several rates is a table the LLM should read.
 */
/**
 * "For **$1.00**, you can run this model **25 times.**" restates the same
 * rate as a reciprocal. Drop it before counting distinct prices, or every
 * page carrying it would look multi-rate. The quote still comes from the
 * untouched text.
 */
const RECIPROCAL = /For[ \t]+\*{0,2}\$1(?:\.0{1,2})?\*{0,2}[^.]*\.(?:\*{0,2})/gi

/**
 * "Thinking-enabled requests run at 2×" (#764): a second rate with no
 * dollar amount of its own. `1920x1080` is a size, not a multiplier.
 */
const MULTIPLIER = /\d[ \t]*(?:×|x(?![\w]))/i

export function parseFalUnitRate(section: string): FalUnitRate | null {
  const amounts = usdAmounts(section.replace(RECIPROCAL, ''))
  if (amounts.length === 0) return null
  if (MULTIPLIER.test(section)) return null
  if (new Set(amounts).size > 1) return null

  let rate: FalUnitRate | null = null
  for (const match of section.matchAll(UNIT_RATE)) {
    const amount = amountOf(match)
    if (!Number.isFinite(amount) || amount <= 0) return null
    const param = paramFor(match[4] ?? '')
    if (param === undefined) return null
    const count = Number((match[3] ?? '1').replace(/,/g, ''))
    if (!Number.isFinite(count) || count <= 0) return null
    const next: FalUnitRate = {
      amount,
      count,
      param,
      quote: lineAt(section, match.index),
    }
    // A repeated sentence is fine; two different rates are a table.
    if (
      rate &&
      (rate.amount !== amount || rate.count !== count || rate.param !== param)
    ) {
      return null
    }
    rate ??= next
  }
  return rate
}

/**
 * Compile the section's unit rate into a card with a synthesized one-unit
 * example quoting the source line, so `verifyExamples` has something real
 * to check. `null` when the section is not this shape.
 */
/**
 * "per second of generated audio" (and `/sec` of output video): the
 * billed seconds are the length the request asks for as `duration`.
 * A bare "per second" is not, so a compute second stays usage-only (#763).
 */
function generatedMediaSeconds(section: string): boolean {
  return /(?:per|\/)\s*\**\s*sec(?:ond)?s?\b[^.\n]{0,80}\b(?:generated|output)\b/i.test(
    section,
  )
}

/**
 * Usage `seconds` priced as generated media, estimated from request
 * `duration` (and that field's schema default) when the caller has not
 * supplied the real output length.
 */
function withDurationEstimate(
  card: RateCard,
  section: string,
  requestProperties: ReadonlySet<string>,
  requestDefaults: ReadonlyMap<string, number> | undefined,
  source: RateCard['source'],
): RateCard {
  const seconds = card.inputs.seconds
  if (
    seconds?.kind !== 'number' ||
    seconds.bound !== 'usage' ||
    seconds.param !== 'seconds' ||
    !requestProperties.has('duration') ||
    !generatedMediaSeconds(section)
  ) {
    return card
  }
  const durationDefault = requestDefaults?.get('duration')
  return {
    ...card,
    inputs: {
      ...card.inputs,
      seconds: {
        param: 'seconds',
        bound: 'usage',
        kind: 'number',
        estimate: {
          inputs: {
            duration: {
              param: 'duration',
              kind: 'number',
              bound: 'request',
              ...(durationDefault !== undefined && durationDefault > 0
                ? { default: durationDefault }
                : {}),
            },
          },
          value: { var: 'duration' },
          source: { url: source.url, hash: source.hash },
        },
      },
    },
  }
}

export function compileFalUnitCard(
  section: string,
  requestProperties: ReadonlySet<string>,
  source: RateCard['source'],
  requestDefaults?: ReadonlyMap<string, number>,
): RateCard | null {
  const rate = parseFalUnitRate(section)
  if (rate === null) return null
  const card = compileUnitCard(
    {
      quantity: {
        param: rate.param,
        // Only a real request field may be request-bound (#68); everything
        // else is a usage quantity the caller supplies.
        bound: requestProperties.has(rate.param) ? 'request' : 'usage',
      },
      rates: rate.amount / rate.count,
    },
    source,
  )
  if (card === null) return null
  return withDurationEstimate(
    {
      ...card,
      examples: [
        {
          params: { [rate.param]: rate.count },
          usd: rate.amount,
          quote: rate.quote,
        },
      ],
    },
    section,
    requestProperties,
    requestDefaults,
    source,
  )
}

/**
 * Unit-rate card when the Pricing section names a positive dollar amount
 * in a single known unit (issue #114). Empty text, all zeros, and
 * "see pricing page" name no amount, so they stay null. A named price the
 * unit-rate path cannot stand behind also stays null — no invented card.
 */
export function priceFalNamedSection(
  section: string,
  requestProperties: ReadonlySet<string>,
  source: RateCard['source'],
  notes?: FalImageTokenNotes,
  requestDefaults?: ReadonlyMap<string, number>,
): RateCard | null {
  if (usdAmounts(section).length === 0) return null
  // Unit rate first: a per-image line must not be reread as tokens.
  // Token sections name "units" or "tokens", which this unit list refuses.
  // Image per-1M text/image rates are neither shape (#761).
  return (
    compileFalUnitCard(section, requestProperties, source, requestDefaults) ??
    compileFalTokenCard(section, source) ??
    compileFalImageTokenCard(section, requestProperties, source, notes)
  )
}
