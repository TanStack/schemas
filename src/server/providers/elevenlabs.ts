/**
 * ElevenLabs — public OpenAPI spec at api.elevenlabs.io/openapi.json.
 * Models endpoint requires ELEVENLABS_API_KEY.
 */
import { z } from 'zod'

import type { Activity } from '#/db/schema.ts'
import { ELEVENLABS_RELEASE_DATES, curatedReleasedAt } from './release-dates.ts'
import { headerApiKeyConnect } from './connect.ts'
import {
  ELEVENLABS_PRICING_URL,
  elevenLabsModelPricing,
} from './elevenlabs-pricing.ts'
import {
  cachedDocs,
  docsReport,
  docsRun,
  tryDocs,
  unavailable,
} from './model-facts.ts'
import { fetchJson, fetchText, sha256Text, skippedResult } from './types.ts'
import type {
  ListModelsResult,
  ModelInfo,
  OpenApiDocument,
  OpenApiOperation,
  ProviderConfig,
  ProviderSecrets,
  SpecFetchResult,
} from './types.ts'

const ELEVENLABS_OPENAPI_URL = 'https://api.elevenlabs.io/openapi.json'
const ELEVENLABS_MODELS_URL = 'https://api.elevenlabs.io/v1/models'

/**
 * ElevenLabs' entire generation surface is audio, so every generation tag
 * maps to the single `audio` group (voices included — valid voice IDs and
 * voice settings are exactly the constraint surface this service exposes).
 * Studio, workspace, Agents Platform, pronunciation dictionaries, music
 * finetunes, and the other management surfaces classify to null.
 */
const ELEVENLABS_AUDIO_TAGS = new Set([
  'text-to-speech',
  'text-to-dialogue',
  // Speech to speech. The spec renamed `/v1/speech-to-speech/*` (#758).
  'voice-changer',
  'speech-to-text',
  'sound-generation',
  'audio-isolation',
  'text-to-voice',
  'voices',
  'forced-alignment',
  'video-to-music',
  'dubbing',
  'music-generation',
  'music',
])

function classify(_path: string, op: OpenApiOperation): Activity | null {
  const tags = Array.isArray(op.tags) ? (op.tags as Array<string>) : []
  return tags.some((tag) => ELEVENLABS_AUDIO_TAGS.has(tag)) ? 'audio' : null
}

async function fetchSpec(_env: ProviderSecrets): Promise<SpecFetchResult> {
  const text = await fetchText(ELEVENLABS_OPENAPI_URL)
  const spec = JSON.parse(text) as OpenApiDocument
  return {
    specs: [spec],
    sources: [{ url: ELEVENLABS_OPENAPI_URL, hash: await sha256Text(text) }],
    outputStrategy: 'post-200',
  }
}

interface ElevenLabsModel {
  model_id: string
  name?: string
  can_do_text_to_speech?: boolean
  can_do_voice_conversion?: boolean
  languages?: Array<{ language_id: string; name: string }>
}

/**
 * Routes whose request `model_id` names models `GET /v1/models` omits
 * (music, voice design, sound effects, transcription). Speech to text
 * states its ids as `examples`, with no enum.
 */
const ELEVENLABS_ENUM_MODEL_ROUTES = [
  'v1/music',
  'v1/text-to-voice/design',
  'v1/sound-generation',
  'v1/speech-to-text',
]

/** The route a speech-to-speech model (`can_do_voice_conversion`) runs on. */
export const ELEVENLABS_VOICE_CHANGER_ROUTE = 'v1/voice-changer/{voice_id}'

interface EnumModel {
  rawId: string
  schemaEndpointId: string
  deprecated: boolean
}

const SPEC_MODELS = z.object({
  enumModels: z.array(
    z.object({
      rawId: z.string(),
      schemaEndpointId: z.string(),
      deprecated: z.boolean(),
    }),
  ),
  dialogue: z.array(
    z.object({ rawId: z.string(), schemaEndpointId: z.string() }),
  ),
})

function deref(spec: OpenApiDocument, node: unknown): Record<string, unknown> {
  const obj = (node ?? {}) as Record<string, unknown>
  const ref = obj.$ref
  if (typeof ref !== 'string') return obj
  const name = ref.replace('#/components/schemas/', '')
  const components = spec.components as
    | { schemas?: Record<string, unknown> }
    | undefined
  return (components?.schemas?.[name] ?? {}) as Record<string, unknown>
}

/**
 * The `model_id` values (enum, else examples) on each enum route's JSON or
 * multipart request body. Throws when a route yields none, or when the
 * speech-to-speech route is gone: either moving would otherwise silently
 * remove or misbind those catalog rows.
 */
export function elevenlabsEnumModels(spec: OpenApiDocument): Array<EnumModel> {
  if (!spec.paths?.[`/${ELEVENLABS_VOICE_CHANGER_ROUTE}`]?.post) {
    throw new Error(
      `elevenlabs spec: no POST /${ELEVENLABS_VOICE_CHANGER_ROUTE}`,
    )
  }
  return ELEVENLABS_ENUM_MODEL_ROUTES.flatMap((endpointId) => {
    const op = spec.paths?.[`/${endpointId}`]?.post as
      | { requestBody?: { content?: Record<string, { schema?: unknown }> } }
      | undefined
    const content = op?.requestBody?.content
    const body = deref(
      spec,
      (content?.['application/json'] ?? content?.['multipart/form-data'])
        ?.schema,
    )
    const properties = (body.properties ?? {}) as Record<string, unknown>
    const modelId = deref(spec, properties.model_id)
    const values: Array<unknown> = Array.isArray(modelId.enum)
      ? modelId.enum
      : Array.isArray(modelId.examples)
        ? modelId.examples
        : []
    const ids = values.filter((v): v is string => typeof v === 'string')
    if (ids.length === 0) {
      throw new Error(`elevenlabs spec: no model_id values on ${endpointId}`)
    }
    const meta = (modelId['x-fern-enum'] ?? {}) as Record<
      string,
      { deprecated?: boolean } | undefined
    >
    return ids.map((rawId) => ({
      rawId,
      schemaEndpointId: endpointId,
      deprecated: meta[rawId]?.deprecated === true,
    }))
  })
}

/**
 * The text-to-dialogue routes and the model each names as its `model_id`
 * default (`eleven_v3`). A listed speech model keeps its text-to-speech
 * route and names these as further routes. Throws when the spec has no
 * such route or a route states no default.
 */
export function elevenlabsDialogueRoutes(
  spec: OpenApiDocument,
): Array<{ rawId: string; schemaEndpointId: string }> {
  const routes = Object.entries(spec.paths ?? {}).flatMap(([path, item]) => {
    const op = item.post as
      | {
          tags?: Array<string>
          requestBody?: { content?: Record<string, { schema?: unknown }> }
        }
      | undefined
    if (!op?.tags?.includes('text-to-dialogue')) return []
    const body = deref(
      spec,
      op.requestBody?.content?.['application/json']?.schema,
    )
    const properties = (body.properties ?? {}) as Record<string, unknown>
    const rawId = deref(spec, properties.model_id).default
    if (typeof rawId !== 'string') {
      throw new Error(`elevenlabs spec: no model_id default on ${path}`)
    }
    return [{ rawId, schemaEndpointId: path.slice(1) }]
  })
  if (routes.length === 0) {
    throw new Error('elevenlabs spec: no text-to-dialogue route')
  }
  return routes
}

async function listModels(
  env: ProviderSecrets,
  kv?: KVNamespace,
): Promise<ListModelsResult> {
  const key = env.ELEVENLABS_API_KEY
  if (!key) {
    return {
      models: [],
      ...skippedResult('elevenlabs', 'ELEVENLABS_API_KEY'),
    }
  }
  const body = (await fetchJson(ELEVENLABS_MODELS_URL, {
    headers: { 'xi-api-key': key },
  })) as Array<ElevenLabsModel>
  // The `#` suffix keys this parse apart from the older cached array.
  const { enumModels, dialogue } = await cachedDocs(
    kv,
    `${ELEVENLABS_OPENAPI_URL}#models-758`,
    async () => {
      const spec = JSON.parse(
        await fetchText(ELEVENLABS_OPENAPI_URL),
      ) as OpenApiDocument
      return {
        enumModels: elevenlabsEnumModels(spec),
        dialogue: elevenlabsDialogueRoutes(spec),
      }
    },
    SPEC_MODELS,
  )
  const speechIds = new Set(body.map((m) => m.model_id))
  // A dialogue default the listing omits would bind to no row, silently.
  const unlisted = dialogue.find((d) => !speechIds.has(d.rawId))
  if (unlisted) {
    throw new Error(
      `elevenlabs: ${unlisted.schemaEndpointId} names unlisted model ${unlisted.rawId}`,
    )
  }
  const docs = docsRun()
  const priceOf = await tryDocs(docs, ELEVENLABS_PRICING_URL, (cached) =>
    elevenLabsModelPricing(kv, cached),
  )
  const priced = (rawId: string) =>
    priceOf ? priceOf(rawId) : unavailable('pricing')
  const speech: Array<ModelInfo> = body.map((m) => ({
    rawId: m.model_id,
    displayName: m.name ?? null,
    activity: 'audio',
    // ElevenLabs' API has no release timestamp — curated dates only.
    releasedAt: curatedReleasedAt(ELEVENLABS_RELEASE_DATES, m.model_id),
    providerMetadata: {
      canDoTextToSpeech: m.can_do_text_to_speech,
      canDoVoiceConversion: m.can_do_voice_conversion,
      languages: m.languages?.map((l) => l.language_id),
    },
    otherSchemaEndpointIds: dialogue
      .filter((d) => d.rawId === m.model_id)
      .map((d) => d.schemaEndpointId),
    // Speech-to-speech-only rows run on the voice changer route, not the
    // provider default (#809).
    ...(m.can_do_text_to_speech === false && m.can_do_voice_conversion === true
      ? { schemaEndpointId: ELEVENLABS_VOICE_CHANGER_ROUTE }
      : {}),
    ...priced(m.model_id),
  }))
  // A speech id that also sits in an enum keeps its speech row.
  const extra: Array<ModelInfo> = enumModels
    .filter((m) => !speechIds.has(m.rawId))
    .map((m) => ({
      rawId: m.rawId,
      displayName: null,
      activity: 'audio',
      releasedAt: curatedReleasedAt(ELEVENLABS_RELEASE_DATES, m.rawId),
      schemaEndpointId: m.schemaEndpointId,
      deprecated: m.deprecated,
      ...priced(m.rawId),
    }))
  return { models: [...speech, ...extra], docsFailures: docsReport(docs) }
}

export const elevenlabsProvider: ProviderConfig = {
  id: 'elevenlabs',
  makesOwnModels: true,
  displayName: 'ElevenLabs',
  authEnvVar: 'ELEVENLABS_API_KEY',
  defaultDerivation: 'upstream-spec',
  specGrain: 'provider',
  connect: headerApiKeyConnect('https://api.elevenlabs.io', 'xi-api-key'),
  fetchSpec,
  listModels,
  classify,
  generationEndpointId: () => 'v1/text-to-speech/{voice_id}',
}
