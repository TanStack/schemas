import { describe, expect, it } from 'vitest'
import { env } from 'cloudflare:test'
import { eq } from 'drizzle-orm'

import { priceDetailed } from '@modelschemas/rate-card'
import type { RateCard } from '@modelschemas/rate-card'

import { getDb } from '../../db/index.ts'
import {
  endpoints,
  models,
  providers,
  schemaVersions,
} from '../../db/schema.ts'
import { falLlmsTxtUrl, falModelPageUrl } from '../providers/fal.ts'
import { extractFalPricing } from './extract-fal-pricing.ts'
import { modelDbId } from './poll-models.ts'

const NOW = 1_781_150_000
const LLMS = `# Image

## Pricing

Text/thinking tokens (per 1M): **$1.764** input, **$8.823** output.
Image tokens (per 1M): **$1.764** input, **$35.294** output. See the description at the bottom of this page for details.

## API Information
`
const page = (tokens: number) =>
  `Output images use ${tokens} tokens at 1K, 1680 at 2K, and 3780 at 4K. 1K is the default.`

describe('image token estimates in the FAL extract', () => {
  it('compiles per endpoint, refreshes page changes, and retries page failures', async () => {
    const providerId = 'extract-image-token-merge'
    const ids = ['fal-ai/a', 'fal-ai/b']
    const db = getDb(env)
    await db.insert(providers).values({
      id: providerId,
      displayName: 'FAL',
      specSourceUrl: 'https://api.fal.ai/v1/models',
    })
    for (const rawId of ids) {
      const endpointId = `${providerId}/${rawId}`
      await db.insert(endpoints).values({
        id: endpointId,
        providerId,
        activity: 'image',
        method: 'POST',
        path: `/${rawId}`,
      })
      await db.insert(schemaVersions).values({
        id: `${endpointId}:input`,
        endpointId,
        kind: 'input',
        contentHash: 'b'.repeat(64),
        schema: JSON.stringify({
          properties: {
            resolution: { type: 'string', enum: ['1K', '2K', '4K'] },
            num_images: { type: 'integer' },
          },
        }),
        derivation: 'upstream-spec',
        createdAt: NOW,
      })
      await db.insert(models).values({
        id: modelDbId(providerId, rawId),
        providerId,
        rawId,
        activity: 'image',
        firstSeenAt: NOW,
        lastSeenAt: NOW,
      })
    }
    const files = new Map<string, string | { status: number }>([
      ...ids.map((id) => [falLlmsTxtUrl(id), LLMS] as const),
      [falModelPageUrl(ids[0]!), page(1120)],
      [falModelPageUrl(ids[1]!), page(2240)],
    ])
    const deps = {
      db,
      kv: env.SCHEMA_CACHE,
      secrets: {},
      providerId,
      now: () => NOW,
      fetchText: (url: string) => Promise.resolve(files.get(url) ?? null),
    }
    const cardOf = async (id: string): Promise<RateCard> => {
      const row = await db.query.models.findFirst({
        where: eq(models.id, modelDbId(providerId, id)),
      })
      return row?.pricing as RateCard
    }
    const first = await extractFalPricing(deps)
    expect(first).toMatchObject({ compiled: 2, written: 2, deduped: 0 })
    expect(priceDetailed(await cardOf(ids[0]!), {}).amount).toBeCloseTo(
      (1120 * 35.294) / 1e6,
    )
    expect(priceDetailed(await cardOf(ids[1]!), {}).amount).toBeCloseTo(
      (2240 * 35.294) / 1e6,
    )
    expect(await extractFalPricing(deps)).toMatchObject({
      hashSkipped: 2,
      written: 0,
    })
    files.set(falModelPageUrl(ids[0]!), page(3360))
    expect(await extractFalPricing(deps)).toMatchObject({
      hashSkipped: 1,
      compiled: 1,
      written: 1,
    })
    expect(priceDetailed(await cardOf(ids[0]!), {}).amount).toBeCloseTo(
      (3360 * 35.294) / 1e6,
    )
    files.set(falModelPageUrl(ids[0]!), { status: 503 })
    expect(await extractFalPricing(deps)).toMatchObject({
      fetchFailed: 1,
      cursor: 'fal-ai/b',
      written: 0,
    })
    expect(priceDetailed(await cardOf(ids[0]!), {}).amount).toBeCloseTo(
      (3360 * 35.294) / 1e6,
    )
  })
})
