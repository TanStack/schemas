/**
 * Azure OpenAI. Models and their facts come from two Microsoft Learn
 * articles, prices from the Azure Retail Prices API, and schemas from the
 * v1 OpenAPI document in Azure's REST API specs repo. All four are public.
 * Deployment lists on a resource need a key and are not called.
 */
import { z } from 'zod'

import { activities } from '#/db/schema.ts'

import {
  AZURE_MODELS_URL,
  AZURE_REASONING_URL,
  azureChatMaxTokensField,
  azureModelInfo,
  parseAzureEffortRules,
  parseAzureFeatureMatrix,
  parseAzureModels,
} from '../azure-models.ts'
import {
  AZURE_PRICES_URL,
  azureMetered,
  azureModelPricing,
  fetchAzurePrices,
} from '../azure-pricing.ts'
import {
  assertParsed,
  cachedDocs,
  docsReport,
  docsRun,
  tryDocs,
  unavailable,
} from '../model-facts.ts'
import { classifyOpenAiCompat } from '../openai-compat.ts'
import { fetchOpenApi, fetchText, sha256Text } from '../types.ts'
import type {
  ListModelsResult,
  ProviderConfig,
  ProviderSecrets,
  SpecFetchResult,
} from '../types.ts'

export const AZURE_SPEC_URL =
  'https://raw.githubusercontent.com/Azure/azure-rest-api-specs/main/specification/ai/data-plane/OpenAI.v1/azure-v1-v1-generated.json'

const AZURE_MODALITIES = z
  .object({
    input: z.array(z.string()),
    output: z.array(z.string()).nullable(),
  })
  .nullable()

const AZURE_MODEL_ROW = z.object({
  rawId: z.string(),
  tabulated: z.boolean(),
  version: z.string().nullable(),
  retired: z.boolean(),
  activity: z.enum(activities).nullable(),
  contextWindow: z.number().nullable(),
  maxOutput: z.number().nullable(),
  modalities: AZURE_MODALITIES,
  capabilities: z.array(z.string()),
  chatCompletions: z.boolean(),
  responses: z.boolean(),
  fixedReasoningEffort: z.boolean(),
  noneExcluded: z.boolean(),
})

const AZURE_REASONING = z.object({
  rows: z.record(
    z.string(),
    z.object({
      capabilities: z.array(z.string()),
      modalities: AZURE_MODALITIES,
      chatCompletions: z.boolean().nullable(),
      responses: z.boolean().nullable(),
      effort: z.boolean(),
      effortIncludesNone: z.boolean(),
      developerMessages: z.boolean().nullable(),
      maxCompletionTokens: z.boolean().nullable(),
    }),
  ),
  rules: z.object({
    maxFamilies: z.array(z.string()),
    maxNeedsResponses: z.boolean(),
    xhighFamilies: z.array(z.string()),
    minimalOriginalGpt5: z.literal(true),
    minimalExcluded: z.array(z.string()),
    noneFamilies: z.array(z.string()),
    onlySupports: z.array(z.object({ id: z.string(), level: z.string() })),
  }),
  columnIds: z.array(z.string()),
  hash: z.string(),
})

const AZURE_PRICES = z.object({
  meters: z.array(
    z.object({
      name: z.string(),
      version: z.string().nullable(),
      lever: z.enum([
        'input_tokens',
        'output_tokens',
        'cache_read_tokens',
        'cache_write_tokens',
      ]),
      long: z.boolean(),
      rate: z.number(),
    }),
  ),
  thresholds: z.record(z.string(), z.number()),
  hash: z.string(),
  extractedAt: z.string(),
})

const AZURE_CHAT_TOKENS = z.object({
  maxTokensField: z.literal('max_completion_tokens'),
  hash: z.string(),
})

/** A Learn article as markdown, parsed, with the hash of what was read. */
function learnDoc<T>(
  kv: KVNamespace | undefined,
  url: string,
  parse: (markdown: string) => Map<string, T>,
  row: z.ZodType<NoInfer<T>>,
): Promise<{ rows: Record<string, T>; hash: string }> {
  return cachedDocs(
    kv,
    url,
    async () => {
      const markdown = await fetchText(url, {
        headers: { Accept: 'text/markdown' },
      })
      const rows = parse(markdown)
      assertParsed(rows, `azure ${url}`)
      return {
        rows: Object.fromEntries(rows),
        hash: await sha256Text(markdown),
      }
    },
    z.object({ rows: z.record(z.string(), row), hash: z.string() }),
  )
}

async function listModels(
  _env: ProviderSecrets,
  kv?: KVNamespace,
): Promise<ListModelsResult> {
  const docs = docsRun()
  const [models, reasoning, prices, chatTokens] = await Promise.all([
    learnDoc(kv, AZURE_MODELS_URL, parseAzureModels, AZURE_MODEL_ROW),
    cachedDocs(
      kv,
      AZURE_REASONING_URL,
      async () => {
        const markdown = await fetchText(AZURE_REASONING_URL, {
          headers: { Accept: 'text/markdown' },
        })
        const matrix = parseAzureFeatureMatrix(markdown)
        assertParsed(matrix, `azure ${AZURE_REASONING_URL}`)
        return {
          rows: Object.fromEntries(matrix),
          rules: parseAzureEffortRules(markdown),
          columnIds: [...matrix.keys()],
          hash: await sha256Text(markdown),
        }
      },
      AZURE_REASONING,
    ),
    // Each price-list page retries 429 and 5xx. When every attempt on a
    // page fails the load throws, which keeps the stored cards. The models
    // article stays outside this wrapper.
    tryDocs(docs, AZURE_PRICES_URL, (cached) =>
      cached(kv, AZURE_PRICES_URL, fetchAzurePrices, AZURE_PRICES),
    ),
    cachedDocs(
      kv,
      AZURE_SPEC_URL,
      async () => {
        const { spec, hash } = await fetchOpenApi(AZURE_SPEC_URL)
        return { maxTokensField: azureChatMaxTokensField(spec), hash }
      },
      AZURE_CHAT_TOKENS,
    ),
  ])
  const hashes = { models: models.hash, reasoning: reasoning.hash }
  const columnIds = new Set(reasoning.columnIds)
  const tabulated = Object.values(models.rows)
    .filter((row) => row.tabulated)
    .map((row) => row.rawId)
  return {
    models: Object.values(models.rows)
      .filter(
        (row) =>
          row.tabulated ||
          (prices !== null &&
            azureMetered(prices.meters, row.rawId, tabulated)),
      )
      .map((row) => {
        const info = azureModelInfo(row, reasoning.rows[row.rawId], hashes, {
          rules: reasoning.rules,
          columnIds,
          chatMaxTokens: chatTokens.maxTokensField,
        })
        if (row.activity !== 'chat') return info
        if (!prices) return { ...info, ...unavailable('pricing') }
        const priced = azureModelPricing(prices, row.rawId, row.version)
        return {
          ...info,
          ...priced,
          factSources: { ...info.factSources, ...priced.factSources },
        }
      }),
    docsFailures: docsReport(docs),
  }
}

async function fetchSpec(_env: ProviderSecrets): Promise<SpecFetchResult> {
  const { spec, hash } = await fetchOpenApi(AZURE_SPEC_URL)
  return {
    specs: [spec],
    sources: [{ url: AZURE_SPEC_URL, hash }],
    outputStrategy: 'post-200',
    // Floating `main` URL: the document hash is the revision id.
    specRevision: hash,
  }
}

export const provider: ProviderConfig = {
  id: 'azure',
  // Azure OpenAI serves OpenAI models under OpenAI's ids; an id with no
  // OpenAI row simply stays unlinked.
  upstreamModelIdentity: (rawId) => ({
    providerNamespace: 'openai',
    rawId,
    source: {
      derivation: 'docs-derived',
      sourceUrl: AZURE_MODELS_URL,
      path: 'model id',
    },
  }),
  displayName: 'Azure OpenAI',
  specSourceUrl: AZURE_SPEC_URL,
  modelsEndpoint: AZURE_MODELS_URL,
  defaultDerivation: 'upstream-spec',
  // Azure's v1 data plane: https://{resource}.openai.azure.com/openai/v1.
  // Either an `api-key` header or a Microsoft Entra bearer token.
  connect: {
    servers: [
      {
        url: 'https://{resource}.openai.azure.com/openai/v1',
        variables: {
          resource: {
            default: 'my-resource',
            description: 'The Azure OpenAI resource name.',
          },
        },
      },
    ],
    securitySchemes: {
      apiKey: {
        type: 'apiKey',
        in: 'header',
        name: 'api-key',
        description: 'An Azure OpenAI resource key.',
      },
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        description:
          'A Microsoft Entra token for https://cognitiveservices.azure.com/.default as `Authorization: Bearer <token>`.',
      },
    },
    security: [{ apiKey: [] }, { bearerAuth: [] }],
  },
  fetchSpec,
  listModels,
  classify: classifyOpenAiCompat,
}
