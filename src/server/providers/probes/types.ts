/**
 * A served probe fact older than `PROBE_STALE_DAYS` is still served;
 * `GET /v1/status` counts those as `staleProbes`.
 */
export const PROBE_STALE_DAYS = 90

/** Facts the generic `chat/completions` probe can state (issue #717). */
export type ProbedFact =
  | 'maxOutput'
  | 'contextWindow'
  | 'replayReasoningContent'
  | 'reasoning.mandatory'
  | 'reasoning.efforts'

/** A level list is compared in the order the provider gave it. */
export type ProbeValue = number | boolean | Array<string>

export function sameProbeValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * A probed fact the catalog may serve: two decided observations from
 * separate runs agreed (`servedProbeFacts`). Built from `probe_observations`
 * rows the Worker wrote from its own live responses; never typed in.
 */
export interface ServedProbeFact {
  provider: string
  /** Catalog raw id. Never applies to another id in the family. */
  model: string
  fact: ProbedFact
  value: ProbeValue
  /** Endpoint id the row must bind for the fact to apply. */
  route: string
  /** `YYYY-MM-DD` of the newer agreeing observation. */
  verifiedAt: string
  /** The endpoint the probe called. No secrets. */
  sourceUrl: string
}

const DAY_MS = 86_400_000

export function probeAgeDays(verifiedAt: string, now: Date): number {
  const verified = Date.parse(`${verifiedAt}T00:00:00.000Z`)
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  )
  if (!Number.isFinite(verified)) return Number.POSITIVE_INFINITY
  return Math.floor((today - verified) / DAY_MS)
}

/** Age strictly greater than `PROBE_STALE_DAYS`. The boundary day still counts as current. */
export function probeIsStale(verifiedAt: string, now = new Date()): boolean {
  return probeAgeDays(verifiedAt, now) > PROBE_STALE_DAYS
}
