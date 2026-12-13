import type { ProbedFact, ProbeValue } from './types.ts'

/**
 * The generic probe for the OpenAI-style `chat/completions` wire (issue
 * #717). A provider opts in with one `ChatCompletionsProbe` in
 * `probes/index.ts`; the Worker's probe cron (`ingest/probe-facts.ts`)
 * picks the models and records each response in `probe_observations`.
 *
 * A value is recorded only from a response that states it: a 400 or 422
 * whose message gives the limit as a number, or names the field it
 * refuses. A 2xx states nothing, nor does a timeout, a 5xx, a rate limit,
 * an auth or billing error, or any message no rule below reads.
 */
export type ProbeKeyHeader = 'bearer' | 'api-key'

export interface ChatCompletionsProbe {
  provider: string
  /**
   * Full URL of the chat completions endpoint, or the public template
   * when `endpointEnv` builds the real one. No secrets. Served facts
   * cite this string.
   */
  url: string
  /**
   * Env var of the resource base (`https://<name>.openai.azure.com`).
   * The request URL is that origin plus `chatPath`. A missing or
   * non-https value skips the provider.
   */
  endpointEnv?: string
  /** Path appended to the endpoint origin. Required with `endpointEnv`. */
  chatPath?: string
  /** The endpoint id a catalog row binds (`schemaEndpointId`). */
  route: string
  /** Secret name of the key. The key itself is never in a file. */
  keyEnv: string
  /**
   * Where the key goes. `bearer` (default) is `Authorization: Bearer`.
   * `api-key` is Azure's resource-key header of that name.
   */
  keyHeader?: ProbeKeyHeader
  /**
   * Env var of stated `deployment=rawId` pairs. When the value is
   * non-empty it is the whole deployment map. A bare name is refused.
   */
  deploymentsEnv?: string
  /**
   * When `deploymentsEnv` is empty, GET the data-plane deployments
   * list and read `model` as the catalog rawId. An item with no
   * `model` is not probed.
   */
  deploymentList?: true
  /**
   * Resolved for one run: catalog rawId → deployment name sent as
   * `model`. Absent on the static list. A set map probes only its keys.
   */
  deployments?: ReadonlyMap<string, string>
  /**
   * A gateway or reseller. An error it forwards from an upstream states
   * nothing about its own row, so the cron never probes one. Clear it only
   * after real captured responses show the wording is the gateway's own.
   */
  gateway?: true
  /**
   * Opt in to the `off` check: whose refusal of `reasoning_effort: "none"`
   * is read, and only in that provider's own wording. Set it only when
   * that provider's level list is per model (not one enum shared by every
   * model, nor a gateway forwarding an upstream's 400) and
   * `reasoning_effort` is the model's only reasoning control. Without it
   * no `off` request is sent.
   */
  mandatoryRule?: MandatoryRule
  /**
   * The checks the cron sends, and only these: each must be one for which
   * a rule below reads this provider's own wording, shown by a captured
   * fixture. Every request is then an expected 400, never a billed
   * completion no rule can read.
   */
  checks: Array<ProbeCheck>
  /**
   * The body field that caps output tokens, when it is not `max_tokens`.
   * OpenAI's newer models refuse `max_tokens` by name (#846), which is a
   * 400 no rule reads.
   */
  tokensParam?: 'max_completion_tokens'
}

export type MandatoryRule = 'groq' | 'openai'
export type ProbeCheck = 'limits' | 'replay' | 'off'

/**
 * The URL a run requests. `endpointEnv` replaces the template in `url`
 * for the request only; served facts still cite `url`.
 */
export function chatProbeUrl(
  probe: ChatCompletionsProbe,
  secrets: object,
): { url: string } | { skip: string } {
  if (!probe.endpointEnv) return { url: probe.url }
  const raw = (secrets as Record<string, unknown>)[probe.endpointEnv]
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) return { skip: `${probe.endpointEnv} is not set` }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return { skip: `${probe.endpointEnv} is not a URL` }
  }
  if (parsed.protocol !== 'https:') {
    return { skip: `${probe.endpointEnv} must be https` }
  }
  const path = probe.chatPath
  if (!path?.startsWith('/')) {
    return { skip: `${probe.provider} has endpointEnv and no chatPath` }
  }
  const origin = parsed.origin
  const prefix = `${origin}${parsed.pathname}`.replace(/\/+$/, '')
  if (prefix.endsWith(path)) return { url: prefix }
  const v1 = '/openai/v1'
  if (prefix.endsWith(v1) && path.startsWith(`${v1}/`)) {
    return { url: `${prefix}${path.slice(v1.length)}` }
  }
  return { url: `${origin}${path}` }
}

/** Headers for one probe request. The key is not logged from here. */
export function probeAuthHeaders(
  key: string,
  keyHeader: ProbeKeyHeader = 'bearer',
): Record<string, string> {
  return {
    ...(keyHeader === 'api-key'
      ? { 'api-key': key }
      : { authorization: `Bearer ${key}` }),
    'content-type': 'application/json',
    'user-agent': 'modelschemas-probe/1',
  }
}

/** The checks one provider's run sends per model. `off` needs the opt-in. */
export function probeChecks(probe: ChatCompletionsProbe): Array<ProbeCheck> {
  return probe.checks.filter(
    (check) => check !== 'off' || probe.mandatoryRule !== undefined,
  )
}

/**
 * The facts each check can state. One `off` refusal states two (#850):
 * the level list is the model's own, and it has no off value.
 */
export const CHECK_FACTS: Record<ProbeCheck, Array<ProbedFact>> = {
  limits: ['maxOutput'],
  replay: ['replayReasoningContent'],
  off: ['reasoning.mandatory', 'reasoning.efforts'],
}

/** Far over any model's output cap, so a provider that checks it says so. */
const OVERSIZED_MAX_TOKENS = 10_000_000

/**
 * Every body streams and the prober cancels a 2xx unread. Cancelling does
 * not guarantee the provider stops billing; the real bound is the one-word
 * prompt (and a cap of one token on every check but `limits`). The cap is
 * sent as the provider's `tokensParam`.
 */
export function probeBody(
  check: ProbeCheck,
  model: string,
  tokensParam: 'max_tokens' | 'max_completion_tokens' = 'max_tokens',
): Record<string, unknown> {
  const hi = [{ role: 'user', content: 'hi' }]
  if (check === 'limits') {
    return {
      model,
      stream: true,
      messages: hi,
      [tokensParam]: OVERSIZED_MAX_TOKENS,
    }
  }
  if (check === 'replay') {
    return {
      model,
      stream: true,
      [tokensParam]: 1,
      messages: [
        ...hi,
        { role: 'assistant', content: 'ok', reasoning_content: 'x' },
        ...hi,
      ],
    }
  }
  return {
    model,
    stream: true,
    [tokensParam]: 1,
    messages: hi,
    reasoning_effort: 'none',
  }
}

export type ProbeOutcome =
  | {
      facts: Array<{ fact: ProbedFact; value: ProbeValue }>
      message: string
    }
  | { undecided: string }

/** The error text a provider put in the body, or null when it put none. */
export function errorMessage(body: string): string | null {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    return null
  }
  if (!json || typeof json !== 'object') return null
  const record = json as Record<string, unknown>
  const error = record.error
  if (error && typeof error === 'object') {
    const message = (error as Record<string, unknown>).message
    if (typeof message === 'string' && message) return message
  }
  if (typeof error === 'string' && error) return error
  if (typeof record.message === 'string' && record.message) {
    return record.message
  }
  // FastAPI / pydantic: `detail: [{ type, loc, msg }]`.
  if (Array.isArray(record.detail)) {
    const parts = record.detail.flatMap((item: unknown) => {
      if (!item || typeof item !== 'object') return []
      const { type, loc, msg } = item as Record<string, unknown>
      if (typeof msg !== 'string') return []
      const path = Array.isArray(loc) ? loc.join('.') : ''
      return [`${String(type)} at ${path}: ${msg}`]
    })
    if (parts.length > 0) return parts.join('; ')
  }
  return null
}

function statusReason(status: number): string | null {
  if (status === 0) return 'no response (network error or timeout)'
  if (status >= 200 && status < 300) return `${status}: a 2xx states nothing`
  if (status === 401 || status === 403) return `${status}: auth or permission`
  if (status === 402) return '402: billing'
  if (status === 404) return '404: model or route not found'
  if (status === 408) return '408: timeout'
  if (status === 429) return '429: rate limit or quota'
  if (status >= 500) return `${status}: server error`
  if (status !== 400 && status !== 422)
    return `${status}: not a validation error`
  return null
}

/**
 * A status that means the request failed, so it says nothing about the
 * model: `account` is the key, billing or quota (every further request to
 * that provider fails the same way), `request` is this one send. Any other
 * status is the provider's answer, decided or not.
 */
export function probeFailure(status: number): 'account' | 'request' | null {
  if (status === 401 || status === 402 || status === 403 || status === 429)
    return 'account'
  if (status === 0 || status === 408 || status >= 500) return 'request'
  return null
}

/** `'a', 'b'` or `` `a`, `b` `` → the quoted values. */
function quotedValues(text: string): Array<string> {
  return [...text.matchAll(/['`]([a-z_]+)['`]/g)].map((match) => match[1]!)
}

const OFF_VALUES = new Set(['none', 'off', 'disabled', 'disable'])

/**
 * The level list a 400 gave for this model's `reasoning_effort`, when it
 * refused `none`, read only in the opted-in provider's wording. Null when
 * the message is anything else.
 */
function refusedOffLevels(
  message: string,
  rule: MandatoryRule,
): Array<string> | null {
  const pattern =
    rule === 'openai'
      ? // "Unsupported value: 'reasoning_effort' does not support 'none'
        // with this model. Supported values are: 'minimal', 'low', ...".
        /'reasoning_effort' does not support 'none' with this model\. Supported values are: (.+)$/
      : // "`reasoning_effort` must be one of `low`, `medium`, or `high`".
        /^`reasoning_effort` must be one of (.+)$/
  const list = pattern.exec(message)?.[1]
  if (!list) return null
  const levels = quotedValues(list)
  return levels.length > 0 ? levels : null
}

/**
 * Reads one probe response. Pure: the only inputs are the check, the
 * status, the raw body and the provider's `mandatoryRule`. Each rule
 * matches a wording seen in a live response
 * (`fixtures/probe-responses.json`).
 */
export function classifyProbeResponse(
  check: ProbeCheck,
  status: number,
  body: string,
  mandatoryRule?: MandatoryRule,
): ProbeOutcome {
  if (check === 'off' && !mandatoryRule) {
    return { undecided: 'off: the provider has no mandatoryRule opt-in' }
  }
  const reason = statusReason(status)
  if (reason) return { undecided: reason }
  const message = errorMessage(body)
  if (!message) return { undecided: `${status} with no error message` }

  if (check === 'limits') {
    // OpenAI: "This model supports at most 16384 completion tokens".
    const openai = /This model supports at most (\d+) completion tokens/.exec(
      message,
    )
    // Groq: "`max_tokens` must be less than or equal to `65536`, the
    // maximum value for `max_tokens` is less than the `context_window`".
    const groq =
      /^`max_tokens` must be less than or equal to `(\d+)`, the maximum value for `max_tokens`/.exec(
        message,
      )
    const output = openai?.[1] ?? groq?.[1]
    if (output) {
      return {
        facts: [{ fact: 'maxOutput', value: Number(output) }],
        message,
      }
    }
    return { undecided: `${status} names no limit a rule reads: ${message}` }
  }

  if (check === 'replay') {
    // The assistant turn carried `reasoning_content` and the provider
    // refused that field by name: it takes no replay, so needs none.
    const pydantic =
      /extra_forbidden at body\.messages\.\d+\.assistant\.reasoning_content: /.test(
        message,
      )
    const groq = /property 'reasoning_content' is unsupported/.test(message)
    if (pydantic || groq) {
      return {
        facts: [{ fact: 'replayReasoningContent', value: false }],
        message,
      }
    }
    return {
      undecided: `${status} does not refuse reasoning_content by name: ${message}`,
    }
  }

  const levels = refusedOffLevels(message, mandatoryRule!)
  if (!levels) {
    return {
      undecided: `${status} does not list this model's reasoning_effort levels: ${message}`,
    }
  }
  if (levels.some((level) => OFF_VALUES.has(level))) {
    return { undecided: `${status} lists an off level: ${message}` }
  }
  // The model's own exhaustive level list, with no off value.
  return {
    facts: [
      { fact: 'reasoning.mandatory', value: true },
      { fact: 'reasoning.efforts', value: levels },
    ],
    message,
  }
}

const PROBE_TIMEOUT_MS = 20_000

/** Removes the key, and its leading and trailing fragments, from a message. */
export function redactKey(text: string, key: string): string {
  let out = text.replaceAll(key, '[key]')
  if (key.length >= 16) {
    out = out
      .replaceAll(key.slice(0, 8), '[key]')
      .replaceAll(key.slice(-6), '[key]')
  }
  return out
}

/** A 2xx body is cancelled unread: it states nothing, and it bills. */
export async function sendProbe(
  url: string,
  body: Record<string, unknown>,
  key: string,
  fetcher: typeof fetch = fetch,
  keyHeader: ProbeKeyHeader = 'bearer',
): Promise<{ status: number; text: string }> {
  try {
    const response = await fetcher(url, {
      method: 'POST',
      headers: probeAuthHeaders(key, keyHeader),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    if (response.ok) {
      await response.body?.cancel()
      return { status: response.status, text: '' }
    }
    return { status: response.status, text: await response.text() }
  } catch {
    // The error can quote the request; report only that it failed.
    return { status: 0, text: '' }
  }
}

/** GET for a mapping list. A 200 body is kept; a chat 2xx is not. */
export async function probeGet(
  url: string,
  key: string,
  keyHeader: ProbeKeyHeader = 'bearer',
  fetcher: typeof fetch = fetch,
): Promise<{ status: number; text: string }> {
  try {
    const response = await fetcher(url, {
      method: 'GET',
      headers: probeAuthHeaders(key, keyHeader),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    return { status: response.status, text: await response.text() }
  } catch {
    return { status: 0, text: '' }
  }
}
