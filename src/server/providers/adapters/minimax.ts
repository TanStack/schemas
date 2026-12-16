/**
 * MiniMax — model ids from the public models overview (platform.minimax.io).
 * Chat rows take their facts from the docs pages in `minimax-docs.ts`: the
 * Compare Models page and the pricing overview. The
 * spec is the two chat documents the docs site publishes: OpenAI-compatible
 * chat completions and Anthropic-compatible messages.
 */
import type { Activity } from '#/db/schema.ts'

import {
  MINIMAX_CHAT_SPEC_URL,
  MINIMAX_MESSAGES_SPEC_URL,
  minimaxModelFacts,
} from '../minimax-docs.ts'
import { fetchOpenApi, fetchText, sha256Text } from '../types.ts'
import type {
  ListModelsResult,
  ModelInfo,
  ProviderConfig,
  ProviderSecrets,
  SpecFetchResult,
} from '../types.ts'

export const MINIMAX_MODELS_URL =
  'https://platform.minimax.io/docs/guides/models-intro.md'

const SPEC_URLS = [MINIMAX_CHAT_SPEC_URL, MINIMAX_MESSAGES_SPEC_URL]

const SECTION_ACTIVITY: Array<[RegExp, Activity | null]> = [
  [/^Language|^LLM\b|^语言模型/, 'chat'],
  [/^Video|^视频/, 'video'],
  [/^Speech|^Audio|^语音/, 'audio'],
  [/^Image|^图片/, 'image'],
  [/^Music|^音乐/, null],
]

const WIRE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * First-column link whose label is a wire id. Spaced display names stay out.
 * A `Legacy Models` accordion renders as a blockquote (`> | … |`): its
 * rows are still listed models.
 */
function modelColumnId(line: string): string | null {
  const trimmed = line.trim().replace(/^>\s*/, '')
  if (!trimmed.startsWith('|') || /^\|\s*:?-+/.test(trimmed)) return null
  const first = trimmed.split('|')[1]?.trim() ?? ''
  const markdown = first.match(/^\[([^\]]+)\]\([^)]+\)$/)
  const anchor = first.match(/^<a\b[^>]*>\s*([^<]+?)\s*<\/a>$/)
  const label = (markdown?.[1] ?? anchor?.[1] ?? '').trim()
  return WIRE_ID.test(label) ? label : null
}

/** The plain line over the tables of models another company makes. */
const THIRD_PARTY = 'Third-Party Models'

export interface MinimaxListedModel extends ModelInfo {
  /** Listed under `Third-Party Models`: another company makes it. */
  thirdParty?: true
}

export function parseMinimaxModels(
  markdown: string,
): Array<MinimaxListedModel> {
  const models: Array<MinimaxListedModel> = []
  const seen = new Set<string>()
  for (const chunk of markdown.split(/^### /m).slice(1)) {
    const newline = chunk.indexOf('\n')
    const title = newline === -1 ? chunk : chunk.slice(0, newline)
    const known = SECTION_ACTIVITY.find(([pattern]) => pattern.test(title))
    const activity = known ? known[1] : null
    // `Third-Party Models` holds until the next line that is neither a
    // table row nor blank (`Official Models`, a legacy accordion).
    let thirdParty = false
    for (const line of chunk.slice(newline + 1).split('\n')) {
      const text = line.trim()
      if (text !== '' && !text.replace(/^>\s*/, '').startsWith('|')) {
        thirdParty = text === THIRD_PARTY
      }
      const rawId = modelColumnId(line)
      if (!rawId || seen.has(rawId)) continue
      seen.add(rawId)
      models.push({
        rawId,
        activity,
        pricing: null,
        ...(thirdParty ? { thirdParty: true as const } : {}),
      })
    }
  }
  if (models.length === 0) {
    throw new Error('minimax: models page listed no ids')
  }
  return models
}

async function listModels(
  _env: ProviderSecrets,
  kv?: KVNamespace,
): Promise<ListModelsResult> {
  const markdown = await fetchText(MINIMAX_MODELS_URL)
  const [facts, hash] = await Promise.all([
    minimaxModelFacts(kv),
    sha256Text(markdown),
  ])
  return {
    models: parseMinimaxModels(markdown).map(({ thirdParty, ...model }) => {
      // The page names no maker for a third-party model: `firstParty` is
      // false on it, and MiniMax's own rows stay its own.
      const maker: Partial<ModelInfo> = thirdParty
        ? {
            maker: null,
            factSources: {
              maker: {
                derivation: 'docs-derived',
                sourceUrl: MINIMAX_MODELS_URL,
                sourceHash: hash,
                path: 'third-party',
              },
            },
          }
        : {}
      if (model.activity !== 'chat') return { ...model, ...maker }
      const docs = facts(model.rawId)
      return {
        ...model,
        ...docs,
        ...maker,
        factSources: { ...docs.factSources, ...maker.factSources },
      }
    }),
  }
}

async function fetchSpec(_env: ProviderSecrets): Promise<SpecFetchResult> {
  const docs = await Promise.all(
    SPEC_URLS.map(async (url) => ({ url, ...(await fetchOpenApi(url)) })),
  )
  return {
    specs: docs.map((doc) => doc.spec),
    sources: docs.map(({ url, hash }) => ({ url, hash })),
    outputStrategy: 'post-200',
  }
}

export const provider: ProviderConfig = {
  id: 'minimax',
  makesOwnModels: true,
  // MiniMax's Hugging Face org, used in Together and Hugging Face ids
  // (`MiniMaxAI/MiniMax-M3.1-Flash`).
  modelNamespaces: ['MiniMaxAI'],
  displayName: 'MiniMax',
  specSourceUrl: MINIMAX_CHAT_SPEC_URL,
  modelsEndpoint: MINIMAX_MODELS_URL,
  defaultDerivation: 'upstream-spec',
  fetchSpec,
  listModels,
  classify: (path) =>
    path === '/v1/chat/completions' || path === '/anthropic/v1/messages'
      ? 'chat'
      : null,
  generationEndpointId: ({ activity }) =>
    activity === 'chat' ? 'v1/chat/completions' : null,
}
