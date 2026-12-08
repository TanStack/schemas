/**
 * OpenAI-compatible chat parameters from Model Studio's own markdown.
 * The page is one HTML table inside the doc; its cells may carry MDX
 * attributes (`<td style={{ ... }}>`). A zero-row parse throws.
 * A parameter whose description limits it to some models is not stamped
 * on every chat row.
 */
import { dashscopeDocText } from './dashscope-model-limits.ts'
import type { ChatRequestMap } from './request-map.ts'
import { sha256Text } from './types.ts'

export const DASHSCOPE_COMPAT_URL =
  'https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope.md'

/** Request parameters with no model restriction, and the flag they name. */
const PARAM_TO_FLAG: Record<string, string> = {
  temperature: 'temperature',
  top_p: 'top_p',
  max_tokens: 'max_tokens',
  seed: 'seed',
  stop: 'stop',
}

/**
 * A limit to some models. Bare "only" is not one: top_p says "keeps only
 * the smallest set of tokens", and tools says type is currently only
 * "function".
 */
const RESTRICTED =
  /supported only on|currently supported models|currently supported only/i

export interface DashscopeCompatFacts {
  requestMap: ChatRequestMap
  flags: Array<string>
  sourceHash: string
  scope: DashscopeCompatScope
}

/**
 * Which listing ids the compat page names. `qwenLlm` is the generic Qwen
 * line. `qwenKinds` are the Qwen-VL style names. `families` are the other
 * names (DeepSeek, Kimi, GLM, MiniMax). `deny` is a family the page says
 * does not speak this protocol (Qwen-Audio).
 */
export interface DashscopeCompatScope {
  qwenLlm: boolean
  qwenKinds: Array<string>
  families: Array<string>
  deny: Array<string>
  /**
   * Families the Chinese page says a third party also supplies (直供), so
   * a `supplier/model` id of that family is covered too (#716).
   */
  thirdParty?: Array<string>
}

/**
 * Supported-models line from the compat page, checked 2026-12-08.
 * Qwen-Math and the Qwen-Audio denial sentence are gone (#867). Dropping
 * the denial does not name Qwen-Audio as supported, so a qwen-audio id
 * stays out. A page that still says it does not support the protocol
 * denies it the same way.
 */
export const DASHSCOPE_COMPAT_SCOPE = `Supported models: Qwen large language models (commercial and open-source versions), Qwen-VL, Qwen-Coder, Qwen-Omni, DeepSeek, Kimi, GLM, MiniMax.`

/** The Supported models line, plus a family the page says is not compatible. */
export function parseDashscopeCompatScope(
  markdown: string,
): DashscopeCompatScope {
  const line = markdown.match(/Supported models:\s*([^\n]+)/i)?.[1] ?? ''
  const items = line
    .replace(/\.\s*$/, '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '')
  const scope: DashscopeCompatScope = {
    qwenLlm: false,
    qwenKinds: [],
    families: [],
    deny: [],
  }
  if (/qwen-audio does not support/i.test(markdown)) scope.deny.push('audio')
  for (const item of items) {
    if (/qwen large language models/i.test(item)) {
      scope.qwenLlm = true
      continue
    }
    const words = item
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word !== '')
    if (words[0] === 'qwen' && words[1]) {
      scope.qwenKinds.push(words[1])
      continue
    }
    if (words[0]) scope.families.push(words[0])
  }
  return scope
}

/** True when this listing id is one of the compat page's supported models. */
export function dashscopeCompatCovers(
  rawId: string,
  scope: DashscopeCompatScope,
): boolean {
  const id = rawId.toLowerCase()
  const parts = id.split(/[^a-z0-9]+/).filter((part) => part !== '')
  const qwen = /^qwen[\d.]*$/.test(parts[0] ?? '')
  // `qwen2-audio-instruct` is Qwen-Audio too: the family has version digits.
  // The generic Qwen line does not name it. Cover it only when the
  // supported list says Qwen-Audio; a dropped denial is not support (#867).
  if (qwen && parts.includes('audio') && !scope.qwenKinds.includes('audio')) {
    return false
  }
  if (qwen && scope.deny.some((kind) => parts.includes(kind))) {
    return false
  }
  if (scope.qwenLlm && id.startsWith('qwen')) return true
  if (
    parts[0] === 'qwen' &&
    scope.qwenKinds.some((kind) => parts.includes(kind))
  ) {
    return true
  }
  if (scope.families.some((family) => id.startsWith(family))) return true
  // ponytail: any namespace counts once the page names a third-party
  // supplier for the family; the page gives suppliers in Chinese, not as
  // listing namespaces. Add a supplier → namespace read if one must not bind.
  const model = id.split('/')[1]
  return (
    model !== undefined &&
    (scope.thirdParty ?? []).some((family) => model.startsWith(family))
  )
}

interface CompatParam {
  name: string
  description: string
}

function cellText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\\_/g, '_')
    .replace(/\\\//g, '/')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The request table's own heading. Since 2026-12-08 that heading is
 * `Input Parameter Configuration`. A later link still says
 * `Request parameters` and sits after the response table, so a prose
 * search misses the table and throws (#867).
 */
const REQUEST_HEADING =
  /^#{1,6}[ \t]+(?:request parameters|input parameter configuration)\b/im
const RESPONSE_HEADING = /^#{1,6}[ \t]+response parameters\b/im

function requestSection(markdown: string): string {
  const start = markdown.search(REQUEST_HEADING)
  const end = markdown.search(RESPONSE_HEADING)
  if (start < 0 || end < start) {
    throw new Error(`${DASHSCOPE_COMPAT_URL}: no request-parameter section`)
  }
  return markdown.slice(start, end)
}

function parameters(section: string): Array<CompatParam> {
  const params: Array<CompatParam> = []
  for (const row of section.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    const rowHtml = row[1]
    if (!rowHtml) continue
    const cells = [...rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].flatMap(
      (cell) => {
        const html = cell[1]
        return html == null ? [] : [cellText(html)]
      },
    )
    const raw = cells[0]
    if (!raw || cells.length < 4) continue
    const name = raw.replace(/\s*\(optional\)\s*$/i, '').trim()
    if (!name || name.toLowerCase() === 'parameter') continue
    params.push({ name, description: cells[3] ?? '' })
  }
  if (params.length === 0) {
    throw new Error(`${DASHSCOPE_COMPAT_URL}: parsed 0 request parameters`)
  }
  return params
}

function maxTokensField(names: Set<string>): ChatRequestMap['maxTokensField'] {
  const max = names.has('max_tokens')
  const completion = names.has('max_completion_tokens')
  if (max && !completion) return 'max_tokens'
  if (completion && !max) return 'max_completion_tokens'
  if (!max && !completion) {
    throw new Error(
      `${DASHSCOPE_COMPAT_URL}: request table names no max-token field`,
    )
  }
  return null
}

/**
 * `Valid roles: system, user, assistant`, or since 2026-12-08
 * `the role can be set to system, user, or assistant`. Developer is
 * off only when a list is stated and omits it.
 */
function developerRole(messages: string | undefined): boolean | null {
  const listed =
    messages?.match(/valid roles:\s*([^.]+)/i)?.[1] ??
    messages?.match(/role can be set to\s*([^.]+)/i)?.[1]
  if (!listed) return null
  const roles = listed
    .split(/,| and /)
    .map((role) => role.trim().toLowerCase())
    .filter((role) => role !== '')
  if (roles.length === 0) return null
  return roles.includes('developer')
}

export async function parseDashscopeCompat(
  body: string,
): Promise<DashscopeCompatFacts> {
  const markdown = dashscopeDocText(body, DASHSCOPE_COMPAT_URL)
  const params = parameters(requestSection(markdown))
  const names = new Set(params.map((param) => param.name))
  const messages = params.find((param) => param.name === 'messages')
  const flags = params
    .filter(
      (param) =>
        PARAM_TO_FLAG[param.name] !== undefined &&
        !RESTRICTED.test(param.description),
    )
    .map((param) => PARAM_TO_FLAG[param.name] ?? param.name)
  return {
    requestMap: {
      thinking: null,
      maxTokensField: maxTokensField(names),
      developerRole: developerRole(messages?.description),
      replayReasoningContent: null,
      store: null,
      strictTools: null,
      sessionAffinity: null,
      cacheControl: null,
      toolStream: null,
      reasoningEffort: null,
    },
    flags,
    scope: parseDashscopeCompatScope(markdown),
    sourceHash: await sha256Text(markdown),
  }
}
