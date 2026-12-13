import { afterEach, describe, expect, it } from 'vitest'

import {
  MINIMAX_MAX_COMPLETION_TOKENS,
  MINIMAX_PRICING_LLM_MDX,
  MINIMAX_SDK_PAGE,
  minimaxPricingHtml,
} from '../fixtures/minimax-docs.ts'
import {
  MINIMAX_CHAT_SPEC_URL,
  MINIMAX_MESSAGES_SPEC_URL,
  MINIMAX_PRICING_URL,
  MINIMAX_SDK_URL,
} from '../minimax-docs.ts'
import { MINIMAX_MEDIA_ROUTES } from '../minimax-media.ts'
import { MINIMAX_MODELS_URL, provider } from './minimax.ts'

/** Excerpt of platform.minimax.io models-intro.md (2026-10-04). */
const FIXTURE = `
### Language

| **Models** | **Description** |
| :- | :- |
| [MiniMax-M2.7](/docs/api-reference/text-anthropic-api) | Beginning the journey |
| <a href="/docs/api-reference/text-anthropic-api">MiniMax-M3</a> | Frontier |

### Video

| **Models** | **Description** |
| :- | :- |
| [MiniMax H3](/docs/api-reference/video-generation-v2-create) | Next-gen open general-purpose multimodal video model |
| [MiniMax H3 Max](/docs/api-reference/video-generation-v2-create) | High-speed video model post-trained by [fal.ai](https://fal.ai/) on MiniMax H3 |

### Audio

| **Models** | **Description** |
| :- | :- |
| [speech-2.8-hd](/docs/api-reference/speech-t2a-http) | Ultra-realistic quality featuring sound tags |
| [speech-2.8-turbo](/docs/api-reference/speech-t2a-http) | Seamless speed meets natural flow |
`

const CHAT_SPEC = {
  openapi: '3.1.0',
  paths: { '/v1/chat/completions': { post: {} } },
  components: {
    schemas: {
      ChatCompletionReq: {
        properties: {
          max_completion_tokens: {
            type: 'integer',
            description: MINIMAX_MAX_COMPLETION_TOKENS,
          },
        },
      },
    },
  },
}

/** One media document: a POST at `path` whose request names `models`. */
function mediaSpec(
  path: string,
  models: Array<string>,
  properties: Record<string, unknown>,
): string {
  return JSON.stringify({
    openapi: '3.1.0',
    paths: {
      [path]: {
        post: {
          requestBody: {
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Req' },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        Req: {
          type: 'object',
          properties: {
            model: { type: 'string', enum: models },
            ...properties,
          },
        },
        ContentItem: {
          type: 'object',
          properties: {
            type: {
              type: 'string',
              enum: ['text', 'image_url', 'video_url', 'audio_url'],
            },
          },
        },
      },
    },
  })
}

/**
 * Trimmed from the platform.minimax.io api-reference documents
 * (2026-12-13): the `model` enum and the request properties that name media.
 */
const [IMAGE, EDITS, VIDEO, SPEECH] = MINIMAX_MEDIA_ROUTES.map(
  (route) => route.url,
)
const MEDIA_PAGES: Record<string, string> = {
  [IMAGE ?? '']: mediaSpec(
    '/v1/images/generations',
    ['MiniMax-H3-Image', 'MiniMax-H3-Image-Highspeed'],
    { prompt: { type: 'string' }, n: { type: 'integer' } },
  ),
  [EDITS ?? '']: mediaSpec(
    '/v1/images/edits',
    ['MiniMax-H3-Image', 'MiniMax-H3-Image-Highspeed'],
    { prompt: { type: 'string' }, images: { type: 'array' } },
  ),
  [VIDEO ?? '']: mediaSpec('/v2/video_generation', ['MiniMax-H3'], {
    content: {
      type: 'array',
      items: { $ref: '#/components/schemas/ContentItem' },
    },
    duration: { type: 'integer' },
  }),
  [SPEECH ?? '']: mediaSpec(
    '/v1/t2a_v2',
    ['speech-2.8-hd', 'speech-2.8-turbo', 'speech-02-hd'],
    { text: { type: 'string' }, voice_setting: { type: 'object' } },
  ),
}

const PAGES: Record<string, string> = {
  ...MEDIA_PAGES,
  [MINIMAX_MODELS_URL]: FIXTURE,
  [MINIMAX_SDK_URL]: MINIMAX_SDK_PAGE,
  [MINIMAX_PRICING_URL]: minimaxPricingHtml(MINIMAX_PRICING_LLM_MDX),
  [MINIMAX_CHAT_SPEC_URL]: JSON.stringify(CHAT_SPEC),
  [MINIMAX_MESSAGES_SPEC_URL]: JSON.stringify({
    openapi: '3.1.0',
    paths: { '/anthropic/v1/messages': { post: {} } },
  }),
}

const originalFetch = globalThis.fetch

function mockFetch(pages: Record<string, string>): void {
  globalThis.fetch = ((url: string) => {
    const page = pages[String(url)]
    return page === undefined
      ? Promise.reject(new Error(`unexpected fetch: ${String(url)}`))
      : Promise.resolve(new Response(page))
  }) as typeof fetch
}

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('minimax', () => {
  it('lists linked model ids and fills chat rows from the docs pages', async () => {
    mockFetch(PAGES)

    const listed = await provider.listModels({})

    expect(listed.models.map((model) => [model.rawId, model.activity])).toEqual(
      [
        ['MiniMax-M2.7', 'chat'],
        ['MiniMax-M3', 'chat'],
        ['speech-2.8-hd', 'audio'],
        ['speech-2.8-turbo', 'audio'],
      ],
    )
    const m3 = listed.models.find((model) => model.rawId === 'MiniMax-M3')
    expect(m3).toMatchObject({
      contextWindow: 1_000_000,
      maxOutput: 524_288,
      modalities: { input: ['text', 'image', 'video'], output: ['text'] },
      reasoning: { mode: 'adaptive', mandatory: false },
      pricing: {
        tables: {
          rate: { standard: { base: { input_tokens: 0.3 / 1e6 } } },
        },
        source: { url: MINIMAX_PRICING_URL },
      },
      factSources: {
        contextWindow: {
          derivation: 'docs-derived',
          sourceUrl: MINIMAX_SDK_URL,
        },
        maxOutput: { sourceUrl: MINIMAX_CHAT_SPEC_URL },
        modalities: { sourceUrl: MINIMAX_SDK_URL },
        reasoning: { sourceUrl: MINIMAX_SDK_URL },
        pricing: { sourceUrl: MINIMAX_PRICING_URL },
      },
    })
    // Speech rows bind the route whose `model` enum names them.
    expect(
      listed.models.find((model) => model.rawId === 'speech-2.8-hd'),
    ).toMatchObject({
      rawId: 'speech-2.8-hd',
      activity: 'audio',
      pricing: null,
      schemaEndpointId: 'v1/t2a_v2',
      otherSchemaEndpointIds: null,
      modalities: { input: ['text'], output: ['audio'] },
      factSources: {
        schemaEndpointId: { derivation: 'upstream-spec', sourceUrl: SPEECH },
        modalities: { derivation: 'upstream-spec', sourceUrl: SPEECH },
      },
    })
    expect(listed.docsFailures?.failed).toBe(0)
    expect(listed.models.some((model) => model.rawId === 'fal.ai')).toBe(false)
    expect(listed.models.some((model) => model.rawId === 'MiniMax H3')).toBe(
      false,
    )
  })

  it('binds image and video rows from their documents', async () => {
    mockFetch({
      ...PAGES,
      [MINIMAX_MODELS_URL]: [
        '### Video',
        '',
        '| **Models** | **Description** |',
        '| :- | :- |',
        '| [MiniMax-H3](/docs/api-reference/video-generation-v2-create) | Video |',
        '| [MiniMax-H9](/docs/api-reference/video-generation-v2-create) | Unnamed |',
        '',
        '### Image',
        '',
        '| **Models** | **Description** |',
        '| :- | :- |',
        '| [MiniMax-H3-Image](/docs/api-reference/image-generation-h3-generations) | Image |',
      ].join('\n'),
    })

    const listed = await provider.listModels({})
    const row = (id: string) =>
      listed.models.find((model) => model.rawId === id)

    expect(row('MiniMax-H3')).toMatchObject({
      schemaEndpointId: 'v2/video_generation',
      modalities: {
        input: ['text', 'image', 'audio', 'video'],
        output: ['video'],
      },
    })
    expect(row('MiniMax-H3-Image')).toMatchObject({
      schemaEndpointId: 'v1/images/generations',
      otherSchemaEndpointIds: ['v1/images/edits'],
      modalities: { input: ['text', 'image'], output: ['image'] },
    })
    // A row no document names binds nothing.
    expect(row('MiniMax-H9')).toEqual({
      rawId: 'MiniMax-H9',
      activity: 'video',
      pricing: null,
    })
  })

  it('keeps stored media facts when a media document fails', async () => {
    mockFetch({ ...PAGES, [VIDEO ?? '']: '{"openapi":"3.1.0","paths":{}}' })

    const listed = await provider.listModels({})

    expect(
      listed.models.find((model) => model.rawId === 'speech-2.8-hd'),
    ).toEqual({
      rawId: 'speech-2.8-hd',
      activity: 'audio',
      pricing: null,
      absent: { schemaEndpointId: 'unavailable', modalities: 'unavailable' },
    })
    expect(listed.docsFailures?.first[0]?.error).toContain(
      '/v2/video_generation: no POST operation',
    )
  })

  it('prices from the HTML page when llms-full.txt renders tabs as labels', async () => {
    // platform.minimax.io/docs/llms-full.txt (2026-10-21): `<Tab>` titles
    // are bold lines and the struck price is gone (#399). Nothing reads it.
    const flattened = [
      '# Pricing Overview',
      'Source: https://platform.minimax.io/docs/pricing/overview',
      '',
      '## LLM',
      '',
      '**Standard**',
      '',
      '| Model | Input | Output | Prompt caching Read |',
      '| :- | :- | :- | :- |',
      '| **MiniMax-M3** ≤ 512k input tokens | \\$0.30 / M tokens | \\$1.20 / M tokens | \\$0.06 / M tokens |',
    ].join('\n')
    mockFetch({
      ...PAGES,
      'https://platform.minimax.io/docs/llms-full.txt': flattened,
    })

    const listed = await provider.listModels({})

    const m3 = listed.models.find((model) => model.rawId === 'MiniMax-M3')
    expect(m3?.pricing).toMatchObject({
      tables: {
        rate: {
          standard: {
            base: { input_tokens: 0.3 / 1e6 },
            '512000': { input_tokens: 0.6 / 1e6 },
          },
        },
      },
    })
  })

  it('throws when a docs page parses nothing', async () => {
    mockFetch({
      ...PAGES,
      [MINIMAX_PRICING_URL]: minimaxPricingHtml(
        MINIMAX_PRICING_LLM_MDX.replaceAll('`Input`', '`Input (batch)`'),
      ),
    })
    await expect(provider.listModels({})).rejects.toThrow(
      'minimax pricing page: parsed 0 model rows',
    )
  })

  it('syncs the chat and media documents and binds chat rows to chat completions', async () => {
    mockFetch(PAGES)

    const spec = await provider.fetchSpec({})

    expect(spec.sources.map((source) => source.url)).toEqual([
      MINIMAX_CHAT_SPEC_URL,
      MINIMAX_MESSAGES_SPEC_URL,
      IMAGE,
      EDITS,
      VIDEO,
      SPEECH,
    ])
    expect(spec.specs).toHaveLength(6)
    expect(provider.classify('/v1/images/generations', {})).toBe('image')
    expect(provider.classify('/v1/images/edits', {})).toBe('image')
    expect(provider.classify('/v2/video_generation', {})).toBe('video')
    expect(provider.classify('/v2/video_regeneration', {})).toBeNull()
    expect(provider.classify('/v1/t2a_v2', {})).toBe('audio')
    expect(provider.classify('/v1/chat/completions', {})).toBe('chat')
    expect(provider.classify('/anthropic/v1/messages', {})).toBe('chat')
    expect(
      provider.classify('/anthropic/v1/messages/count_tokens', {}),
    ).toBeNull()
    expect(
      provider.generationEndpointId?.({
        rawId: 'MiniMax-M3',
        activity: 'chat',
      }),
    ).toBe('v1/chat/completions')
    expect(
      provider.generationEndpointId?.({
        rawId: 'speech-2.8-hd',
        activity: 'audio',
      }),
    ).toBeNull()
  })
})
