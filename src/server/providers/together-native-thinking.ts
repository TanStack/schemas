import { isCapabilityMap } from '#/lib/capabilities.ts'
/** Host-owned reasoning and replay evidence, independently of mode controls. */
import { z } from 'zod'

import {
  cachedDocs,
  markdownTableRows,
  tryDocs,
  unavailable,
} from './model-facts.ts'
import type { DocsRun } from './model-facts.ts'
import { fetchText, sha256Text } from './types.ts'
import type { ChatRequestMap } from './request-map.ts'
import type { ModelInfo } from './types.ts'

export const TOGETHER_KIMI_REPLAY_URL =
  'https://docs.together.ai/docs/kimi-k3-quickstart.md'
export const TOGETHER_DEEPSEEK_URL =
  'https://docs.together.ai/docs/deepseek-v4-quickstart.md'
export const TOGETHER_GLM_URL =
  'https://docs.together.ai/docs/glm-5.3-quickstart.md'
export const TOGETHER_NATIVE_REASONING_URL =
  'https://docs.together.ai/docs/inference/chat/reasoning.md'
interface Evidence {
  ids: Array<string>
  replay: Array<string>
  hash: string
  url: string
}
const normativeSentences = (text: string): string[] =>
  text
    .replace(/^> ?/gm, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<[^>]+>/g, '')
    .split(/[.!?]\s+|\n/)
    .map((sentence) => sentence.trim())
const modelsInSamples = (text: string): Array<string> => [
  ...new Set(
    [...text.matchAll(/model[=:]\s*["']([\w.+-]+\/[\w.+-]+)["']/g)].flatMap(
      (match) => (match[1] ? [match[1]] : []),
    ),
  ),
]
export function parseTogetherNativeThinking(
  markdown: string,
): Pick<Evidence, 'ids' | 'replay'> {
  const intro = markdown.split(/^## /m)[0] ?? ''
  const named = intro.match(/The model ID is `([^`]+)`/)?.[1]
  const ids = new Set<string>()
  if (named && /reasoning/i.test(intro)) ids.add(named)
  if (/Thinking is on by default/i.test(intro)) {
    for (const row of markdownTableRows(intro)) {
      if (!row[1]) continue
      const id = row[1].replace(/`/g, '').trim()
      if (/^[\w.+-]+\/[\w.+-]+$/.test(id)) ids.add(id)
    }
  }
  const replay = new Set<string>()
  const preserved =
    markdown.match(
      /^### Preserved thinking\s*\n([\s\S]*?)(?=^###? |(?![\s\S]))/m,
    )?.[1] ??
    markdown.match(
      /^## (?:Preserved thinking|Preserve thinking across turns)\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/m,
    )?.[1]
  if (
    preserved &&
    normativeSentences(preserved).some((sentence) =>
      /^When using preserved thinking, (?:include the unmodified|return the model's) `reasoning_content`/i.test(
        sentence,
      ),
    )
  ) {
    for (const id of modelsInSamples(preserved)) replay.add(id)
  }
  // This host explicitly names reasoning_content on the next request even
  // when its response uses the reasoning alias. Scope to the page's own ID.
  if (
    named &&
    normativeSentences(markdown).some((sentence) =>
      /^For multi-turn function calling, pass the assistant message's reasoning trace back/i.test(
        sentence,
      ),
    ) &&
    normativeSentences(markdown).some((sentence) =>
      /^Include the assistant message's `content`, `reasoning_content`, and `tool_calls`/i.test(
        sentence,
      ),
    )
  )
    replay.add(named)
  const history = markdown.match(
    /^## Preserve the thinking history\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/m,
  )?.[1]
  if (
    named &&
    history &&
    history
      .replace(/```[\s\S]*?```/g, '')
      .split(/[.!?]\s+|\n/)
      .some((sentence) =>
        sentence
          .trim()
          .startsWith(
            'Return the complete assistant message on every turn, `reasoning_content` included',
          ),
      ) &&
    modelsInSamples(history).includes(named)
  )
    replay.add(named)
  return { ids: [...ids], replay: [...replay] }
}
const NATIVE_THINKING = z.object({
  ids: z.array(z.string()),
  replay: z.array(z.string()),
  hash: z.string(),
  url: z.string(),
})

// Not TOGETHER_DEEPSEEK_URL: Together retired that page, and it redirects to
// the serverless catalogue, which states none of these facts.
export const TOGETHER_NATIVE_THINKING_URLS = [
  TOGETHER_GLM_URL,
  TOGETHER_NATIVE_REASONING_URL,
  TOGETHER_KIMI_REPLAY_URL,
] as const

/** One native-thinking page, loaded through `cached`. Throws on no evidence. */
export function loadTogetherNativeThinkingPage(
  cached: typeof cachedDocs,
  kv: KVNamespace | undefined,
  url: string,
): Promise<Evidence> {
  return cached(
    kv,
    `${url}#native-thinking`,
    async () => {
      const markdown = await fetchText(url, {
        signal: AbortSignal.timeout(20_000),
      })
      const facts = parseTogetherNativeThinking(markdown)
      if (!facts.ids.length && !facts.replay.length)
        throw new Error(
          `together native thinking: parsed no evidence from ${url}`,
        )
      return { ...facts, url, hash: await sha256Text(markdown) }
    },
    NATIVE_THINKING,
  )
}

/** Every native-thinking page; one that fails rejects the whole load. */
export async function togetherNativeThinking(
  kv?: KVNamespace,
): Promise<Array<Evidence>> {
  return Promise.all(
    TOGETHER_NATIVE_THINKING_URLS.map((url) =>
      loadTogetherNativeThinkingPage(cachedDocs, kv, url),
    ),
  )
}

/**
 * The `listModels` load: each page goes through `tryDocs`, so a page that
 * fails or parses nothing is counted in `run` and reported as a docs
 * failure instead of failing the whole poll. `complete` is false when any
 * page is missing from `docs`.
 */
export async function togetherNativeThinkingDocs(
  run: DocsRun,
  kv?: KVNamespace,
): Promise<{ docs: Array<Evidence>; complete: boolean }> {
  const loaded = await Promise.all(
    TOGETHER_NATIVE_THINKING_URLS.map((url) =>
      tryDocs(run, url, (cached) =>
        loadTogetherNativeThinkingPage(cached, kv, url),
      ),
    ),
  )
  const docs = loaded.filter((doc): doc is Evidence => doc !== null)
  return { docs, complete: docs.length === loaded.length }
}
export function applyTogetherNativeThinking(
  model: ModelInfo,
  docs: Array<Evidence>,
  complete = true,
): ModelInfo {
  if (model.activity !== 'chat') return model
  const reason = docs.find((doc) => doc.ids.includes(model.rawId))
  const replay = docs.find((doc) => doc.replay.includes(model.rawId))
  // A page that failed may be the one stating this row's reasoning flag or
  // replay field: keep the stored value unless this poll already read one.
  // `unavailable` covers the whole fact and wins over what the poll read.
  const statesReasoning =
    !!reason ||
    model.unsupportedCapabilities?.includes('reasoning') ||
    (isCapabilityMap(model.capabilities)
      ? model.capabilities.reasoning !== undefined
      : Array.isArray(model.capabilities) &&
        model.capabilities.includes('reasoning'))
  const statesReplay =
    !!replay || typeof model.requestMap?.replayReasoningContent === 'boolean'
  const lost: Array<'capabilities' | 'requestMap'> = complete
    ? []
    : [
        ...(statesReasoning ? [] : (['capabilities'] as const)),
        ...(statesReplay ? [] : (['requestMap'] as const)),
      ]
  const withLost = (row: ModelInfo): ModelInfo =>
    lost.length > 0
      ? { ...row, absent: { ...row.absent, ...unavailable(...lost).absent } }
      : row
  if (!reason && !replay) return withLost(model)
  if (replay && model.requestMap?.replayReasoningContent === false)
    throw new Error(
      'together: native replay contradicts existing explicit rejection',
    )
  const nativeReasoning = !!reason
  if (
    nativeReasoning &&
    (model.unsupportedCapabilities?.includes('reasoning') ||
      (isCapabilityMap(model.capabilities) &&
        model.capabilities.reasoning === false))
  ) {
    throw new Error(
      'together: native reasoning contradicts existing explicit rejection',
    )
  }
  const capabilities = isCapabilityMap(model.capabilities)
    ? { ...model.capabilities, reasoning: true }
    : [
        ...new Set([
          ...(Array.isArray(model.capabilities)
            ? (model.capabilities as Array<string>)
            : []),
          'reasoning',
        ]),
      ]
  const source = (doc: Evidence, path: string) => ({
    derivation: 'docs-derived' as const,
    sourceUrl: doc.url,
    sourceHash: doc.hash,
    path,
  })
  const map: ChatRequestMap | null =
    model.requestMap ??
    (replay
      ? {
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
        }
      : null)
  return withLost({
    ...model,
    ...(reason
      ? {
          capabilities,
        }
      : {}),
    requestMap: map && replay ? { ...map, replayReasoningContent: true } : map,
    factSources: {
      ...model.factSources,
      ...(reason
        ? {
            capabilities: {
              ...model.factSources?.capabilities,
              reasoning: source(reason, 'Native model reasoning'),
            },
          }
        : {}),
      ...(replay
        ? {
            requestMapFields: {
              ...model.factSources?.requestMapFields,
              replayReasoningContent: source(
                replay,
                'Preserved thinking / multi-turn function calling',
              ),
            },
          }
        : {}),
    },
  })
}
