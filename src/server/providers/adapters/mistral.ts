/**
 * Mistral — public OpenAPI 3.1 at docs.mistral.ai/openapi.yaml.
 * Models listing requires MISTRAL_API_KEY.
 */
import { z } from 'zod'

import type { Activity } from '#/db/schema.ts'
import { listOpenAiCompatibleModels } from '../openai-compat.ts'
import {
  MISTRAL_DEPRECATIONS_URL,
  MISTRAL_VOXTRAL_MIGRATION_URL,
  loadDeprecations,
  mergeMistralDeprecations,
  parseMistralDeprecations,
  parseMistralVoxtralMigration,
} from '../deprecations.ts'
import { docsReport, docsRun, tryDocs, unavailable } from '../model-facts.ts'
import {
  mistralGenerationEndpointId,
  mistralModelActivity,
} from '../model-meta.ts'
import {
  MISTRAL_PRICING_URL,
  copyMistralAliasFacts,
  copyMistralUnlistedAliasTools,
  mistralModelPricing,
  parseMistralMakers,
} from '../mistral-pricing.ts'
import {
  MISTRAL_OPENAPI_URL,
  mistralChatWire,
  mistralRequestMap,
} from '../mistral-request.ts'
import {
  MISTRAL_REASONING_URL,
  listsReasoning,
  mistralModelReasoning,
  overlayModelFacts,
} from '../reasoning-config.ts'
import { fetchOpenApi, fetchText, sha256Text } from '../types.ts'
import { bearerConnect } from '../connect.ts'
import type {
  FactSource,
  ListModelsResult,
  ModelInfo,
  ProviderConfig,
  ProviderSecrets,
  SpecFetchResult,
} from '../types.ts'
import type { OpenAiCompatModelRow } from '../openai-compat.ts'

const MISTRAL_MODELS_URL = 'https://api.mistral.ai/v1/models'

/**
 * Generation surface only. Chat/fim/agents-completions are chat;
 * classifiers that are not moderation, OCR, conversations CRUD, files,
 * fine-tune, batch, and admin classify to null.
 */
function classify(path: string): Activity | null {
  const bare = path.includes('#') ? path.slice(0, path.indexOf('#')) : path
  if (
    bare === '/v1/chat/completions' ||
    bare === '/v1/fim/completions' ||
    bare === '/v1/agents/completions'
  ) {
    return 'chat'
  }
  if (bare === '/v1/embeddings') return 'embeddings'
  if (bare === '/v1/moderations' || bare === '/v1/chat/moderations') {
    return 'moderation'
  }
  if (bare === '/v1/audio/speech' || bare === '/v1/audio/transcriptions') {
    return 'audio'
  }
  return null
}

/**
 * A page we read that names no price clears a stored card. Mutual aliases
 * of that page clear too, unless one of them has a price.
 */
function clearUnpriced(
  models: Array<ModelInfo>,
  seen: ReadonlySet<string>,
  aliases: ReadonlyMap<string, ReadonlyArray<string>>,
): void {
  const byId = new Map(models.map((model) => [model.rawId, model]))
  const clear = (model: ModelInfo | undefined) => {
    if (!model || model.pricing != null) return
    model.absent = { ...model.absent, pricing: 'cleared' }
  }
  for (const model of models) {
    if (seen.has(model.rawId)) clear(model)
  }
  for (const [id, names] of aliases) {
    const clique = [id, ...names].filter(
      (other) =>
        byId.has(other) && (other === id || aliases.get(other)?.includes(id)),
    )
    if (!clique.some((other) => seen.has(other))) continue
    if (clique.some((other) => byId.get(other)?.pricing != null)) continue
    for (const other of clique) clear(byId.get(other))
  }
}

/**
 * A mutual alias of an id whose price could not be read keeps the stored
 * card too. A member the source priced, or one it cleared, stays as it is.
 */
function shareUnreadPrice(
  models: Array<ModelInfo>,
  aliases: ReadonlyMap<string, ReadonlyArray<string>>,
): void {
  const byId = new Map(models.map((model) => [model.rawId, model]))
  for (const [id, names] of aliases) {
    const clique = [id, ...names].filter(
      (other) =>
        byId.has(other) && (other === id || aliases.get(other)?.includes(id)),
    )
    if (
      !clique.some(
        (other) => byId.get(other)?.absent?.pricing === 'unavailable',
      )
    ) {
      continue
    }
    if (clique.some((other) => byId.get(other)?.pricing != null)) continue
    if (
      clique.some((other) => byId.get(other)?.absent?.pricing === 'cleared')
    ) {
      continue
    }
    for (const other of clique) {
      const model = byId.get(other)
      if (!model || model.pricing != null) continue
      model.absent = { ...model.absent, pricing: 'unavailable' }
    }
  }
}

/**
 * Alias links a listing row states (issue #709). Every member of an alias
 * group lists the others in `aliases`: membership is stated. Which id the
 * others resolve to is not (the listing's `name` is an undescribed display
 * string), so every grouped row says its target is unstated.
 */
export function mistralAliasFacts(
  row: Pick<OpenAiCompatModelRow, 'id' | 'aliases'>,
): Partial<ModelInfo> {
  const aliases = (row.aliases ?? []).filter(
    (id) => typeof id === 'string' && id.length > 0 && id !== row.id,
  )
  if (aliases.length === 0) return {}
  const source = (path: string): FactSource => ({
    derivation: 'listing',
    sourceUrl: MISTRAL_MODELS_URL,
    path,
  })
  return {
    aliases,
    aliasOf: null,
    factSources: { aliases: source('aliases'), aliasOf: source('unstated') },
  }
}

/** The models overview, cached apart from its deprecations parse. */
const MISTRAL_MAKERS_KEY = `${MISTRAL_DEPRECATIONS_URL}#makers`

/**
 * The maker an overview Summary names for this id. `unstated` only when
 * the overview's API name column lists the id, or a mutual listing alias
 * of it, and no Summary in that group names a maker (Mistral's own
 * models). `third-party` when the record is tagged third-party and names
 * no maker: not Mistral's own, maker unnamed. An alias of a third-party
 * row is left for `copyMistralAliasFacts`. An id the overview never lists
 * gets nothing: absence from the table is not a statement.
 */
export function mistralMakerFacts(
  rawId: string,
  makers: {
    byId: Record<string, string>
    named: Array<string>
    thirdParty: Array<string>
    hash: string
  },
  mutualAliases: ReadonlyArray<string> = [],
): Partial<ModelInfo> {
  const maker = makers.byId[rawId] ?? null
  const elsewhere = (id: string) =>
    id in makers.byId || makers.thirdParty.includes(id)
  if (maker === null && !makers.named.includes(rawId)) {
    const listed = mutualAliases.filter((id) => makers.named.includes(id))
    if (listed.length === 0 || listed.some(elsewhere)) return {}
  }
  return {
    maker,
    factSources: {
      maker: {
        derivation: 'docs-derived',
        sourceUrl: MISTRAL_DEPRECATIONS_URL,
        sourceHash: makers.hash,
        path:
          maker !== null
            ? 'Summary'
            : makers.thirdParty.includes(rawId)
              ? 'third-party'
              : 'unstated',
      },
    },
  }
}

async function fetchSpec(_env: ProviderSecrets): Promise<SpecFetchResult> {
  const { spec, hash } = await fetchOpenApi(MISTRAL_OPENAPI_URL)
  return {
    specs: [spec],
    sources: [{ url: MISTRAL_OPENAPI_URL, hash }],
    outputStrategy: 'post-200',
  }
}

const MISTRAL_VOXTRAL_MOVES = z.array(
  z.object({ from: z.string(), to: z.string() }),
)

const MISTRAL_MAKERS = z.object({
  byId: z.record(z.string(), z.string()),
  named: z.array(z.string()),
  thirdParty: z.array(z.string()),
  hash: z.string(),
})

export const provider: ProviderConfig = {
  id: 'mistral',
  makesOwnModels: true,
  // Hugging Face org (`mistralai/mistral-large`, #905).
  modelNamespaces: ['mistralai'],
  displayName: 'Mistral',
  authEnvVar: 'MISTRAL_API_KEY',
  specSourceUrl: MISTRAL_OPENAPI_URL,
  modelsEndpoint: MISTRAL_MODELS_URL,
  defaultDerivation: 'upstream-spec',
  connect: bearerConnect('https://api.mistral.ai'),
  fetchSpec,
  listModels: async (env, kv): Promise<ListModelsResult> => {
    const aliases = new Map<string, Array<string>>()
    // Listing `name` when it is another row's id. A display string is not.
    const namedAs = new Map<string, string>()
    const listed = await listOpenAiCompatibleModels({
      providerId: 'mistral',
      url: MISTRAL_MODELS_URL,
      env,
      envVar: 'MISTRAL_API_KEY',
      activity: mistralModelActivity,
      extend: (row) => {
        const names = row.aliases?.filter(
          (id) => typeof id === 'string' && id.length > 0,
        )
        if (names && names.length > 0) aliases.set(row.id, names)
        if (row.name && row.name !== row.id) namedAs.set(row.id, row.name)
        // `created` is the request time on every row, not a release date
        // (#708). The date comes from the model page's catalog record.
        return Promise.resolve({ releasedAt: null, ...mistralAliasFacts(row) })
      },
    })
    if (listed.models.length === 0) return listed
    const chat = listed.models.some((model) => model.activity === 'chat')
    const docs = docsRun()
    // Either source failing keeps the stored deprecations. A merged list
    // that omitted one of them would wipe the rows that source names.
    const [catalogDeprecations, migration] = await Promise.all([
      loadDeprecations(
        docs,
        kv,
        MISTRAL_DEPRECATIONS_URL,
        parseMistralDeprecations,
      ),
      tryDocs(docs, MISTRAL_VOXTRAL_MIGRATION_URL, (cached) =>
        cached(
          kv,
          MISTRAL_VOXTRAL_MIGRATION_URL,
          async () =>
            parseMistralVoxtralMigration(
              await fetchText(MISTRAL_VOXTRAL_MIGRATION_URL),
            ),
          MISTRAL_VOXTRAL_MOVES,
        ),
      ),
    ])
    const deprecations =
      catalogDeprecations && migration
        ? mergeMistralDeprecations(catalogDeprecations, migration)
        : null
    // The pricing load reads the pricing table, changelog, models index,
    // model pages and web search guide; a failing docs page keeps the
    // stored facts instead of failing the poll. Ids the migration guide
    // names are probed at their old slugs: a 404 keeps the stored card.
    const listedIds = listed.models.map((model) => model.rawId)
    const listedSet = new Set(listedIds)
    const unlistedAliases = [
      ...new Set(
        [...aliases.values()].flat().filter((id) => !listedSet.has(id)),
      ),
    ]
    const [pricing, reasoning, wire, makers] = await Promise.all([
      tryDocs(docs, MISTRAL_PRICING_URL, (cached) =>
        mistralModelPricing(
          kv,
          listedIds,
          cached,
          migration?.map((move) => move.from) ?? [],
          unlistedAliases,
        ),
      ),
      tryDocs(docs, MISTRAL_REASONING_URL, (cached) =>
        mistralModelReasoning(kv, cached),
      ),
      chat ? mistralChatWire(kv) : Promise.resolve(null),
      tryDocs(docs, MISTRAL_MAKERS_KEY, (cached) =>
        cached(
          kv,
          MISTRAL_MAKERS_KEY,
          async () => {
            const markdown = await fetchText(MISTRAL_DEPRECATIONS_URL)
            const {
              makers: byId,
              named,
              thirdParty,
            } = parseMistralMakers(markdown)
            return {
              byId: Object.fromEntries(byId),
              named: [...named],
              thirdParty: [...thirdParty],
              hash: await sha256Text(markdown),
            }
          },
          MISTRAL_MAKERS,
        ),
      ),
    ])
    const models = listed.models.map((model) =>
      overlayModelFacts(
        model,
        pricing
          ? pricing(model.rawId)
          : unavailable('pricing', 'serverTools', 'modalities', 'maxOutput'),
        reasoning
          ? reasoning(model.rawId, listsReasoning(model.capabilities))
          : unavailable('reasoning'),
        makers
          ? mistralMakerFacts(
              model.rawId,
              makers,
              (aliases.get(model.rawId) ?? []).filter((id) =>
                aliases.get(id)?.includes(model.rawId),
              ),
            )
          : unavailable('maker'),
      ),
    )
    copyMistralAliasFacts(models, aliases, namedAs)
    if (pricing) copyMistralUnlistedAliasTools(models, aliases, pricing)
    if (wire) {
      for (const model of models) {
        if (model.activity !== 'chat') continue
        // The thinking request comes from the reasoning facts; keep the
        // stored map whole rather than write one built without them.
        if (!reasoning) {
          model.absent = { ...model.absent, requestMap: 'unavailable' }
          continue
        }
        model.requestMap = mistralRequestMap(wire, model.reasoning)
        model.factSources = {
          ...model.factSources,
          requestMap: {
            derivation: 'docs-derived',
            sourceUrl: MISTRAL_OPENAPI_URL,
            sourceHash: wire.hash,
            path: '/components/schemas/ChatCompletionRequest',
          },
        }
      }
    }
    if (pricing) {
      clearUnpriced(models, pricing.seen, aliases)
      shareUnreadPrice(models, aliases)
    }
    return {
      ...listed,
      models,
      ...(deprecations ? { deprecations } : {}),
      docsFailures: docsReport(docs),
    }
  },
  classify,
  generationEndpointId: ({ rawId, activity }) =>
    mistralGenerationEndpointId(rawId, activity),
}
