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
export interface ChatCompletionsProbe {
  provider: string
  /** Full URL of the chat completions endpoint. No secrets. */
  url: string
  /** The endpoint id a catalog row binds (`schemaEndpointId`). */
  route: string
  /** Secret name of the bearer key. The key itself is never in a file. */
  keyEnv: string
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
export type ProbeCheck = 'limits' | 'replay' | 'off' | 'window'

/**
 * Serialized probe body, in bytes. `window` is an over-long prompt: the
 * cron does not send it when the body is larger than this (#875). One
 * megabyte is enough for the captured OpenAI wording and far under what
 * four requests (`PROBE_PROVIDER_BUDGET`) would add to an invocation.
 */
export const PROBE_BODY_BUDGET = 1024 * 1024

/** The checks one provider's run sends per model. `off` needs the opt-in. */
export function probeChecks(probe: ChatCompletionsProbe): Array<ProbeCheck> {
  return probe.checks.filter((check) => {
    if (check === 'off' && probe.mandatoryRule === undefined) return false
    // An over-long prompt past the body budget is not a request we send.
    if (
      check === 'window' &&
      !withinProbeBodyBudget(probeBodyBytes(check, 'm', probe.tokensParam))
    ) {
      return false
    }
    return true
  })
}

/**
 * The facts each check can state. One `off` refusal states two (#850):
 * the level list is the model's own, and it has no off value.
 */
export const CHECK_FACTS: Record<ProbeCheck, Array<ProbedFact>> = {
  limits: ['maxOutput'],
  replay: ['replayReasoningContent'],
  off: ['reasoning.mandatory', 'reasoning.efforts'],
  window: ['contextWindow'],
}

/** Far over any model's output cap, so a provider that checks it says so. */
const OVERSIZED_MAX_TOKENS = 10_000_000

/**
 * `hello` repeated. 768_006 characters is 128_001 of those words, which
 * OpenAI counted as 128_009 tokens on `gpt-4o-mini` and refused with the
 * context-length sentence (fixture `openai-window-gpt-4o-mini`, 2026-12-09).
 * Built once: the cron only sends `window` when a provider lists it.
 */
const WINDOW_PROMPT_CHARS = 768_006
let windowPromptCache: string | undefined

function windowPrompt(): string {
  windowPromptCache ??= 'hello '.repeat(WINDOW_PROMPT_CHARS / 6)
  return windowPromptCache
}

/** True when a serialized probe body may be sent. */
export function withinProbeBodyBudget(bytes: number): boolean {
  return bytes <= PROBE_BODY_BUDGET
}

/** Serialized body size. `probeChecks` drops `window` past `PROBE_BODY_BUDGET`. */
export function probeBodyBytes(
  check: ProbeCheck,
  model: string,
  tokensParam: 'max_tokens' | 'max_completion_tokens' = 'max_tokens',
): number {
  return JSON.stringify(probeBody(check, model, tokensParam)).length
}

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
  if (check === 'window') {
    return {
      model,
      stream: true,
      [tokensParam]: 1,
      messages: [{ role: 'user', content: windowPrompt() }],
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
 * (`fixtures/probe-responses.json`). `window` reads OpenAI's context-length
 * sentence only (#875).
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

  if (check === 'window') {
    // OpenAI: "This model's maximum context length is 128000 tokens.
    // However, your messages resulted in 128009 tokens."
    const openai = /This model's maximum context length is (\d+) tokens\./.exec(
      message,
    )
    if (openai?.[1]) {
      return {
        facts: [{ fact: 'contextWindow', value: Number(openai[1]) }],
        message,
      }
    }
    return {
      undecided: `${status} names no context window a rule reads: ${message}`,
    }
  }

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
): Promise<{ status: number; text: string }> {
  try {
    const response = await fetcher(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        'user-agent': 'modelschemas-probe/1',
      },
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
