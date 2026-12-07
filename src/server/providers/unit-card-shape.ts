import { z } from 'zod'

import type { UnitCardSpec } from '@modelschemas/rate-card'

const UNIT_RATES: z.ZodType<UnitCardSpec['rates']> = z.union([
  z.number(),
  z.record(
    z.string(),
    z.lazy(() => UNIT_RATES),
  ),
])

/** `shape` for a cached `UnitCardSpec` (a rate sheet not yet compiled). */
export const UNIT_CARD_SPEC = z.object({
  quantity: z
    .object({
      param: z.string(),
      bound: z.enum(['request', 'usage']).optional(),
      default: z.number().optional(),
    })
    .optional(),
  keys: z
    .array(
      z.object({
        param: z.string(),
        values: z.array(z.string()),
        bound: z.enum(['request', 'usage']).optional(),
        default: z.string().optional(),
      }),
    )
    .optional(),
  rates: UNIT_RATES,
})
