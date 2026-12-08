import { z } from 'zod'

import { tryDocs, unavailable } from './model-facts.ts'
import type { DocsRun } from './model-facts.ts'
import { fetchText, sha256Text } from './types.ts'
import type { ModelInfo, FactSource } from './types.ts'

/**
 * Chat completion is a subtask of these two task pages. Hugging Face moved
 * the Recommended models lists off the chat guide and onto them (checked
 * 2026-12-04, #749), then replaced those lists with Available models, a hub
 * search that names no hosted model (checked 2026-12-08, #869).
 */
export const HF_REASONING_GUIDES = [
  'https://huggingface.co/docs/inference-providers/tasks/text-generation',
  'https://huggingface.co/docs/inference-providers/tasks/image-text-to-text',
] as const
/**
 * Cache key suffix for {@link HF_REASONING_GUIDES}. A bare-URL entry stored
 * the Recommended models id list. The pages no longer have that section.
 */
export const HF_REASONING_CACHE_SUFFIX = '#available-models'
function reasoningStatement(text: string): boolean {
  // A negation elsewhere in a description can qualify a later positive
  // phrase or describe a different model. Ambiguous prose remains unknown.
  if (
    /\b(?:not|no|without|never|cannot|doesn't|don't|lack|lacks|lacking|unsupported)\b/i.test(
      text,
    )
  )
    return false
  const clauses = text.split(/[.!?;]/)
  return clauses.some(
    (clause) =>
      !/\b(?:not|no|without|never|cannot|doesn't)\b/i.test(clause) &&
      /(?:reasoning (?:capabilities|based|vision language model|trace)|reasoning, and conversational capabilities|controllable thinking effort|shorter reasoning traces)/i.test(
        clause,
      ),
  )
}
/** A clean `owner/name` repo href. A search query or a hashed docs path is not one. */
function hostedRepoHref(section: string): boolean {
  for (const match of section.matchAll(
    /href="https:\/\/huggingface\.co\/([^"?#]+)"/g,
  )) {
    const parts = match[1]!.split('/')
    if (parts.length === 2 && parts.every((part) => part.length > 0)) {
      return true
    }
  }
  return false
}
export function parseHfHostedReasoning(html: string): Array<string> {
  const section = html.match(
    /id="recommended-models"[\s\S]*?<\/h3>([\s\S]*?)(?:<h2|$)/i,
  )?.[1]
  if (!section) {
    // The published replacement names no model. A repo link in that section
    // is a list this parser does not read, so it stays a failure.
    const available = html.match(
      /id="available-models"[\s\S]*?<\/h3>([\s\S]*?)(?:<h2|$)/i,
    )?.[1]
    if (available == null) {
      throw new Error('huggingface: native recommendation section missing')
    }
    if (hostedRepoHref(available)) {
      throw new Error(
        'huggingface: available models section names a hosted model',
      )
    }
    return []
  }
  const ids: Array<string> = []
  for (const row of section.matchAll(/<li>([\s\S]*?)<\/li>/g)) {
    const text = row[1]!.replace(/<[^>]*>/g, '')
    if (!reasoningStatement(text)) continue
    const link = row[1]!.match(/href="https:\/\/huggingface\.co\/([^"?#]+)"/)
    if (!link || !link[1]!.includes('/'))
      throw new Error(
        'huggingface: reasoning recommendation has no exact native model link',
      )
    ids.push(link[1]!)
  }
  if (!ids.length || new Set(ids).size !== ids.length)
    throw new Error('huggingface: native reasoning recommendations unreadable')
  return ids
}
export function nativeReasoningCapability(
  model: ModelInfo,
  source: FactSource,
): ModelInfo {
  const caps = model.capabilities
  if (
    model.unsupportedCapabilities?.includes('reasoning') ||
    (caps &&
      !Array.isArray(caps) &&
      typeof caps === 'object' &&
      'reasoning' in caps &&
      caps.reasoning === false)
  )
    throw new Error(
      'native host reasoning evidence contradicts explicit negative for ' +
        model.rawId,
    )
  if (caps != null && !Array.isArray(caps) && typeof caps !== 'object')
    throw new Error('native host reasoning: unreadable capabilities')
  if (
    Array.isArray(caps) &&
    !(caps as Array<unknown>).every((value) => typeof value === 'string')
  )
    throw new Error('native host reasoning: unreadable capability list')
  const capabilities = Array.isArray(caps)
    ? [...new Set([...(caps as Array<string>), 'reasoning'])]
    : caps && typeof caps === 'object'
      ? { ...caps, reasoning: true }
      : ['reasoning']
  return {
    ...model,
    capabilities,
    factSources: {
      ...model.factSources,
      capabilities: { ...model.factSources?.capabilities, reasoning: source },
    },
  }
}
export function parseFireworksNativeReasoning(
  body: unknown,
  rawId: string,
): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new Error('fireworks: unreadable native model metadata')
  const data = body as Record<string, unknown>
  if (data.name !== rawId || typeof data.description !== 'string')
    throw new Error(
      'fireworks: native model metadata identity/description mismatch for ' +
        rawId,
    )
  return reasoningStatement(data.description)
}
/**
 * The Hugging Face repo a Fireworks model's metadata names
 * (`huggingFaceUrl`), read as the upstream model: owner as namespace, repo
 * as raw id. Empty on Fireworks' own models and on some hosted ones: that
 * states nothing. Any other shape throws.
 */
export function parseFireworksHuggingFace(
  value: unknown,
): { providerNamespace: string; rawId: string } | null {
  if (value === '') return null
  const repo =
    typeof value === 'string'
      ? /^https:\/\/huggingface\.co\/([^/?#\s]+)\/([^/?#\s]+)$/.exec(value)
      : null
  if (!repo?.[1] || !repo[2])
    throw new Error(
      'fireworks: unreadable huggingFaceUrl ' + JSON.stringify(value),
    )
  return { providerNamespace: repo[1], rawId: repo[2] }
}
const NATIVE_FACTS = z.object({
  supported: z.boolean(),
  huggingFace: z
    .object({ providerNamespace: z.string(), rawId: z.string() })
    .nullable(),
  hash: z.string(),
})

/**
 * One model's native metadata (`/v1/<rawId>`) is a docs source like any
 * other. It states the upstream model of every `accounts/<account>/models/<name>` row
 * and, for a chat row with no stated reasoning, whether it reasons. A
 * failed load (Fireworks answers 403 for some listed ids) marks those facts
 * `unavailable`: the stored values are kept (null on a new row) and the
 * failure is counted in `run` instead of failing the poll.
 */
export async function fireworksNativeFacts(
  model: ModelInfo,
  apiKey: string,
  run: DocsRun,
  kv?: KVNamespace,
): Promise<ModelInfo> {
  if (!/^accounts\/[^/]+\/models\/[^/]+$/.test(model.rawId)) return model
  const readsReasoning = model.activity === 'chat' && !model.reasoning
  const url = 'https://api.fireworks.ai/v1/' + model.rawId
  const doc = await tryDocs(run, url, (cached) =>
    // Its own key: the entry under `url` held `{ supported, hash }` alone.
    cached(
      kv,
      url + '#native',
      async () => {
        const text = await fetchText(url, {
          headers: { Authorization: 'Bearer ' + apiKey },
          signal: AbortSignal.timeout(30_000),
        })
        const body: unknown = JSON.parse(text)
        return {
          supported: parseFireworksNativeReasoning(body, model.rawId),
          huggingFace: parseFireworksHuggingFace(
            (body as Record<string, unknown>).huggingFaceUrl,
          ),
          hash: await sha256Text(text),
        }
      },
      NATIVE_FACTS,
    ),
  )
  if (!doc) {
    const lost = readsReasoning
      ? unavailable('upstream', 'capabilities')
      : unavailable('upstream')
    return { ...model, absent: { ...model.absent, ...lost.absent } }
  }
  const stated: ModelInfo = {
    ...model,
    upstream: doc.huggingFace && {
      ...doc.huggingFace,
      source: { derivation: 'listing', sourceUrl: url, path: 'huggingFaceUrl' },
    },
  }
  return readsReasoning && doc.supported
    ? nativeReasoningCapability(stated, {
        derivation: 'listing',
        sourceUrl: url,
        sourceHash: doc.hash,
        path: 'description',
      })
    : stated
}
