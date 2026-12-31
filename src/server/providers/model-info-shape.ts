/** `shape` for a docs cache entry that holds `ModelInfo` rows. */
import { rateCardSchema } from '@modelschemas/rate-card/schema'
import { z } from 'zod'

import { activities } from '#/db/schema.ts'
import {
  chatRequestMapSchema,
  modelReasoningSchema,
  pricingRangeSchema,
} from '#/server/api-schemas.ts'

import type { ModelFacts } from './model-facts.ts'
import type { ModelInfo } from './types.ts'

export const FACT_SOURCE = z.object({
  derivation: z.enum([
    'upstream-spec',
    'generated',
    'probe-verified',
    'docs-derived',
    'listing',
    'docs-extracted',
  ]),
  sourceUrl: z.string().optional(),
  sourceHash: z.string().optional(),
  fetchedAt: z.number().optional(),
  endpointId: z.string().optional(),
  path: z.string().optional(),
  verifiedAt: z.string().optional(),
  variant: z.string().optional(),
})

export const MODEL_FACT_SOURCES = z.object({
  schemaEndpointId: FACT_SOURCE.optional(),
  sameAs: z
    .union([
      FACT_SOURCE.extend({ normalized: z.literal(true).optional() }),
      z.object({
        derivation: z.literal('name-inferred'),
        key: z.string(),
        candidates: z.array(
          z.object({ provider: z.string(), rawId: z.string() }),
        ),
      }),
    ])
    .optional(),
  firstParty: z
    .union([
      z.object({ decidedBy: z.literal('provider-declared') }),
      z.object({ decidedBy: z.literal('linked-from'), count: z.number() }),
      z.object({ decidedBy: z.literal('maker'), source: FACT_SOURCE }),
      z.object({ decidedBy: z.literal('same-as') }),
    ])
    .optional(),
  contextWindow: FACT_SOURCE.optional(),
  maxOutput: FACT_SOURCE.optional(),
  modalities: FACT_SOURCE.optional(),
  pricing: FACT_SOURCE.optional(),
  pricingRange: FACT_SOURCE.optional(),
  capabilities: z.record(z.string(), FACT_SOURCE).optional(),
  knowledgeCutoff: FACT_SOURCE.optional(),
  releasedAt: FACT_SOURCE.optional(),
  openWeights: FACT_SOURCE.optional(),
  reasoning: FACT_SOURCE.optional(),
  reasoningMandatory: FACT_SOURCE.optional(),
  efforts: FACT_SOURCE.optional(),
  requestMap: FACT_SOURCE.optional(),
  requiredRequestHeaders: FACT_SOURCE.optional(),
  trainsOnRequestData: FACT_SOURCE.optional(),
  requestMapFields: z
    .partialRecord(chatRequestMapSchema.keyof(), FACT_SOURCE)
    .optional(),
  cacheRead: FACT_SOURCE.optional(),
  serverTools: z
    .union([
      z.object({
        derivation: z.literal('source-silent'),
        sourceUrl: z.string().optional(),
        checkedAt: z.string().optional(),
      }),
      z.record(z.string(), FACT_SOURCE),
    ])
    .optional(),
  aliasOf: FACT_SOURCE.optional(),
  aliases: FACT_SOURCE.optional(),
  maker: FACT_SOURCE.optional(),
})

// `PricingRange` types a route's inline card with no examples.
const PRICING_RANGE = pricingRangeSchema.extend({
  routes: z.array(
    pricingRangeSchema.shape.routes.element.extend({
      card: rateCardSchema.extend({ examples: z.tuple([]) }).optional(),
    }),
  ),
})

export const MODEL_INFO = z.object({
  rawId: z.string(),
  displayName: z.string().nullable().optional(),
  activity: z.enum(activities).nullable().optional(),
  contextWindow: z.number().nullable().optional(),
  maxOutput: z.number().nullable().optional(),
  modalities: z.unknown().optional(),
  pricing: z.unknown().optional(),
  pricingRange: PRICING_RANGE.nullable().optional(),
  capabilities: z.unknown().optional(),
  exactCapabilities: z.boolean().optional(),
  unsupportedCapabilities: z.array(z.string()).nullable().optional(),
  providerMetadata: z.record(z.string(), z.unknown()).nullable().optional(),
  reasoning: modelReasoningSchema.nullable().optional(),
  knowledgeCutoff: z.string().nullable().optional(),
  openWeights: z.boolean().nullable().optional(),
  weightsUrl: z.string().nullable().optional(),
  maker: z.string().nullable().optional(),
  trainsOnRequestData: z.boolean().nullable().optional(),
  serverTools: z.array(z.string()).nullable().optional(),
  requestMap: chatRequestMapSchema.nullable().optional(),
  factSources: MODEL_FACT_SOURCES.optional(),
  absent: z
    .partialRecord(
      z.enum([
        'displayName',
        'activity',
        'contextWindow',
        'maxOutput',
        'modalities',
        'pricing',
        'capabilities',
        'reasoning',
        'serverTools',
        'requestMap',
        'aliases',
        'aliasOf',
        'schemaEndpointId',
        'releasedAt',
        'knowledgeCutoff',
        'openWeights',
        'maker',
        'trainsOnRequestData',
        'providerMetadata',
        'upstream',
      ]),
      z.enum(['cleared', 'unavailable']),
    )
    .optional(),
  pricingMiss: z.string().optional(),
  schemaEndpointId: z.string().nullable().optional(),
  aliases: z.array(z.string()).nullable().optional(),
  aliasOf: z.string().nullable().optional(),
  upstream: z
    .object({
      providerNamespace: z.string(),
      rawId: z.string(),
      source: FACT_SOURCE,
    })
    .nullable()
    .optional(),
  deprecated: z.boolean().optional(),
  releasedAt: z.number().nullable().optional(),
}) satisfies z.ZodType<ModelInfo>

export const MODEL_INFOS = z.array(MODEL_INFO)

export const MODEL_FACTS = MODEL_INFO.pick({
  contextWindow: true,
  maxOutput: true,
  modalities: true,
  capabilities: true,
  pricing: true,
  reasoning: true,
  serverTools: true,
  factSources: true,
}) satisfies z.ZodType<ModelFacts>
