/**
 * An `estimate` for a FAL card billed on a usage-bound `minutes` lever
 * (issue #765). The request schema has media URLs, not a duration, so the
 * caller supplies the lengths.
 *
 * Sync's billing page states the one length this will stand behind: with
 * `sync_mode: "cut_off"`, the processed duration is the shorter of the
 * video and audio tracks. Other modes have no published length. A page
 * that no longer says so throws, and the caller leaves the cards as they
 * are. Seconds divided by 60 is the unit the Pricing line already uses.
 *
 * One media URL needs no Sync page: that track's length is the only one
 * the request has. A real `duration` property, or a section that also
 * bills inputs or references, gets no estimate.
 */
import type { RateCard, RateCardEstimate } from '@modelschemas/rate-card'

import { sha256Text } from '#/server/providers/types.ts'

export const SYNC_BILLING_URL = 'https://sync.so/docs/product/billing.md'

export interface FalMinutesDocs {
  /** The cut_off paragraph and where it was read. */
  source: RateCardEstimate['source']
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The paragraph that states cut_off bills the shorter track. Throws when
 * that sentence is gone: a shorter-track estimate would then be invented.
 */
export function syncCutOffMethod(markdown: string): string {
  const block = markdown.match(
    /[^\n]*sync_mode:\s*"cut_off"[^\n]*shorter of the video and audio tracks[\s\S]*?bills \d+ seconds\./i,
  )?.[0]
  if (block === undefined) {
    throw new Error(
      `cut_off shorter-track billing not found at ${SYNC_BILLING_URL}`,
    )
  }
  return block.trim()
}

/** The billing page, or a throw naming the failure. */
export async function loadFalMinutesDocs(
  fetchText: (url: string) => Promise<string | null | { status: number }>,
): Promise<FalMinutesDocs> {
  const body = await fetchText(SYNC_BILLING_URL)
  if (typeof body !== 'string') {
    throw new Error(
      `fetch ${SYNC_BILLING_URL}: ${body === null ? '404' : String(body.status)}`,
    )
  }
  const method = syncCutOffMethod(body)
  return {
    source: { url: SYNC_BILLING_URL, hash: await sha256Text(method) },
  }
}

/** The Pricing line that names the minutes unit, for a one-track estimate. */
export function minutesUnitLine(section: string): string {
  return section.match(/^.*\bper minutes?\b.*$/im)?.[0]?.trim() ?? section
}

/** String names a schema enum lists, across `anyOf` / `oneOf`. */
function enumNames(schema: unknown): Array<string> | null {
  if (!isRecord(schema)) return null
  const lists = [
    schema,
    ...(Array.isArray(schema.anyOf) ? (schema.anyOf as Array<unknown>) : []),
    ...(Array.isArray(schema.oneOf) ? (schema.oneOf as Array<unknown>) : []),
  ].flatMap((node) =>
    isRecord(node) && Array.isArray(node.enum)
      ? [node.enum as Array<unknown>]
      : [],
  )
  if (lists.length === 0) return null
  return lists.flat().filter((name) => typeof name === 'string')
}

/**
 * The card's lone usage-bound `minutes` number, when it has no default.
 * Anything else states a bill this estimate does not cover.
 */
function minutesLever(card: RateCard) {
  const inputs = Object.entries(card.inputs)
  const [name, input] = inputs[0] ?? []
  if (
    inputs.length !== 1 ||
    name === undefined ||
    input?.kind !== 'number' ||
    input.param !== 'minutes' ||
    input.bound !== 'usage' ||
    input.default !== undefined
  ) {
    return null
  }
  return { name, input }
}

/** A section that bills minutes beyond the output (inputs, references). */
const BILLS_INPUTS = /\b(?:input|reference)/i

/**
 * `card` with its minutes estimate set from this endpoint's media fields,
 * or with a copied estimate removed when this schema gives nothing to
 * estimate from. Any other card comes back untouched. `source` is the
 * cut_off paragraph for two tracks, or the Pricing line for one.
 */
export function withMinutesEstimate(
  card: RateCard,
  section: string,
  requestProperties: Record<string, unknown>,
  source: RateCardEstimate['source'],
): RateCard {
  const lever = minutesLever(card)
  if (lever === null) return card
  const { estimate: _old, ...plain } = lever.input
  const set = (estimate?: RateCardEstimate): RateCard => ({
    ...card,
    inputs: { [lever.name]: estimate ? { ...plain, estimate } : plain },
  })

  const has = (name: string) => requestProperties[name] !== undefined
  if (
    BILLS_INPUTS.test(section) ||
    has('duration') ||
    (!has('video_url') && !has('audio_url'))
  ) {
    return set()
  }

  const video = has('video_url')
  const audio = has('audio_url')
  const durations: RateCardEstimate['inputs'] = {
    ...(video
      ? { video_duration: { param: 'video_duration', kind: 'number' as const } }
      : {}),
    ...(audio
      ? { audio_duration: { param: 'audio_duration', kind: 'number' as const } }
      : {}),
  }
  const seconds = video
    ? audio
      ? { min: [{ var: 'video_duration' }, { var: 'audio_duration' }] }
      : { var: 'video_duration' }
    : { var: 'audio_duration' }

  if (video && audio) {
    const syncMode = requestProperties.sync_mode
    const modes = enumNames(syncMode)
    // Only cut_off has a published length. loop, bounce, silence and
    // remap are refused by the enum, so the caller passes `minutes`.
    if (modes === null || !modes.includes('cut_off')) return set()
    const stated = isRecord(syncMode) ? syncMode.default : undefined
    durations.sync_mode = {
      param: 'sync_mode',
      kind: 'enum',
      values: ['cut_off'],
      ...(stated === 'cut_off' ? { default: 'cut_off' } : {}),
    }
  }

  return set({
    inputs: durations,
    value: { '/': [seconds, 60] },
    source,
  })
}
