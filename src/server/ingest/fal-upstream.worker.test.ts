import { describe, expect, it } from 'vitest'
import { env } from 'cloudflare:test'
import { eq } from 'drizzle-orm'

import { getDb } from '#/db/index.ts'
import { models } from '#/db/schema.ts'
import { getModelDetail } from '#/server/catalog.ts'
import { falProvider } from '#/server/providers/fal.ts'
import type { ModelInfo, ProviderConfig } from '#/server/providers/types.ts'
import { modelDbId, pollProviderModels } from './poll-models.ts'
import type { SyncDeps } from './sync.ts'
import { reconcileSameAs } from './model-identity.ts'

function deps(): SyncDeps {
  let now = 1_781_150_000
  return { db: getDb(env), kv: env.SCHEMA_CACHE, secrets: {}, now: () => now++ }
}

function maker(
  id: string,
  listed: Array<ModelInfo>,
  modelNamespaces: Array<string> = [],
): ProviderConfig {
  return {
    id,
    displayName: id,
    specSourceUrl: `https://example.com/${id}`,
    defaultDerivation: 'upstream-spec',
    modelNamespaces,
    fetchSpec: async () => ({
      specs: [],
      sources: [],
      outputStrategy: 'post-200',
    }),
    listModels: async () => ({ models: listed }),
    classify: () => null,
  }
}

const SOURCE = {
  derivation: 'listing',
  sourceUrl: 'https://api.fal.ai/v1/models',
  path: 'endpoint_id',
}

describe('FAL states the upstream from the endpoint id prefix (#904)', () => {
  it('links each resolving kind, stores an unresolved one, and states none for fal-ai or the router', async () => {
    const d = deps()
    // The FAL ids are live ones (2026-12-13). The maker rows are shaped to
    // reach each tier: the dated OpenAI id and the hyphenated BytePlus id
    // stand in for an alias match and a dots-as-hyphens match.
    await pollProviderModels(
      d,
      maker('gemini', [{ rawId: 'lyria-3.5' }], ['google']),
    )
    await pollProviderModels(
      d,
      maker('openai', [
        { rawId: 'gpt-image-2-2026-04-21', aliases: ['gpt-image-2'] },
      ]),
    )
    await pollProviderModels(
      d,
      maker('byteplus', [{ rawId: 'seed-audio-1-0' }], ['bytedance']),
    )
    await pollProviderModels(d, maker('alibaba', [{ rawId: 'happywan-prime' }]))
    const listed = [
      'google/lyria-3.5',
      'openai/gpt-image-2/edit',
      'bytedance/seed-audio-1.0',
      'alibaba/happy-wan/prime/text-to-video',
      'bria/bria_video_eraser/erase/mask',
      'fal-ai/flux/dev',
      'openrouter/router/video',
      'openrouter/router',
    ]
    await pollProviderModels(d, {
      ...falProvider,
      listModels: async () => ({
        models: listed.map((rawId) => ({ rawId })),
      }),
    })
    await reconcileSameAs(d.db, 1_781_150_100)

    const detail = (rawId: string) => getModelDetail(d.db, 'fal', rawId)
    const exact = await detail('google/lyria-3.5')
    expect(exact?.sameAs).toEqual({ provider: 'gemini', rawId: 'lyria-3.5' })
    expect(exact?.factSources?.sameAs).toEqual(SOURCE)
    expect((await detail('openai/gpt-image-2/edit'))?.sameAs).toEqual({
      provider: 'openai',
      rawId: 'gpt-image-2-2026-04-21',
    })
    const dotted = await detail('bytedance/seed-audio-1.0')
    expect(dotted?.sameAs).toEqual({
      provider: 'byteplus',
      rawId: 'seed-audio-1-0',
    })
    expect(dotted?.factSources?.sameAs).toEqual({ ...SOURCE, normalized: true })

    const evidence = async (rawId: string) => {
      const [row] = await d.db
        .select()
        .from(models)
        .where(eq(models.id, modelDbId('fal', rawId)))
      return [row?.upstreamProvider, row?.upstreamRawId]
    }
    // Stated, and no row at the maker has that id: no link, never by name.
    expect(await evidence('alibaba/happy-wan/prime/text-to-video')).toEqual([
      'alibaba',
      'happy-wan',
    ])
    expect(
      (await detail('alibaba/happy-wan/prime/text-to-video'))?.sameAs,
    ).toBeNull()
    // A prefix no provider claims is stored the same way.
    expect(await evidence('bria/bria_video_eraser/erase/mask')).toEqual([
      'bria',
      'bria_video_eraser',
    ])
    for (const rawId of [
      'fal-ai/flux/dev',
      'openrouter/router/video',
      'openrouter/router',
    ]) {
      expect(await evidence(rawId)).toEqual([null, null])
    }
  })
})
