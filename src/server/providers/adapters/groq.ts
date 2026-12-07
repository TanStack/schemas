/**
 * Groq — official OpenAPI spec bundled in Groq's Stainless-generated Python
 * SDK: `scripts/mock` embeds it as base64+gzip `EMBEDDED_SPEC` (refreshed on
 * every SDK codegen). `.stats.yml` stopped carrying `openapi_spec_url` on
 * 2026-08-11. The hinted console URL is docs, not a spec.
 */
import { z } from 'zod'

import type { Activity } from '#/db/schema.ts'
import {
  classifyOpenAiCompat,
  listOpenAiCompatibleModels,
} from '../openai-compat.ts'
import {
  GROQ_PRICING_URL,
  groqModelPageUrl,
  groqModelPricing,
} from '../groq-pricing.ts'
import { docsReport, docsRun, tryDocs, unavailable } from '../model-facts.ts'
import type { DocsRun } from '../model-facts.ts'
import {
  GROQ_DEPRECATIONS_URL,
  loadDeprecations,
  parseGroqDeprecations,
} from '../deprecations.ts'
import {
  groqModelReasoning,
  listsReasoning,
  overlayModelFacts,
} from '../reasoning-config.ts'
import { groqModelServerTools } from '../server-tools.ts'
import { groqGenerationEndpointId, groqModelActivity } from '../model-meta.ts'
import { fetchText, parseGzippedOpenApi, sha256Text } from '../types.ts'
import { bearerConnect } from '../connect.ts'
import { namespacedUpstreamIdentity } from '../upstream-model.ts'
import type {
  ListModelsResult,
  ModelInfo,
  ProviderConfig,
  ProviderSecrets,
  SpecFetchResult,
} from '../types.ts'
import type { OpenAiCompatModelRow } from '../openai-compat.ts'

const GROQ_MOCK_URL =
  'https://raw.githubusercontent.com/groq/groq-python/main/scripts/mock'
const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models'

/**
 * Stainless paths are `/openai/v1/...` (server is `https://api.groq.com`).
 * Strip that prefix and reuse the OpenAI-compat path map. Batches, files,
 * fine-tunes, models, and rerank classify null.
 */
function classify(path: string): Activity | null {
  const withoutOpenAi = path.startsWith('/openai/')
    ? path.slice('/openai'.length)
    : path
  return classifyOpenAiCompat(withoutOpenAi)
}

async function fetchSpec(_env: ProviderSecrets): Promise<SpecFetchResult> {
  const script = await fetchText(GROQ_MOCK_URL)
  const blob = script.match(/EMBEDDED_SPEC="([A-Za-z0-9+/=\s]+)"/)?.[1]
  if (!blob) {
    throw new Error(`groq: no EMBEDDED_SPEC in ${GROQ_MOCK_URL}`)
  }
  const bytes = Uint8Array.from(atob(blob.replace(/\s/g, '')), (c) =>
    c.charCodeAt(0),
  )
  return parseGzippedOpenApi(bytes, 'groq', GROQ_MOCK_URL)
}

/**
 * The maker Groq's listing names in `owned_by` (issue #710), as written.
 * A row with none states no maker.
 */
export function groqMakerFacts(
  row: Pick<OpenAiCompatModelRow, 'owned_by'>,
): Partial<ModelInfo> {
  const maker = row.owned_by?.trim() ?? ''
  return {
    maker: maker === '' ? null : maker,
    factSources: {
      maker: {
        derivation: 'listing',
        sourceUrl: GROQ_MODELS_URL,
        path: maker === '' ? 'unstated' : 'owned_by',
      },
    },
  }
}

/**
 * A model page that calls the model open-weight (issue #710): "OpenAI's
 * flagship open-weight MoE model", "first open weight reasoning model".
 * The phrase and "model" must share a sentence. No such sentence states
 * nothing; a page never states closed weights.
 */
// ponytail: phrase match, not a parse. If a page ever says "unlike
// open-weight models", read only the paragraph under the maker line.
export function groqPageOpenWeights(markdown: string): true | null {
  return /\bopen[- ]weights?\b[^.\n]*\bmodel\b/i.test(markdown) ? true : null
}

const PAGE_OPEN_WEIGHTS = z.object({
  openWeights: z.literal(true).nullable(),
  hash: z.string(),
})

/** `openWeights` per listed id, from its own model page. */
async function groqOpenWeights(
  kv: KVNamespace | undefined,
  run: DocsRun,
  rawIds: Array<string>,
): Promise<(rawId: string) => Partial<ModelInfo>> {
  const pages = new Map(
    await Promise.all(
      rawIds.map(async (id) => {
        const url = groqModelPageUrl(id)
        const page = await tryDocs(run, `${url}#open-weights`, (cached) =>
          cached(
            kv,
            `${url}#open-weights`,
            async () => {
              const body = await fetchText(url)
              return {
                openWeights: groqPageOpenWeights(body),
                hash: await sha256Text(body),
              }
            },
            PAGE_OPEN_WEIGHTS,
          ),
        )
        return [id, { url, page }] as const
      }),
    ),
  )
  return (rawId) => {
    const entry = pages.get(rawId)
    if (!entry?.page) return unavailable('openWeights')
    if (!entry.page.openWeights) return {}
    return {
      openWeights: true,
      factSources: {
        openWeights: {
          derivation: 'docs-derived',
          sourceUrl: entry.url,
          sourceHash: entry.page.hash,
          path: 'open-weight model',
        },
      },
    }
  }
}

async function listModels(
  env: ProviderSecrets,
  kv?: KVNamespace,
): Promise<ListModelsResult> {
  const listed = await listOpenAiCompatibleModels({
    providerId: 'groq',
    url: GROQ_MODELS_URL,
    env,
    envVar: 'GROQ_API_KEY',
    activity: groqModelActivity,
    extend: (row) => Promise.resolve(groqMakerFacts(row)),
  })
  if (listed.models.length === 0) return listed
  const docs = docsRun()
  // Pricing reads several docs pages; one failing keeps the stored cards.
  const [pricing, reasoning, tools, weights] = await Promise.all([
    tryDocs(docs, GROQ_PRICING_URL, (cached) => groqModelPricing(kv, cached)),
    groqModelReasoning(
      kv,
      docs,
      listed.models.map((model) => model.rawId),
    ),
    groqModelServerTools(kv, docs),
    groqOpenWeights(
      kv,
      docs,
      listed.models.map((model) => model.rawId),
    ),
  ])
  const deprecations = await loadDeprecations(
    docs,
    kv,
    GROQ_DEPRECATIONS_URL,
    parseGroqDeprecations,
  )
  return {
    ...listed,
    models: listed.models.map((model) =>
      overlayModelFacts(
        model,
        pricing ? pricing(model.rawId) : unavailable('pricing'),
        reasoning(model.rawId, listsReasoning(model.capabilities)),
        tools(model.rawId),
        weights(model.rawId),
      ),
    ),
    ...(deprecations ? { deprecations } : {}),
    docsFailures: docsReport(docs),
  }
}

export const provider: ProviderConfig = {
  id: 'groq',
  // `openai/gpt-oss-120b`: the listing names the maker in the id. Groq's own
  // and older ids (`allam-2-7b`, `whisper-large-v3`) carry no namespace.
  upstreamModelIdentity: (rawId) =>
    namespacedUpstreamIdentity(rawId, {
      derivation: 'listing',
      sourceUrl: GROQ_MODELS_URL,
      path: 'data[].id',
    }),
  displayName: 'Groq',
  authEnvVar: 'GROQ_API_KEY',
  specSourceUrl: GROQ_MOCK_URL,
  modelsEndpoint: GROQ_MODELS_URL,
  defaultDerivation: 'upstream-spec',
  connect: bearerConnect('https://api.groq.com'),
  fetchSpec,
  listModels,
  classify,
  generationEndpointId: ({ rawId, activity }) =>
    groqGenerationEndpointId(rawId, activity),
}
