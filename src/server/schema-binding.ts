/**
 * Grain=provider model → generation-route binding (issue #50).
 *
 * Catalog rows carry `schemaEndpointId` (the public endpoint id of the
 * shared HTTP route). Schema reads also accept the model rawId / slug as
 * an alias onto that route, pinning the request `model` field to the one
 * id so a Run form can be built the same way as for model-grained FAL.
 */
import { and, eq, or } from 'drizzle-orm'

import type { Db } from '#/db/index.ts'
import { endpoints, models } from '#/db/schema.ts'
import type { Activity } from '#/db/schema.ts'
import { getProvider } from '#/server/providers/index.ts'
import { resolveSpecGrain } from '#/server/providers/connect.ts'

export interface SchemaBindingModel {
  providerId: string
  rawId: string
  activity: Activity | null
  capabilities?: unknown
  /** Stored at poll time when the route depends on listing data. */
  schemaEndpointId?: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Canonical generation route for a listed model, or null when the
 * provider has no binding (and is not model-grained).
 */
export function resolveSchemaEndpointId(
  row: SchemaBindingModel,
): string | null {
  if (row.schemaEndpointId) return row.schemaEndpointId
  const config = getProvider(row.providerId)
  // A model-grained provider opting in requires a poll-verified native
  // binding; its raw model id alone does not establish a schema endpoint.
  if (
    config?.bindSyncedRoutesOnly === true &&
    resolveSpecGrain(config) === 'model'
  )
    return null
  if (row.activity !== null && config?.generationEndpointId) {
    const bound = config.generationEndpointId({
      rawId: row.rawId,
      activity: row.activity,
      capabilities: row.capabilities,
    })
    if (bound) return bound
  }
  if (resolveSpecGrain(config) === 'model') return row.rawId
  return null
}

/** Narrow a request schema's `model` property to one listed id. */
export function pinModelField(schema: unknown, rawId: string): unknown {
  if (!isRecord(schema)) return schema
  const properties = schema.properties
  if (!isRecord(properties) || !('model' in properties)) return schema
  const existing = isRecord(properties.model) ? properties.model : {}
  const pinned: Record<string, unknown> = {
    ...existing,
    type: 'string',
    enum: [rawId],
  }
  delete pinned.const
  if ('example' in pinned) pinned.example = rawId
  if ('examples' in pinned) pinned.examples = [rawId]
  return { ...schema, properties: { ...properties, model: pinned } }
}

export interface ResolvedEndpoint {
  /** Db id: `${providerId}/${publicId}`. */
  dbId: string
  /** Public endpoint id (path-derived). */
  publicId: string
  /** The activity the route is filed under, not the URL's. */
  activity: Activity
  /**
   * When the lookup was a model-id alias, the listed rawId to pin on the
   * input schema. Null for a direct endpoint hit.
   */
  pinRawId: string | null
}

/**
 * Resolve a public endpoint id OR a listed model rawId/slug to a stored
 * endpoint. `activity` is required for schema reads (the URL includes it);
 * validate omits it and uses the model's stored activity.
 */
export async function resolveEndpointAlias(
  db: Db,
  providerId: string,
  endpointId: string,
  activity?: Activity,
): Promise<ResolvedEndpoint | null> {
  const dbId = `${providerId}/${endpointId}`
  const direct = await db.query.endpoints.findFirst({
    where: eq(endpoints.id, dbId),
  })
  // A route is read under the activity it is filed under, or under the
  // activity of a model whose stored binding names it (#756: Gemini image
  // models share `generateContent`, filed under chat).
  if (
    direct &&
    (activity === undefined ||
      direct.activity === activity ||
      (await db.query.models.findFirst({
        where: and(
          eq(models.providerId, providerId),
          eq(models.activity, activity),
          eq(models.schemaEndpointId, endpointId),
        ),
        columns: { id: true },
      })) !== undefined)
  ) {
    return {
      dbId,
      publicId: endpointId,
      activity: direct.activity,
      pinRawId: null,
    }
  }

  const model = await db.query.models.findFirst({
    where: and(
      eq(models.providerId, providerId),
      or(eq(models.id, endpointId), eq(models.rawId, endpointId)),
    ),
  })
  if (!model || model.activity === null) return null
  if (activity !== undefined && model.activity !== activity) return null

  const bound = resolveSchemaEndpointId({
    providerId: model.providerId,
    rawId: model.rawId,
    activity: model.activity,
    capabilities: model.capabilities,
    schemaEndpointId: model.schemaEndpointId,
  })
  if (!bound || bound === endpointId) return null

  const boundDbId = `${providerId}/${bound}`
  // The model's binding is the authority: the route may be filed under
  // another activity than the model's.
  const boundRow = await db.query.endpoints.findFirst({
    where: eq(endpoints.id, boundDbId),
  })
  if (!boundRow) return null
  return {
    dbId: boundDbId,
    publicId: bound,
    activity: boundRow.activity,
    pinRawId: model.rawId,
  }
}
