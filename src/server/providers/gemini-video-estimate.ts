/**
 * An `estimate` for Gemini video output tokens (issue #765).
 *
 * Google's Omni footnote prices video output, not the prompt: tokens per
 * second of a named resolution, times the clip length. `duration` on the
 * request is `"3s"` … `"15s"` (the model page's Output video range). There
 * is no published tokens-per-second rate for `input_tokens`, so that lever
 * is not estimated.
 *
 * A footnote that talks about tokens per second but yields no rates is
 * `unreadable`: the caller keeps the stored card rather than writing one
 * that dropped a rate. A section with no such sentence is `none`.
 */
import type { Expr, RateCard, RateCardEstimate } from '@modelschemas/rate-card'

export const GEMINI_OMNI_MODEL_PAGE_URL =
  'https://aistudio.google.com/docs/models/gemini-omni-flash.md'
export const GEMINI_OMNI_GUIDE_URL = 'https://aistudio.google.com/docs/omni.md'

const RESOLUTION = String.raw`\d+p|4k`

/** `5,792 tokens per second of 720p video`. */
const OF_VIDEO = new RegExp(
  String.raw`([\d,]+)\s+tokens per second of\s+(${RESOLUTION})\s+video`,
  'gi',
)

/** `360p … 1,931 tokens/s`, including a capital `4K`. */
const SLASH = new RegExp(
  String.raw`(${RESOLUTION})\b[^.;\n]*?([\d,]+)\s+tokens/s`,
  'gi',
)

const MENTIONS_RATES = new RegExp(
  String.raw`tokens per second of\s+(?:${RESOLUTION})|tokens/s`,
  'i',
)

export type VideoOutputBilling =
  | { status: 'none' }
  | { status: 'unreadable' }
  | {
      status: 'rates'
      /** Resolution label as the guide spells it (`4k`, not `4K`). */
      tokensPerSecond: Record<string, number>
      /** The footnote paragraph the rates were read from. */
      quote: string
    }

function take(
  rates: Record<string, number>,
  resolution: string,
  raw: string,
): boolean {
  const value = Number(raw.replace(/,/g, ''))
  if (!Number.isInteger(value) || value <= 0) return false
  const key = resolution.toLowerCase()
  const prior = rates[key]
  if (prior !== undefined && prior !== value) return false
  rates[key] = value
  return true
}

/** Video-output tokens per second stated in one pricing section. */
export function parseVideoOutputBilling(section: string): VideoOutputBilling {
  if (!MENTIONS_RATES.test(section)) return { status: 'none' }
  const rates: Record<string, number> = {}
  let start = section.length
  let end = 0
  const note = (index: number, length: number) => {
    start = Math.min(start, index)
    end = Math.max(end, index + length)
  }
  for (const match of section.matchAll(OF_VIDEO)) {
    const count = match[1]
    const resolution = match[2]
    if (count === undefined || resolution === undefined) continue
    if (!take(rates, resolution, count)) return { status: 'unreadable' }
    note(match.index, match[0].length)
  }
  for (const match of section.matchAll(SLASH)) {
    const resolution = match[1]
    const count = match[2]
    if (resolution === undefined || count === undefined) continue
    if (!take(rates, resolution, count)) return { status: 'unreadable' }
    note(match.index, match[0].length)
  }
  if (Object.keys(rates).length === 0) return { status: 'unreadable' }
  const paragraphEnd = section.slice(end).search(/\n\s*\n/)
  const quote = section
    .slice(start, paragraphEnd < 0 ? section.length : end + paragraphEnd)
    .trim()
  return { status: 'rates', tokensPerSecond: rates, quote }
}

/** `"Ns"` for each whole second the model page's Output video range names. */
export function clipSeconds(
  minSeconds: number,
  maxSeconds: number,
): Record<string, number> {
  const seconds: Record<string, number> = {}
  for (let second = minSeconds; second <= maxSeconds; second++) {
    seconds[`${String(second)}s`] = second
  }
  return seconds
}

export interface OmniEstimateDefaults {
  duration?: string
  resolution?: string
}

/**
 * Defaults the Omni guide states (`"10s"`, `"720p"`). A sentence that is
 * gone leaves the input required; a missing default is not a guessed one.
 */
export function parseOmniEstimateDefaults(guide: string): OmniEstimateDefaults {
  const duration = guide.match(/defaults to (\d+) seconds/i)?.[1]
  const resolution = guide.match(/default resolution is (\d+p|4k)/i)?.[1]
  return {
    ...(duration !== undefined ? { duration: `${duration}s` } : {}),
    ...(resolution !== undefined
      ? { resolution: resolution.toLowerCase() }
      : {}),
  }
}

export interface VideoOutputEstimateSpec {
  tokensPerSecond: Record<string, number>
  /** `"10s"` → 10, the durations this model's page states. */
  seconds: Record<string, number>
  defaults: OmniEstimateDefaults
  source: RateCardEstimate['source']
}

/**
 * `video_output_tokens` estimated as tokens/second × seconds. The lever's
 * `default: 0` is removed (an estimate and a default cannot both stand).
 * On this card only, omitted `input_tokens` and `output_tokens` default to
 * 0, so a duration-only call matches the published clip price. A supplied
 * count still wins. The card is unchanged when it has no video-output lever.
 */
export function withVideoOutputEstimate(
  card: RateCard,
  spec: VideoOutputEstimateSpec,
): RateCard {
  const lever = card.inputs.video_output_tokens
  if (lever?.kind !== 'number') return card
  const { default: _default, estimate: _old, ...plain } = lever
  const durationDefault =
    spec.defaults.duration !== undefined &&
    spec.seconds[spec.defaults.duration] !== undefined
      ? spec.defaults.duration
      : undefined
  const resolutionDefault =
    spec.defaults.resolution !== undefined &&
    spec.tokensPerSecond[spec.defaults.resolution] !== undefined
      ? spec.defaults.resolution
      : undefined
  const seconds: Expr = {
    lookup: { table: 'video_seconds', keys: [{ var: 'duration' }] },
  }
  const perSecond: Expr = {
    lookup: {
      table: 'video_tokens_per_second',
      keys: [{ var: 'resolution' }],
    },
  }
  const inputs: RateCard['inputs'] = { ...card.inputs }
  for (const name of ['input_tokens', 'output_tokens'] as const) {
    const input = inputs[name]
    if (input?.kind === 'number' && input.estimate === undefined) {
      inputs[name] = { ...input, default: 0 }
    }
  }
  inputs.video_output_tokens = {
    ...plain,
    estimate: {
      inputs: {
        duration: {
          param: 'duration',
          kind: 'enum',
          values: Object.keys(spec.seconds),
          ...(durationDefault !== undefined
            ? { default: durationDefault }
            : {}),
        },
        resolution: {
          param: 'resolution',
          kind: 'enum',
          values: Object.keys(spec.tokensPerSecond),
          ...(resolutionDefault !== undefined
            ? { default: resolutionDefault }
            : {}),
        },
      },
      value: { '*': [seconds, perSecond] },
      source: spec.source,
    },
  }
  return {
    ...card,
    inputs,
    tables: {
      ...card.tables,
      video_seconds: spec.seconds,
      video_tokens_per_second: spec.tokensPerSecond,
    },
  }
}
