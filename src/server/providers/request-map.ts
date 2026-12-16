import { effortLevelMapSchema } from '#/server/api-schemas.ts'
import type {
  ChatRequestMap,
  EffortLevelMap,
  ThinkingRequest,
} from '#/server/api-schemas.ts'

export type { ChatRequestMap, EffortLevelMap, ThinkingRequest }

export const SHARED_EFFORT_LEVELS = effortLevelMapSchema.keyof().options

export type SharedEffortLevel = (typeof SHARED_EFFORT_LEVELS)[number]

const OPENAI_ON = { reasoning_effort: 'high' }
const DEEPSEEK_ON = {
  thinking: { type: 'enabled' },
  reasoning_effort: 'high',
}
const DEEPSEEK_OFF = { thinking: { type: 'disabled' } }
const GLM_ON = { thinking: { type: 'enabled', clear_thinking: false } }
const GLM_OFF = { thinking: { type: 'disabled' } }
const QWEN_ON = { enable_thinking: true }
const VLLM_QWEN_ON = {
  chat_template_kwargs: { enable_thinking: true, preserve_thinking: true },
}
const KIMI_ON = { thinking: { type: 'enabled' } }
const KIMI_OFF = { thinking: { type: 'disabled' } }
const MINIMAX_ON = { thinking: { type: 'adaptive' } }
const MINIMAX_OFF = { thinking: { type: 'disabled' } }

/** `openai/gpt-5.1`: off is sent as "none"; minimal, xhigh, and max are omitted. */
const GPT_51_LEVELS: EffortLevelMap = {
  off: 'none',
  minimal: null,
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: null,
  max: null,
}

/**
 * SambaNova `ChatCompletionRequest.reasoning_effort`: low, medium, high.
 * The enum has no off.
 * https://raw.githubusercontent.com/sambanova/sambanova-inference-api-spec/refs/heads/main/openapi.documented.json
 */
const SAMBANOVA_LEVELS: EffortLevelMap = {
  off: null,
  minimal: null,
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: null,
  max: null,
}

/** `minimax/MiniMax-M3.1-Flash-Preview`: the spec's `reasoning_effort` enum. It cannot stop thinking. */
const MINIMAX_M31_FLASH_LEVELS: EffortLevelMap = {
  off: null,
  minimal: null,
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
}

/** `deepseek/deepseek-flash`: only low, high, and max. medium is omitted. */
const DEEPSEEK_FLASH_LEVELS: EffortLevelMap = {
  off: null,
  minimal: null,
  low: 'low',
  medium: null,
  high: 'high',
  xhigh: null,
  max: 'max',
}

/** `kimi-k3`: the spec's `reasoning_effort` enum. It cannot stop thinking. */
const KIMI_K3_LEVELS: EffortLevelMap = {
  off: null,
  minimal: null,
  low: 'low',
  medium: null,
  high: 'high',
  xhigh: null,
  max: 'max',
}

/**
 * Moonshot's per-model chat schemas, by exact id: `kimi-k3` takes
 * `reasoning_effort` and always thinks, `kimi-k2.7-code` takes only
 * `thinking.type: enabled`, `kimi-k2.6` also takes `disabled`. An id the
 * spec does not map stays null.
 */
function kimiThinking(rawId: string): ThinkingRequest | null {
  switch (rawId) {
    case 'kimi-k3':
      return { on: OPENAI_ON, off: null, levels: KIMI_K3_LEVELS }
    case 'kimi-k2.7-code':
    case 'kimi-k2.7-code-highspeed':
      return { on: KIMI_ON, off: null, levels: null }
    case 'kimi-k2.6':
      return { on: KIMI_ON, off: KIMI_OFF, levels: null }
    default:
      return null
  }
}

/** `zai/glm-5.2`: only high and max. */
const GLM_52_LEVELS: EffortLevelMap = {
  off: null,
  minimal: null,
  low: null,
  medium: null,
  high: 'high',
  xhigh: null,
  max: 'max',
}

/**
 * `zai/glm-5.3` and `glm-5.3-flash`: only low, high, and max; any other
 * value is an error (docs.z.ai/guides/capabilities/thinking).
 */
const GLM_53_LEVELS: EffortLevelMap = {
  off: null,
  minimal: null,
  low: 'low',
  medium: null,
  high: 'high',
  xhigh: null,
  max: 'max',
}

/**
 * Series the Z.AI spec names under `tool_stream`
 * (docs.z.ai/openapi.json, ChatCompletionTextRequest). The vision request
 * has no such field; for `glm-5.3-flash` and `glm-5.3-flashx` the source is
 * docs.z.ai/guides/vlm/glm-5.3-flash ("enabling both stream: true and
 * `tool_stream: true`").
 */
const GLM_TOOL_STREAM = [
  'glm-5.3',
  'glm-5.2',
  'glm-5.1',
  'glm-5',
  'glm-4.7',
  'glm-4.6',
]

export function blankRequestMap(
  partial: Partial<ChatRequestMap>,
): ChatRequestMap {
  return {
    thinking: null,
    maxTokensField: null,
    developerRole: null,
    replayReasoningContent: null,
    store: null,
    strictTools: null,
    sessionAffinity: null,
    cacheControl: null,
    toolStream: null,
    reasoningEffort: null,
    ...partial,
  }
}

function bareId(rawId: string): string {
  const slash = rawId.lastIndexOf('/')
  return slash === -1 ? rawId : rawId.slice(slash + 1)
}

function matches(rawId: string, name: string): boolean {
  const bare = bareId(rawId)
  return bare === name || bare.startsWith(`${name}-`)
}

function levelsFor(providerId: string, rawId: string): EffortLevelMap | null {
  if (providerId === 'openai' && matches(rawId, 'gpt-5.1')) return GPT_51_LEVELS
  if (
    (providerId === 'minimax' || providerId === 'minimax-cn') &&
    matches(rawId, 'MiniMax-M3.1-Flash-Preview')
  ) {
    return MINIMAX_M31_FLASH_LEVELS
  }
  if (providerId === 'deepseek' && matches(rawId, 'deepseek-flash')) {
    return DEEPSEEK_FLASH_LEVELS
  }
  if (providerId === 'zai' || providerId === 'glm') {
    if (matches(rawId, 'glm-5.2')) return GLM_52_LEVELS
    if (matches(rawId, 'glm-5.3')) return GLM_53_LEVELS
  }
  return null
}

function withLevels(
  thinking: ThinkingRequest,
  providerId: string,
  rawId: string,
): ThinkingRequest {
  const levels = levelsFor(providerId, rawId)
  return levels === null ? thinking : { ...thinking, levels }
}

/**
 * Provider-wide request facts for one chat model. Model-specific level maps
 * override the provider's `thinking.levels`. Anything not verified stays null.
 */
export function chatRequestMap(
  providerId: string,
  rawId: string,
  activity: string | null | undefined,
): ChatRequestMap | null {
  if (activity !== 'chat') return null
  switch (providerId) {
    case 'openai':
      return blankRequestMap({
        thinking: withLevels(
          { on: OPENAI_ON, off: null, levels: null },
          providerId,
          rawId,
        ),
        maxTokensField: 'max_completion_tokens',
        developerRole: true,
        reasoningEffort: true,
      })
    case 'deepseek':
      return blankRequestMap({
        thinking: withLevels(
          { on: DEEPSEEK_ON, off: DEEPSEEK_OFF, levels: null },
          providerId,
          rawId,
        ),
        maxTokensField: 'max_tokens',
        developerRole: false,
        replayReasoningContent: true,
        reasoningEffort: true,
      })
    case 'zai':
    case 'glm':
      return blankRequestMap({
        // The spec's `thinking` is "GLM-4.5 series and higher" only, and
        // `thinking.type` is enabled | disabled, except that the GLM-5.3
        // and GLM-5.3-FLASH series "can only be enabled".
        thinking: matches(rawId, 'glm-4-32b')
          ? null
          : withLevels(
              {
                on: GLM_ON,
                off: matches(rawId, 'glm-5.3') ? null : GLM_OFF,
                levels: null,
              },
              providerId,
              rawId,
            ),
        maxTokensField: 'max_tokens',
        developerRole: false,
        toolStream: GLM_TOOL_STREAM.some((name) => matches(rawId, name))
          ? true
          : null,
        // `reasoning_effort` is "supported by GLM-5.2 and above"; the spec
        // does not say what older models do with it.
        reasoningEffort: levelsFor(providerId, rawId) === null ? null : true,
      })
    case 'qwen':
      return blankRequestMap({
        thinking: withLevels(
          { on: QWEN_ON, off: null, levels: null },
          providerId,
          rawId,
        ),
        developerRole: false,
      })
    // From MiniMax's chat spec, not probed: `max_tokens` is deprecated, the
    // role enum has no `developer`, and every model takes adaptive thinking.
    // `disabled` skips thinking on MiniMax-M3 only: M3.1-Flash-Preview
    // answers 400 and the M2 models ignore it. The China platform's chat
    // spec states the same of the same ids. On the global platform the
    // third-party `DeepSeek-Flash` also takes `disabled` (Compare Models,
    // https://platform.minimax.io/docs/guides/text-models-matrix.md), and
    // a Chat Completions turn is replayed with its `reasoning_content`
    // ("Append the full `response_message` object (including
    // `reasoning_content` and `tool_calls`)",
    // https://platform.minimax.io/docs/guides/text-generation.md and
    // https://platform.minimax.io/docs/api-reference/text-openai-api.md).
    case 'minimax':
    case 'minimax-cn':
      return blankRequestMap({
        thinking: withLevels(
          {
            on: MINIMAX_ON,
            off:
              matches(rawId, 'MiniMax-M3') ||
              (providerId === 'minimax' && matches(rawId, 'DeepSeek-Flash'))
                ? MINIMAX_OFF
                : null,
            levels: null,
          },
          providerId,
          rawId,
        ),
        maxTokensField: 'max_completion_tokens',
        developerRole: false,
        replayReasoningContent: providerId === 'minimax' ? true : null,
        reasoningEffort: true,
      })
    case 'vllm':
      return blankRequestMap({
        thinking: withLevels(
          { on: VLLM_QWEN_ON, off: null, levels: null },
          providerId,
          rawId,
        ),
        developerRole: false,
      })
    // Hugging Face's chat-completion schema names `max_tokens` only. The
    // rest depends on the routed provider, so it stays null.
    case 'huggingface':
      return blankRequestMap({ maxTokensField: 'max_tokens' })
    // From Moonshot's chat spec, not probed. The international and China
    // documents agree: `max_tokens` is deprecated for
    // `max_completion_tokens`, the role enum has no `developer`, and only
    // `kimi-k3` declares `reasoning_effort`. The spec does not say the other
    // models reject it, so that stays null. For `kimi-k3` Moonshot's OpenClaw
    // guide sets `maxTokensField: "max_tokens"` against the spec, so its
    // field stays null until probed.
    case 'moonshot':
    case 'moonshotai-cn':
      return blankRequestMap({
        thinking: kimiThinking(rawId),
        maxTokensField: rawId === 'kimi-k3' ? null : 'max_completion_tokens',
        developerRole: false,
        reasoningEffort: rawId === 'kimi-k3' ? true : null,
      })
    case 'grok':
      return blankRequestMap({
        developerRole: false,
        reasoningEffort: false,
      })
    // Cohere's `/v2/chat` spec: the output cap is `max_tokens`, the message
    // roles are user, assistant, system and tool, and the body has no
    // `reasoning_effort` (the API answers 422 to it and to `developer`).
    // `thinking` is null: only reasoning models take it, and this map is
    // not per capability.
    case 'cohere':
      return blankRequestMap({
        maxTokensField: 'max_tokens',
        developerRole: false,
        reasoningEffort: false,
      })
    // SambaNova's own chat schema, not the OpenAI document schemas are
    // generated from. `max_tokens` is what the guides send;
    // `max_completion_tokens` describes the same cap. Roles are system,
    // user, assistant, and tool. `reasoning_effort` is on the shared body
    // (low | medium | high) with no off value.
    // https://raw.githubusercontent.com/sambanova/sambanova-inference-api-spec/refs/heads/main/openapi.documented.json
    case 'sambanova':
      return blankRequestMap({
        thinking: {
          on: { reasoning_effort: 'high' },
          off: null,
          levels: SAMBANOVA_LEVELS,
        },
        maxTokensField: 'max_tokens',
        developerRole: false,
        reasoningEffort: true,
      })
    default:
      return null
  }
}
