/**
 * FAL — one OpenAPI spec per model from the FAL models API
 * (`expand=openapi-3.0`; NB the param is plain `expand`, not `expand[]` —
 * the bracketed form is silently ignored). Requires FAL_KEY; skipped with a
 * recorded warning when absent. Output schemas use the `sibling-get`
 * strategy (the POST returns a queue ack).
 *
 * Activity comes from the model's `<source>-to-<target>` category, not the
 * path, so fetchSpec annotates every operation with FAL_ACTIVITY_MARKER and
 * classify reads it back.
 *
 * Listed models with a classifiable activity but no OpenAPI POST are probed
 * for a WMA AsyncAPI contract (llms.txt `AsyncAPI Contract` link, then
 * `/api/apps/{app}/asyncapi.json`). Misses do not fail the sync. Classic
 * realtime apps that reuse HTTP OpenAPI over WebSocket are not AsyncAPI.
 */
import type { Activity } from '#/db/schema.ts'
import { activities } from '#/db/schema.ts'
import { extractAsyncApiSchemas } from '#/server/ingest/asyncapi.ts'
import { compileFalTokenCard } from '#/server/ingest/fal-token-rate.ts'
import { contentHash } from '#/server/kv.ts'
import { falChatFacts } from './fal-chat-facts.ts'
import {
  DOCS_TEXT,
  docsReport,
  docsRun,
  mapConcurrent,
  markdownSection,
  tryDocs,
  unavailable,
} from './model-facts.ts'
import { isoToEpochSeconds } from './release-dates.ts'
import { fetchWithRetry, sha256Text, skippedResult } from './types.ts'
import type {
  BundledEndpoint,
  FactSource,
  ListModelsResult,
  ModelFactSources,
  ModelInfo,
  OpenApiDocument,
  OpenApiOperation,
  ProviderConfig,
  ProviderSecrets,
  SpecFetchResult,
  SpecSource,
  UpstreamModelIdentity,
} from './types.ts'

const FAL_MODELS_URL = 'https://api.fal.ai/v1/models'

export const FAL_ACTIVITY_MARKER = 'x-modelschemas-fal-activity'

interface FalApiModel {
  endpoint_id: string
  openapi?: OpenApiDocument
  /**
   * Null on rows the active search omits. Category then lives on the
   * embedded OpenAPI document (`info['x-fal-metadata'].category`), which
   * arrives only when the request sets `expand=openapi-3.0`.
   */
  metadata: {
    display_name?: string
    category?: string
    description?: string
    status?: 'active' | 'inactive' | 'deprecated'
    /** Listing/release date, ISO 8601. */
    date?: string
    [key: string]: unknown
  } | null
  retires_at?: string | null
}

/**
 * Ids no models search pages (active, deprecated, or `q=`), while
 * `endpoint_id` lookup still serves queue OpenAPI. `fal-ai/whisper` is the
 * default transcription model in TanStack AI; the rest are #764. FAL has no
 * listing that names them, so this list is the only way in.
 */
const FAL_UNLISTED_ENDPOINT_IDS = [
  'fal-ai/whisper',
  'fal-ai/ace-step-1.5',
  'bytedance/seedance-2.0/enterprise/v2/text-to-video',
  'bytedance/seedance-2.0/enterprise/v2/image-to-video',
  'bytedance/seedance-2.0/enterprise/v2/reference-to-video',
]

/**
 * Body of a filtered models request whose `endpoint_id` FAL no longer
 * serves. One such id 404s the whole batch (`Endpoint(s) not found`).
 * Any other 404 is a different failure and must still throw.
 */
const FAL_ENDPOINT_NOT_FOUND = 'Endpoint(s) not found'

function openApiCategory(model: FalApiModel): string | null {
  const meta = model.openapi?.info?.['x-fal-metadata']
  if (typeof meta !== 'object' || meta === null || !('category' in meta)) {
    return null
  }
  const category = meta.category
  return typeof category === 'string' && category.length > 0 ? category : null
}

/** Listing category, else the category stamped on the embedded OpenAPI. */
function modelCategory(model: FalApiModel): string | null {
  const listed = model.metadata?.category
  if (typeof listed === 'string' && listed.length > 0) return listed
  return openApiCategory(model)
}

/**
 * A listing says `deprecated` in metadata. An unlisted row has no metadata;
 * a `retires_at` already in the past is the only deprecation signal left.
 */
function modelDeprecated(model: FalApiModel): boolean {
  if (model.metadata?.status === 'deprecated') return true
  if (model.metadata != null) return false
  if (typeof model.retires_at !== 'string') return false
  const at = Date.parse(model.retires_at)
  return Number.isFinite(at) && at <= Date.now()
}

interface FalApiResponse {
  models: Array<FalApiModel>
  has_more: boolean
  next_cursor: string | null
}

/**
 * Full-category overrides, applied before the target-modality mapping.
 * Transcription belongs in `audio` regardless of its `text` target;
 * `training` is fine-tuning (platform — dropped), `workflow`/`unknown` are
 * not generation endpoints.
 */
const FAL_CATEGORY_OVERRIDES: Record<string, Activity | null> = {
  'speech-to-text': 'audio',
  'audio-to-text': 'audio',
  training: null,
  workflow: null,
  unknown: null,
}

/**
 * Target modality (from `<source>-to-<target>` category names) → activity.
 * Speech and music land in `audio`; image/video/audio-to-text (captioning,
 * visual QA) land in `chat` like other text generation. Target modalities
 * outside the shared taxonomy (`3d`, `json`, `vision`, …) have no activity
 * in our six-value enum and classify to null (PR #622 kept them as their own
 * sub-groups; our catalog drops them until the taxonomy grows).
 */
const FAL_MODALITY_ACTIVITIES: Record<string, Activity> = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  speech: 'audio',
  music: 'audio',
  text: 'chat',
  llm: 'chat',
}

export function falCategoryActivity(category: string): Activity | null {
  const override = FAL_CATEGORY_OVERRIDES[category]
  if (override !== undefined) return override
  const modality = category.replace(/^.+-to-/, '')
  return FAL_MODALITY_ACTIVITIES[modality] ?? null
}

function classify(_path: string, op: OpenApiOperation): Activity | null {
  const marker = op[FAL_ACTIVITY_MARKER]
  if (
    typeof marker === 'string' &&
    (activities as ReadonlyArray<string>).includes(marker)
  ) {
    return marker as Activity
  }
  return null
}

/** A page that has not answered by now is retried like a dropped connection. */
const FETCH_TIMEOUT_MS = 60_000

/** Most `endpoint_id` filters the models API takes in one request. */
const ENDPOINT_FILTER_MAX = 50

/** Non-retryable upstream failure — thrown through the retry loop as-is. */
class FalFetchError extends Error {
  readonly status: number
  readonly body: string
  constructor(message: string, status: number, body: string) {
    super(message)
    this.status = status
    this.body = body
  }
}

/** True when FAL says this filtered request names an endpoint it no longer serves. */
function falEndpointGone(error: unknown): error is FalFetchError {
  if (!(error instanceof FalFetchError) || error.status !== 404) return false
  try {
    const parsed: unknown = JSON.parse(error.body)
    if (typeof parsed !== 'object' || parsed === null || !('error' in parsed)) {
      return false
    }
    const inner = parsed.error
    if (typeof inner !== 'object' || inner === null) return false
    return (
      'type' in inner &&
      inner.type === 'not_found' &&
      'message' in inner &&
      inner.message === FAL_ENDPOINT_NOT_FOUND
    )
  } catch {
    return false
  }
}

/** The single-id request that proved `id` is gone, for the poll log. */
function goneEndpointLocation(id: string, expandOpenApi: boolean): string {
  const params = new URLSearchParams({ status: 'active' })
  if (expandOpenApi) params.set('expand', 'openapi-3.0')
  params.append('endpoint_id', id)
  return `${FAL_MODELS_URL}?${params.toString()}`
}

function reportGoneEndpoint(id: string, expandOpenApi: boolean): void {
  const location = goneEndpointLocation(id, expandOpenApi)
  console.error(
    `fal ${id}: no longer served at ${location} (404 ${FAL_ENDPOINT_NOT_FOUND}); omitting the row so the poll deprecates it`,
  )
}

/**
 * The paginated crawl is ~30 requests per pass and runs from both cron
 * tiers, so transient 429s/5xxs and dropped connections are routine — each
 * page is retried by {@link fetchWithRetry} rather than one throw sinking
 * the whole sync and flagging the provider degraded.
 */
export function fetchPageWithRetry(
  url: string,
  apiKey: string | null,
  attempts = 5,
): Promise<FalApiResponse> {
  return fetchWithRetry(
    url,
    () => ({
      ...(apiKey === null
        ? {}
        : { headers: { Authorization: `Key ${apiKey}` } }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }),
    async (response) => (await response.json()) as FalApiResponse,
    {
      attempts,
      reject: async (response) =>
        new FalFetchError(
          `fal models fetch failed: ${String(response.status)} ${response.statusText}`,
          response.status,
          await response.text(),
        ),
    },
  )
}

async function fetchFalModels(
  apiKey: string | null,
  expandOpenApi: boolean,
  endpointIds: Array<string> = [],
  status: 'active' | 'deprecated' = 'active',
): Promise<Array<FalApiModel>> {
  const allModels: Array<FalApiModel> = []
  let cursor: string | null = null
  do {
    const params = new URLSearchParams({ status })
    if (expandOpenApi) params.set('expand', 'openapi-3.0')
    for (const id of endpointIds) params.append('endpoint_id', id)
    if (cursor) params.set('cursor', cursor)
    const data = await fetchPageWithRetry(
      `${FAL_MODELS_URL}?${params.toString()}`,
      apiKey,
    )
    allModels.push(...data.models)
    cursor = data.has_more ? data.next_cursor : null
  } while (cursor)
  return allModels
}

/**
 * The active rows plus the ones FAL marks `deprecated` (#764): still
 * served and still priced, so they stay rows (with `deprecated: true`)
 * instead of being read as removed. Only rows that say `deprecated` are
 * taken from the second crawl; on 2026-12-07 it also repeats the active
 * rows.
 */
async function fetchListedFalModels(
  apiKey: string,
): Promise<Array<FalApiModel>> {
  const active = await fetchFalModels(apiKey, false)
  const seen = new Set(active.map((model) => model.endpoint_id))
  const deprecated = (
    await fetchFalModels(apiKey, false, [], 'deprecated')
  ).filter(
    (model) =>
      model.metadata?.status === 'deprecated' && !seen.has(model.endpoint_id),
  )
  return [...active, ...deprecated]
}

/**
 * Fetch by `endpoint_id`. A removed id 404s every filter it sits in, so
 * split until that id is alone, log it, and return the rows FAL still
 * serves. A 404 that is not {@link FAL_ENDPOINT_NOT_FOUND} still throws.
 */
async function fetchFalModelsAllowingGone(
  apiKey: string | null,
  expandOpenApi: boolean,
  endpointIds: Array<string>,
): Promise<{ models: Array<FalApiModel>; gone: Array<string> }> {
  try {
    return {
      models: await fetchFalModels(apiKey, expandOpenApi, endpointIds),
      gone: [],
    }
  } catch (error) {
    if (!falEndpointGone(error) || endpointIds.length === 0) throw error
    if (endpointIds.length === 1) {
      const only = endpointIds[0]
      if (only === undefined) throw error
      reportGoneEndpoint(only, expandOpenApi)
      return { models: [], gone: [only] }
    }
    const mid = Math.ceil(endpointIds.length / 2)
    const left = await fetchFalModelsAllowingGone(
      apiKey,
      expandOpenApi,
      endpointIds.slice(0, mid),
    )
    const right = await fetchFalModelsAllowingGone(
      apiKey,
      expandOpenApi,
      endpointIds.slice(mid),
    )
    return {
      models: [...left.models, ...right.models],
      gone: [...left.gone, ...right.gone],
    }
  }
}

/**
 * Append {@link FAL_UNLISTED_ENDPOINT_IDS} that the active crawl did not
 * return. Only an id FAL reports as {@link FAL_ENDPOINT_NOT_FOUND} is
 * skipped, so the row is marked removed. Any other failure throws:
 * skipping it would also drop the row, and the poller would emit a false
 * `model.removed`. The lookup sends no key: with one, FAL answers these
 * ids with `metadata: null` (no name, category or date; seen 2026-12-07),
 * and the Seedance enterprise documents carry no category either.
 */
async function appendUnlistedFalModels(
  models: Array<FalApiModel>,
  expandOpenApi: boolean,
): Promise<Array<FalApiModel>> {
  const seen = new Set(models.map((model) => model.endpoint_id))
  const wanted = FAL_UNLISTED_ENDPOINT_IDS.filter((id) => !seen.has(id))
  if (wanted.length === 0) return models
  // One request; a gone id splits it until that id is alone.
  const { models: page } = await fetchFalModelsAllowingGone(
    null,
    expandOpenApi,
    wanted,
  )
  const extra = page.filter((model) => wanted.includes(model.endpoint_id))
  return extra.length === 0 ? models : [...models, ...extra]
}

function annotateOperations(spec: OpenApiDocument, activity: Activity): void {
  for (const operations of Object.values(spec.paths ?? {})) {
    for (const op of Object.values(operations)) {
      op[FAL_ACTIVITY_MARKER] = activity
    }
  }
}

function hasPostOperation(spec: OpenApiDocument): boolean {
  for (const operations of Object.values(spec.paths ?? {})) {
    if (operations.post) return true
  }
  return false
}

/** `minimax/h3-max/director` → `fal-ai/minimax-h3-max-director`. */
export function falAppSlug(rawId: string): string {
  return `fal-ai/${rawId.replaceAll('/', '-')}`
}

export function falAsyncApiUrl(rawId: string): string {
  return `https://fal.ai/api/apps/${falAppSlug(rawId)}/asyncapi.json`
}

export function falLlmsTxtUrl(rawId: string): string {
  return `https://fal.ai/models/${rawId}/llms.txt`
}

/** Playground page. Its article states token counts the Pricing section points at. */
export function falModelPageUrl(rawId: string): string {
  return `https://fal.ai/models/${rawId}`
}

const ASYNCAPI_CONTRACT_LINK = /\[AsyncAPI Contract\]\((https?:\/\/[^)\s]+)\)/i

export function parseAsyncApiContractUrl(llmsTxt: string): string | null {
  const match = ASYNCAPI_CONTRACT_LINK.exec(llmsTxt)
  return match?.[1] ?? null
}

async function fetchTextOrNull(url: string): Promise<string | null> {
  try {
    const response = await fetch(url)
    if (!response.ok) return null
    return await response.text()
  } catch {
    return null
  }
}

async function discoverAsyncApiDocument(
  rawId: string,
): Promise<{ url: string; text: string } | null> {
  const llms = await fetchTextOrNull(falLlmsTxtUrl(rawId))
  const fromLlms = llms ? parseAsyncApiContractUrl(llms) : null
  const candidates = [...new Set([fromLlms, falAsyncApiUrl(rawId)])].filter(
    (url): url is string => typeof url === 'string' && url.length > 0,
  )
  for (const url of candidates) {
    const text = await fetchTextOrNull(url)
    if (text === null) continue
    try {
      const parsed: unknown = JSON.parse(text)
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'asyncapi' in parsed &&
        typeof parsed.asyncapi === 'string'
      ) {
        return { url, text }
      }
    } catch {
      continue
    }
  }
  return null
}

function asyncApiDescription(document: unknown, rawId: string): string | null {
  if (typeof document !== 'object' || document === null) {
    return `AsyncAPI ${rawId}`
  }
  const info =
    'info' in document &&
    typeof document.info === 'object' &&
    document.info !== null
      ? document.info
      : null
  if (info && 'title' in info && typeof info.title === 'string') {
    return info.title
  }
  if (info && 'description' in info && typeof info.description === 'string') {
    return info.description
  }
  return `AsyncAPI ${rawId}`
}

/**
 * FAL serves an endpoint at its id, but an aliased app's document names
 * the app it runs on: `bytedance/seedance-2.0/enterprise/v2/*` documents
 * `/fal-ai/seedance-2/enterprise/*` (#764; none of the 1,422 listed
 * documents did on 2026-12-07). Re-key those paths onto the endpoint id,
 * or the schema lands on an endpoint no row binds.
 */
export function rekeyPathsToEndpointId(
  spec: OpenApiDocument,
  endpointId: string,
): void {
  const own = `/${endpointId}`
  const paths = spec.paths
  if (!paths || paths[own]?.post) return
  const posts = Object.keys(paths).filter((path) => paths[path]?.post)
  const alias = posts[0]
  if (posts.length !== 1 || alias === undefined) return
  spec.paths = Object.fromEntries(
    Object.entries(paths).map(([path, item]) => [
      path === alias || path.startsWith(`${alias}/`)
        ? own + path.slice(alias.length)
        : path,
      item,
    ]),
  )
}

async function fetchSpec(env: ProviderSecrets): Promise<SpecFetchResult> {
  const apiKey = env.FAL_KEY
  if (!apiKey) {
    return {
      specs: [],
      sources: [],
      outputStrategy: 'sibling-get',
      ...skippedResult('fal', 'FAL_KEY'),
    }
  }
  const models = await appendUnlistedFalModels(
    await fetchFalModels(apiKey, true),
    true,
  )
  const specs: Array<OpenApiDocument> = []
  const sources: Array<SpecSource> = []
  const openApiPosted = new Set<string>()
  for (const model of models) {
    if (!model.openapi) continue
    const category = modelCategory(model)
    const activity = category === null ? null : falCategoryActivity(category)
    if (activity === null) continue
    const spec = model.openapi
    if (hasPostOperation(spec)) openApiPosted.add(model.endpoint_id)
    // FAL specs arrive embedded in the models API response (no standalone
    // file URL), so provenance hashes the embedded document as delivered —
    // before our annotations below.
    sources.push({
      url: `${FAL_MODELS_URL}?expand=openapi-3.0#${model.endpoint_id}`,
      hash: await contentHash(spec),
    })
    // Stash endpointId on info for the merge step (per-endpoint schema
    // dedup-renaming), mirroring the PR's x-fal-metadata trick.
    spec.info ??= {}
    spec.info['x-fal-endpoint-id'] = model.endpoint_id
    rekeyPathsToEndpointId(spec, model.endpoint_id)
    annotateOperations(spec, activity)
    specs.push(spec)
  }

  const bundledEndpoints: Array<BundledEndpoint> = []
  const asyncApiRawIds: Array<string> = []
  const warnings: Array<string> = []
  for (const model of models) {
    if (openApiPosted.has(model.endpoint_id)) continue
    const category = modelCategory(model)
    const activity = category === null ? null : falCategoryActivity(category)
    if (activity === null) continue
    try {
      const discovered = await discoverAsyncApiDocument(model.endpoint_id)
      if (!discovered) continue
      const document: unknown = JSON.parse(discovered.text)
      const extracted = extractAsyncApiSchemas(document)
      warnings.push(...extracted.warnings)
      if (!extracted.input && !extracted.output) continue
      bundledEndpoints.push({
        path: `/${model.endpoint_id}`,
        activity,
        description: asyncApiDescription(document, model.endpoint_id),
        source: {
          url: discovered.url,
          hash: await sha256Text(discovered.text),
        },
        derivation: 'upstream-spec',
        input: extracted.input,
        output: extracted.output,
        asyncapi: true,
      })
      asyncApiRawIds.push(model.endpoint_id)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      warnings.push(
        `fal ${model.endpoint_id}: asyncapi ingest failed: ${message}`,
      )
    }
  }

  return {
    specs,
    sources,
    outputStrategy: 'sibling-get',
    bundledEndpoints,
    asyncApiRawIds,
    ...(warnings.length > 0 ? { warnings } : {}),
  }
}

interface ChatTokenPrice {
  card: NonNullable<ModelInfo['pricing']>
  source: FactSource
}

/**
 * Token cards for chat endpoints, from each endpoint's own llms.txt.
 * The hourly extract still owns the other ~1500 endpoints and any Pricing
 * section this parser will not stand behind. A missing Pricing heading is
 * a failed fetch (not cached); a heading with no token price is a real
 * page and stores nothing.
 */
async function loadChatTokenPrices(
  rawIds: Array<string>,
  docs: ReturnType<typeof docsRun>,
  kv: KVNamespace | undefined,
): Promise<Map<string, ChatTokenPrice | 'unavailable'>> {
  const out = new Map<string, ChatTokenPrice | 'unavailable'>()
  if (rawIds.length === 0) return out
  const loaded = await mapConcurrent(rawIds, 4, async (rawId) => {
    const url = falLlmsTxtUrl(rawId)
    const result = await tryDocs(docs, url, async (cached) => {
      const text = await cached(
        kv,
        url,
        async () => {
          const response = await fetch(url, {
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          })
          if (!response.ok) {
            throw new Error(
              `fal ${rawId} llms.txt: ${String(response.status)} ${response.statusText}`,
            )
          }
          return await response.text()
        },
        DOCS_TEXT,
      )
      const section = markdownSection(text, 'Pricing').trim()
      if (section.length === 0) {
        throw new Error(`fal ${rawId} llms.txt: no Pricing section`)
      }
      const hash = await sha256Text(section)
      const card = compileFalTokenCard(section, {
        url,
        hash,
        extractedAt: new Date().toISOString(),
      })
      const source: FactSource = {
        derivation: 'docs-extracted',
        sourceUrl: url,
        sourceHash: hash,
        path: 'Pricing',
      }
      return card === null ? { card: null, source } : { card, source }
    })
    return { rawId, result }
  })
  for (const item of loaded) {
    if (item.result === null) out.set(item.rawId, 'unavailable')
    else if (item.result.card !== null) {
      out.set(item.rawId, {
        card: item.result.card,
        source: item.result.source,
      })
    }
  }
  return out
}

async function listModels(
  env: ProviderSecrets,
  kv?: KVNamespace,
): Promise<ListModelsResult> {
  const apiKey = env.FAL_KEY
  if (!apiKey) {
    return { models: [], ...skippedResult('fal', 'FAL_KEY') }
  }
  const listedModels = await fetchListedFalModels(apiKey)
  // The poll lists without specs (1,500 documents). Chat facts come from
  // the request schema, so fetch the few chat endpoints' specs by id. A
  // failed fetch is the chat rows' alone: they keep their stored chat
  // facts, and the other 1,500 rows still poll.
  const chat = listedModels.filter((m) => {
    const category = modelCategory(m)
    return category !== null && falCategoryActivity(category) === 'chat'
  })
  const chatIds = chat.map((m) => m.endpoint_id)
  const docs = docsRun()
  // Ids the active search still returns but `endpoint_id` lookup 404s.
  // Left out of the rows below, so the poll deprecates them.
  const gone = new Set<string>()
  const chatFacts = await tryDocs(
    docs,
    `${FAL_MODELS_URL}?expand=openapi-3.0 (chat endpoints)`,
    async () => {
      const chatSpecs = new Map<string, OpenApiDocument | undefined>()
      for (let i = 0; i < chatIds.length; i += ENDPOINT_FILTER_MAX) {
        const batch = chatIds.slice(i, i + ENDPOINT_FILTER_MAX)
        const { models: page, gone: batchGone } =
          await fetchFalModelsAllowingGone(apiKey, true, batch)
        for (const id of batchGone) gone.add(id)
        for (const m of page) chatSpecs.set(m.endpoint_id, m.openapi)
      }
      const unanswered = chatIds.filter(
        (id) => !chatSpecs.has(id) && !gone.has(id),
      )
      if (unanswered.length > 0) {
        throw new Error(
          `fal chat specs: models API left out ${unanswered.join(', ')}`,
        )
      }
      return new Map(
        chat
          .filter((m) => !gone.has(m.endpoint_id))
          .map((m) => [
            m.endpoint_id,
            falChatFacts(
              {
                endpoint_id: m.endpoint_id,
                description: m.metadata?.description,
                openapi: chatSpecs.get(m.endpoint_id),
              },
              FAL_MODELS_URL,
            ),
          ]),
      )
    },
  )
  const chatUnavailable = unavailable(
    'contextWindow',
    'maxOutput',
    'modalities',
    'capabilities',
    'reasoning',
    'requestMap',
  )
  const tokenPrices = await loadChatTokenPrices(
    chatIds.filter((id) => !gone.has(id)),
    docs,
    kv,
  )
  // After the chat spec request, so that request stays the second models
  // call. The lookup expands OpenAPI: a row that arrives with no metadata
  // has its category on the document. A chat id the filter proved gone is
  // dropped here: the active search still listed it.
  const falModels = (await appendUnlistedFalModels(listedModels, true)).filter(
    (model) => !gone.has(model.endpoint_id),
  )
  const models: Array<ModelInfo> = falModels.map((m) => {
    const facts = chatFacts?.get(m.endpoint_id)
    const price = tokenPrices.get(m.endpoint_id)
    const card = price && price !== 'unavailable' ? price : null
    const absent = {
      ...(facts || !chatIds.includes(m.endpoint_id)
        ? {}
        : (chatUnavailable.absent ?? {})),
      ...(price === 'unavailable' ? { pricing: 'unavailable' as const } : {}),
    }
    const factSources: ModelFactSources = {
      ...facts?.factSources,
      ...(card ? { pricing: card.source } : {}),
    }
    const { factSources: _listedSources, ...rest } = facts ?? {}
    const category = modelCategory(m)
    return {
      rawId: m.endpoint_id,
      displayName: m.metadata?.display_name ?? null,
      activity: category === null ? null : falCategoryActivity(category),
      deprecated: modelDeprecated(m),
      releasedAt: isoToEpochSeconds(m.metadata?.date),
      ...(category ? { providerMetadata: { category } } : {}),
      // A chat row with a request schema also carries the flag list every
      // other provider's chat rows do.
      ...rest,
      ...(card ? { pricing: card.card } : {}),
      ...(Object.keys(factSources).length > 0 ? { factSources } : {}),
      ...(Object.keys(absent).length > 0 ? { absent } : {}),
    }
  })
  return { models, docsFailures: docsReport(docs) }
}

/**
 * The maker FAL names in an `endpoint_id` (#904): `maker/model[/tier/task]`
 * states the first segment as the maker and the second as its model.
 * `fal-ai/*` names FAL itself. `openrouter/router/*` is FAL's proxy to the
 * OpenRouter API: the request's `model` picks the model, so the row is no
 * one model and states none.
 */
export function falUpstreamIdentity(
  endpointId: string,
): UpstreamModelIdentity | null {
  const [maker, model] = endpointId.split('/')
  if (!maker || !model || maker === 'fal-ai') return null
  if (maker === 'openrouter' && model === 'router') return null
  return {
    providerNamespace: maker,
    rawId: model,
    source: {
      derivation: 'listing',
      sourceUrl: FAL_MODELS_URL,
      path: 'endpoint_id',
    },
  }
}

export const falProvider: ProviderConfig = {
  id: 'fal',
  // LLM Gateway's route name (`fal-ai`, #905).
  modelNamespaces: ['fal-ai'],
  upstreamModelIdentity: falUpstreamIdentity,
  displayName: 'FAL',
  authEnvVar: 'FAL_KEY',
  defaultDerivation: 'upstream-spec',
  specGrain: 'model',
  connect: {
    servers: [{ url: 'https://queue.fal.run' }],
    securitySchemes: {
      apiKey: {
        type: 'apiKey',
        in: 'header',
        name: 'Authorization',
        description:
          'Send `Key <FAL_KEY>` (literal prefix "Key ", then the token).',
      },
    },
    security: [{ apiKey: [] }],
    siblingGet: true,
  },
  fetchSpec,
  listModels,
  classify,
}
