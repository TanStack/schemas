/**
 * MiniMax image, video and speech routes, read from the OpenAPI documents
 * the docs site publishes for each generation call (the `api-reference`
 * pages embed them by path). Each document's request `model` enum names
 * the models that route takes; a listed media row binds the first route of
 * its activity that names it, and its input media come from that route's
 * request properties (`normalizeMediaModalities`). The video request takes
 * its media as `content` items, whose `type` enum names them.
 *
 * A document with no POST at its path, no `model` enum, or a `content`
 * type this does not know throws: nothing is bound from a shape it has
 * not read.
 */
import { z } from 'zod'

import type { Activity } from '#/db/schema.ts'

import { normalizeMediaModalities } from './media-modalities.ts'
import { cachedDocs } from './model-facts.ts'
import { FACT_SOURCE } from './model-info-shape.ts'
import { fetchOpenApi } from './types.ts'
import type { FactSource, ModelInfo, OpenApiDocument } from './types.ts'

const API = 'https://platform.minimax.io/docs/api-reference'

export interface MinimaxMediaRoute {
  /** The OpenAPI document that holds the route. */
  url: string
  /** Its POST path; the public endpoint id is this without the slash. */
  path: string
  activity: Activity
}

/** In binding order: a row takes the first route of its activity as canonical. */
export const MINIMAX_MEDIA_ROUTES: Array<MinimaxMediaRoute> = [
  {
    url: `${API}/image/generation/api/h3-image-generations.json`,
    path: '/v1/images/generations',
    activity: 'image',
  },
  {
    url: `${API}/image/generation/api/h3-image-edits.json`,
    path: '/v1/images/edits',
    activity: 'image',
  },
  {
    url: `${API}/video/generation/api/v2-video-generation.json`,
    path: '/v2/video_generation',
    activity: 'video',
  },
  {
    url: `${API}/speech/t2a/api/openapi.json`,
    path: '/v1/t2a_v2',
    activity: 'audio',
  },
]

/** `ProviderConfig.classify` for the media routes. */
export function minimaxMediaActivity(path: string): Activity | null {
  return (
    MINIMAX_MEDIA_ROUTES.find((route) => route.path === path)?.activity ?? null
  )
}

/** A video `content` item type → the medium it carries. */
const CONTENT_MEDIUM: Record<string, string> = {
  text: 'text',
  image_url: 'image',
  video_url: 'video',
  audio_url: 'audio',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Follows a local `$ref` chain inside `doc`. */
function resolve(doc: unknown, node: unknown): unknown {
  let current = node
  for (let hops = 0; hops < 16; hops++) {
    if (!isRecord(current) || typeof current.$ref !== 'string') return current
    const ref = current.$ref
    if (!ref.startsWith('#/')) return current
    current = ref
      .slice(2)
      .split('/')
      .reduce<unknown>(
        (at, key) =>
          isRecord(at)
            ? at[key.replace(/~1/g, '/').replace(/~0/g, '~')]
            : undefined,
        doc,
      )
  }
  return current
}

export interface MinimaxMediaRouteFacts {
  /** Model ids the request `model` enum names. */
  models: Array<string>
  /** The request body schema, `$ref` resolved one level. */
  schema: Record<string, unknown>
  /** Media named by `content` item types; empty when there is no `content`. */
  contentMedia: Array<string>
}

/** The POST request of `route` in its document. Throws on a shape it does not read. */
export function parseMinimaxMediaRoute(
  doc: OpenApiDocument,
  route: MinimaxMediaRoute,
): MinimaxMediaRouteFacts {
  const fail = (what: string): never => {
    throw new Error(`minimax media: ${route.url} ${route.path}: ${what}`)
  }
  const paths = (doc as { paths?: unknown }).paths
  const item = isRecord(paths) ? paths[route.path] : undefined
  const post = isRecord(item) ? item.post : undefined
  if (!isRecord(post)) return fail('no POST operation')
  const body = resolve(doc, post.requestBody)
  const content = isRecord(body) ? body.content : undefined
  const json = isRecord(content) ? content['application/json'] : undefined
  const schema = resolve(doc, isRecord(json) ? json.schema : undefined)
  if (!isRecord(schema) || !isRecord(schema.properties)) {
    return fail('no JSON request schema')
  }
  const properties = schema.properties
  const model = resolve(doc, properties.model)
  const models = isRecord(model) ? model.enum : undefined
  if (
    !Array.isArray(models) ||
    models.length === 0 ||
    !models.every((id): id is string => typeof id === 'string')
  ) {
    return fail('no `model` enum')
  }
  const contentMedia: Array<string> = []
  if ('content' in properties) {
    const list = resolve(doc, properties.content)
    const items = resolve(doc, isRecord(list) ? list.items : undefined)
    const itemProps = isRecord(items) ? items.properties : undefined
    const type = resolve(doc, isRecord(itemProps) ? itemProps.type : undefined)
    const types = isRecord(type) ? type.enum : undefined
    if (!Array.isArray(types) || types.length === 0) {
      return fail('`content` items name no `type` enum')
    }
    for (const value of types) {
      const medium =
        typeof value === 'string' ? CONTENT_MEDIUM[value] : undefined
      if (medium === undefined) {
        return fail(`\`content\` type ${JSON.stringify(value)} is not read`)
      }
      if (!contentMedia.includes(medium)) contentMedia.push(medium)
    }
  }
  return { models, schema, contentMedia }
}

const MEDIA_FACTS = z.object({
  rows: z.record(
    z.string(),
    z.object({
      schemaEndpointId: z.string(),
      otherSchemaEndpointIds: z.array(z.string()).nullable(),
      modalities: z
        .object({ input: z.array(z.string()), output: z.array(z.string()) })
        .nullable(),
      factSources: z.object({
        schemaEndpointId: FACT_SOURCE,
        modalities: FACT_SOURCE.optional(),
      }),
    }),
  ),
})

/** The cache key: one parse of every media document. */
export const MINIMAX_MEDIA_KEY = `${API}#media-routes`

/** Media facts per raw id, from the parsed documents. Exported for tests. */
export function minimaxMediaFacts(
  docs: Array<{
    route: MinimaxMediaRoute
    facts: MinimaxMediaRouteFacts
    hash: string
  }>,
): z.infer<typeof MEDIA_FACTS>['rows'] {
  const byId = new Map<string, Array<(typeof docs)[number]>>()
  for (const doc of docs) {
    for (const id of doc.facts.models) {
      const bound = byId.get(id) ?? []
      // A model two activities claim is not bound to either.
      if (bound.some((other) => other.route.activity !== doc.route.activity)) {
        byId.set(id, [])
        continue
      }
      byId.set(id, [...bound, doc])
    }
  }
  const rows: z.infer<typeof MEDIA_FACTS>['rows'] = {}
  for (const [id, routes] of byId) {
    const [first, ...rest] = routes
    if (!first) continue
    const listingInput = routes.flatMap((doc) => doc.facts.contentMedia)
    const modalities = normalizeMediaModalities({
      activity: first.route.activity,
      listingInput,
      requestSchemas: routes.map((doc) => doc.facts.schema),
    })
    const source = (doc: (typeof docs)[number], path: string): FactSource => ({
      derivation: 'upstream-spec',
      sourceUrl: doc.route.url,
      sourceHash: doc.hash,
      endpointId: doc.route.path.slice(1),
      path,
    })
    const at = `paths.${first.route.path}.post.requestBody`
    rows[id] = {
      schemaEndpointId: first.route.path.slice(1),
      otherSchemaEndpointIds:
        rest.length > 0 ? rest.map((doc) => doc.route.path.slice(1)) : null,
      modalities,
      factSources: {
        schemaEndpointId: source(first, `${at}.properties.model.enum`),
        ...(modalities
          ? { modalities: source(first, `${at}.properties`) }
          : {}),
      },
    }
  }
  return rows
}

/** Fetch and parse every media document; throws when one fails or none binds. */
export async function minimaxMediaRows(
  kv: KVNamespace | undefined,
  cached: typeof cachedDocs = cachedDocs,
): Promise<
  (
    rawId: string,
    activity: Activity,
  ) => Pick<
    ModelInfo,
    'schemaEndpointId' | 'otherSchemaEndpointIds' | 'modalities' | 'factSources'
  > | null
> {
  const { rows } = await cached(
    kv,
    MINIMAX_MEDIA_KEY,
    async () => {
      const docs = await Promise.all(
        MINIMAX_MEDIA_ROUTES.map(async (route) => {
          const { spec, hash } = await fetchOpenApi(route.url)
          return { route, facts: parseMinimaxMediaRoute(spec, route), hash }
        }),
      )
      const parsed = minimaxMediaFacts(docs)
      if (Object.keys(parsed).length === 0) {
        throw new Error('minimax media: no document names a model')
      }
      return { rows: parsed }
    },
    MEDIA_FACTS,
  )
  const activityOf = new Map(
    MINIMAX_MEDIA_ROUTES.map((route) => [route.path.slice(1), route.activity]),
  )
  return (rawId, activity) => {
    const row = rows[rawId]
    if (!row || activityOf.get(row.schemaEndpointId) !== activity) return null
    return {
      schemaEndpointId: row.schemaEndpointId,
      otherSchemaEndpointIds: row.otherSchemaEndpointIds,
      modalities: row.modalities,
      factSources: row.factSources,
    }
  }
}
