import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

import { findDanglingRefs } from '#/server/ingest/bundle.ts'
import {
  runIngestScope,
  takeIngestEvents,
} from '#/server/ingest/ingest-signals.ts'
import { classifyAndBundle } from '#/server/ingest/sync.ts'
import { cardRequestParamsOk } from '#/server/rate-card.ts'
import {
  arkChatCapabilities,
  arkTaskActivity,
  byteplusProvider,
} from './byteplus.ts'
import {
  BYTEPLUS_MODEL_LIST_URL,
  BYTEPLUS_RELEASE_URLS,
  BYTEPLUS_SQUARE_DETAIL,
  fetchByteplusSquare,
  parseByteplusReleaseMakers,
  parseByteplusSquareMaker,
  BYTEPLUS_PRICING_URL,
  BYTEPLUS_VIDEO_GUIDE_URL,
  compileSeedreamProCard,
  parseByteplusMakers,
} from './byteplus-pricing.ts'
import type { ByteplusDoc } from './byteplus-pricing.ts'
import modelListProviders from './fixtures/byteplus-model-list-providers.json'
import squareDetail from './fixtures/byteplus-square-detail.json'
import { BYTEPLUS_AUDIO_GENERATION_PRICING_URL } from './byteplus-audio-generation.ts'
import {
  BYTEPLUS_ASR_PRICING_URL,
  BYTEPLUS_AUDIO_API_URL,
  BYTEPLUS_AUDIO_PRICING_URL,
  BYTEPLUS_TTS_BILLING_URL,
} from './byteplus-speech-pricing.ts'
import { SEEDANCE_DURATION_DOCS } from './byteplus-video-duration.ts'
import { BYTEPLUS_REASONING_URL } from './reasoning-config.ts'
import { pricingDoc, routerHtml } from './fixtures/byteplus-pricing-doc.ts'
import type { PricingTable } from './fixtures/byteplus-pricing-doc.ts'
import { docFixtureHtml } from './fixtures/byteplus-doc.ts'

/**
 * One chat, video, and image row, enough for listModels to attach cards
 * without fetching the live pricing page (that fetch races other tests'
 * fetch stubs).
 */
function pricingFixtureHtml(): string {
  return routerHtml(pricingDoc(PRICING_TABLES))
}

/** The tutorial's model and pixel tables, one Seedance 1.0 row each. */
function guideFixtureHtml(): string {
  return docFixtureHtml([
    [
      ['Model name', '', 'Seedance 1.0 Pro'],
      ['Model ID', '', 'seedance-1-0-pro-250528'],
      ['', 'Frame rate', '24 fps'],
    ],
    [
      ['Resolution', 'Aspect ratio', 'Seedance 1.0 series'],
      ['1080p', '16:9', '1920×1088'],
    ],
  ])
}

/** The thinking page: one effort list and one supported-models row. */
function reasoningFixtureHtml(): string {
  return docFixtureHtml([
    '## Adjust chain-of-thought length',
    'minimal',
    'high',
    [
      ['Supported models', 'Default value'],
      ['* seed-2-0-lite-260428', 'high'],
    ],
    '## Pass thinking content back',
  ])
}

/** Model list alias for the lite Seedream row the pricing fixture names. */
function modelListFixtureHtml(): string {
  const data = {
    '0': {
      ops: [
        {
          insert:
            'seedream-5-0-260128\n(also supports: seedream-5-0-lite-260128)\n',
        },
      ],
    },
  }
  const router = {
    loaderData: { page: { curDoc: { Content: JSON.stringify({ data }) } } },
  }
  return `<script>window._ROUTER_DATA = ${JSON.stringify(router)}</script>`
}

const releasePage = (year: string) => () =>
  readFileSync(
    new URL(
      `./fixtures/byteplus-model-releases-${year}.md.txt`,
      import.meta.url,
    ),
    'utf8',
  )
const [RELEASES_2026 = '', RELEASES_2025 = ''] = BYTEPLUS_RELEASE_URLS

/** Pages the provider fetches besides the Ark listing, by URL. */
const DOC_FIXTURES: Record<string, () => string> = {
  [RELEASES_2026]: releasePage('2026'),
  [RELEASES_2025]: releasePage('2025'),
  [BYTEPLUS_PRICING_URL]: pricingFixtureHtml,
  [BYTEPLUS_VIDEO_GUIDE_URL]: guideFixtureHtml,
  [BYTEPLUS_REASONING_URL]: reasoningFixtureHtml,
  [BYTEPLUS_MODEL_LIST_URL]: modelListFixtureHtml,
  [BYTEPLUS_AUDIO_PRICING_URL]: () =>
    docFixtureHtml([
      [
        ['Payment', 'Package', 'Fee (USD)', 'Unit', 'Valid Period'],
        ['Pay-as-you-go', '-', '0.15', 'minute', '-'],
      ],
    ]),
  [BYTEPLUS_AUDIO_API_URL]: () =>
    docFixtureHtml([
      'This is also the duration used for billing, with a maximum of 120s.',
    ]),
  [BYTEPLUS_ASR_PRICING_URL]: () =>
    docFixtureHtml([
      'Audio File ASR Fast Mode:',
      [
        ['Payment', 'Package', 'Fee (USD)', 'Unit', 'Valid Period'],
        ['Pay-as-you-go', '-', '0.36', 'USD / Hour', '-'],
      ],
    ]),
  [BYTEPLUS_TTS_BILLING_URL]: () =>
    docFixtureHtml([
      'TTS 3.0 Pricing',
      [
        ['Payment', 'Fee (USD)', 'Unit'],
        ['Pay-as-you-go', '$20', 'USD / million characters'],
      ],
      'TTS 2.0 Pricing',
      [
        ['Payment', 'Package', 'Fee (USD)', 'Unit', 'Valid Period'],
        ['Pay-as-you-go', '-', '$30', 'USD / million characters', '-'],
      ],
      'Each Chinese character counts as two',
      'Each English or Greek letter, punctuation mark, special symbol, space, or carriage return counts as one character',
      'Speech Synthesis Markup Language (SSML) characters count toward billing',
      'Audio tag characters also count toward billing at USD 20 / million characters',
    ]),
  [BYTEPLUS_AUDIO_GENERATION_PRICING_URL]: () =>
    [
      '## Audio generation models',
      '',
      'Billed on usage.duration_ms.',
      'Audio track separation is billed separately for each output track.',
      'A composite track counts as one output track.',
      '',
      '| Model name | Task type | Output unit price (per minute) |',
      '| :--- | :--- | ---: |',
      '| Dola-Seed-Audio-1.5 | Text-to-audio | $0.15 |',
      '| ^^ | Multimodal reference-to-audio (input without video) | $0.15 |',
      '| ^^ | Multimodal reference-to-audio (input with video) | $0.90 |',
      '| ^^ | Video translation and dubbing | $0.60 |',
      '| ^^ | Audio track separation | $0.05 |',
      '',
    ].join('\n'),
}

const PRICING_TABLES: Array<PricingTable> = [
  {
    tab: 'Standard',
    rows: [
      [
        'Provider',
        'Model ID',
        'Prompt length',
        'Input',
        'Cached input',
        'Cache storage',
        'Output',
      ],
      [
        'ByteDance',
        'seed-2-0-pro-260328',
        'Not applicable',
        '$0.50',
        '$0.10',
        '$0.0083',
        '$3.00',
      ],
    ],
  },
  {
    tab: 'Input without video',
    rows: [
      ['Model', 'Online inference', '', '', 'Offline inference'],
      ['', '480p and 720p', '1080p', '4K', ''],
      ['seedance-1-0-pro-250528', '$2.5', '', '', '$1.25'],
    ],
    merges: [
      [[0], [1, 2, 3]],
      [[2], [1, 2, 3]],
    ],
  },
  {
    rows: [
      ['Model ID', 'Input image', 'Output image'],
      ['seedream-5-0-lite-260128', 'Free', '$0.035'],
      ['seedream-4-5-251128', 'Free', '$0.04'],
      ['seedream-4-0-250828', 'Free', '$0.03'],
    ],
  },
]

/**
 * Minimal stand-ins for the four `service/arkruntime/model` files fetchSpec
 * pulls — enough Go to define every endpoint root and its closure.
 */
const GO_FIXTURES: Record<string, string> = {
  'chat_completion.go': `
type ThinkingType string
const (
	ThinkingTypeEnabled  ThinkingType = "enabled"
	ThinkingTypeDisabled ThinkingType = "disabled"
)
type Thinking struct {
	Type ThinkingType \`json:"type"\`
}
type ChatCompletionMessage struct {
	Role    string \`json:"role"\`
	Content string \`json:"content,omitempty"\`
}
type CreateChatCompletionRequest struct {
	Model       string                   \`json:"model"\`
	Messages    []*ChatCompletionMessage \`json:"messages"\`
	MaxTokens   *int                     \`json:"max_tokens,omitempty"\`
	Thinking    *Thinking                \`json:"thinking,omitempty"\`
	ServiceTier *string                  \`json:"service_tier,omitempty"\`
}
type ChatCompletionResponse struct {
	ID    string \`json:"id"\`
	Model string \`json:"model"\`
	Usage Usage  \`json:"usage"\`
}
`,
  'images.go': `
type GenerateImagesRequest struct {
	Model     string      \`json:"model"\`
	Prompt    string      \`json:"prompt"\`
	Image     interface{} \`json:"image,omitempty"\`
	Size      *string     \`json:"size,omitempty"\`
	Watermark *bool       \`json:"watermark,omitempty"\`
	SequentialImageGeneration *string \`json:"sequential_image_generation,omitempty"\`
}
type ImagesResponse struct {
	Model string \`json:"model"\`
}
`,
  'content_generation.go': `
type CreateContentGenerationContentItem struct {
	Type string  \`json:"type"\`
	Text *string \`json:"text,omitempty"\`
}
type ExtraBody map[string]interface{}
type CreateContentGenerationTaskRequest struct {
	Model      string                                \`json:"model"\`
	Content    []*CreateContentGenerationContentItem \`json:"content"\`
	Resolution *string                               \`json:"resolution,omitempty"\`
	ExtraBody  \`json:"-"\`
}
type CreateContentGenerationTaskResponse struct {
	ID string \`json:"id"\`
}
type GetContentGenerationTaskResponse struct {
	ID      string  \`json:"id"\`
	Status  string  \`json:"status"\`
	Content Content \`json:"content"\`
}
type Content struct {
	VideoURL string \`json:"video_url"\`
}
`,
  'common.go': `
type Usage struct {
	PromptTokens int \`json:"prompt_tokens"\`
	TotalTokens  int \`json:"total_tokens"\`
}
`,
}

/** Serve the Go fixtures (or fail them) for the duration of `run`. */
async function withGoSdk<T>(
  mode: 'ok' | 'unreachable',
  run: () => Promise<T>,
): Promise<{
  result: T
  urls: Array<string>
  authorizations: Array<string | null>
}> {
  const original = globalThis.fetch
  const urls: Array<string> = []
  const authorizations: Array<string | null> = []
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const href = String(url)
    urls.push(href)
    authorizations.push(new Headers(init?.headers).get('Authorization'))
    if (mode === 'unreachable') return Promise.reject(new Error('network down'))
    const file = Object.keys(GO_FIXTURES).find((f) => href.endsWith(f))
    return Promise.resolve(
      file
        ? new Response(GO_FIXTURES[file])
        : new Response('not found', { status: 404 }),
    )
  }) as typeof fetch
  try {
    return { result: await run(), urls, authorizations }
  } finally {
    globalThis.fetch = original
  }
}

describe('byteplus spec generated from the Go SDK', () => {
  it('classifies and bundles the generation endpoints without warnings', async () => {
    const {
      result: fetched,
      urls,
      authorizations,
    } = await withGoSdk('ok', () => byteplusProvider.fetchSpec({}))
    // All four model files come from the SDK's default branch.
    expect(urls).toHaveLength(4)
    for (const url of urls) {
      expect(url).toMatch(
        /^https:\/\/raw\.githubusercontent\.com\/byteplus-sdk\/byteplus-go-sdk-v2\/main\/service\/arkruntime\/model\/\w+\.go$/,
      )
    }
    expect(fetched.warnings ?? []).toEqual([])
    expect(fetched.specs).toHaveLength(2)
    // Ark is provenanced to the SDK; Seed Speech stays on the docs URL.
    expect(fetched.sources[0]?.url).toBe(
      'https://github.com/byteplus-sdk/byteplus-go-sdk-v2/tree/main/service/arkruntime/model',
    )
    expect(fetched.sources[1]?.url).toMatch(/^https:\/\/docs\.byteplus\.com\//)
    expect(authorizations).toEqual([null, null, null, null])
    for (const source of fetched.sources) {
      expect(source.hash).toMatch(/^[0-9a-f]{64}$/)
    }

    const { endpoints, warnings } = classifyAndBundle(byteplusProvider, fetched)
    expect(warnings).toEqual([])
    expect(
      endpoints
        .map((e): [string, string] => [e.dbId, e.activity])
        .sort(([aId, aAct], [bId, bAct]) =>
          aId < bId
            ? -1
            : aId > bId
              ? 1
              : aAct < bAct
                ? -1
                : aAct > bAct
                  ? 1
                  : 0,
        ),
    ).toEqual([
      ['byteplus/auc/bigmodel/recognize/flash', 'audio'],
      ['byteplus/chat/completions', 'chat'],
      ['byteplus/contents/generations', 'audio'],
      ['byteplus/contents/generations/tasks', 'video'],
      ['byteplus/contents/generations/tasks/{id}', 'video'],
      ['byteplus/contents/generations/tasks/{id}:delete', 'video'],
      ['byteplus/images/generations', 'image'],
      ['byteplus/text-to-speech/{voice_id}/streaming', 'audio'],
      ['byteplus/tts/create', 'audio'],
    ])

    for (const endpoint of endpoints) {
      expect(endpoint.input, endpoint.dbId).toBeDefined()
      if (endpoint.method !== 'DELETE') {
        expect(endpoint.output, endpoint.dbId).toBeDefined()
      }
      if (endpoint.input) expect(findDanglingRefs(endpoint.input)).toEqual([])
      if (endpoint.output) expect(findDanglingRefs(endpoint.output)).toEqual([])
    }

    const chat = endpoints.find((e) => e.dbId === 'byteplus/chat/completions')
    expect(chat?.input?.required).toEqual(['model', 'messages'])
    const video = endpoints.find(
      (e) => e.dbId === 'byteplus/contents/generations/tasks',
    )
    expect(video?.input?.required).toEqual(['model', 'content'])
    const task = endpoints.find(
      (e) => e.dbId === 'byteplus/contents/generations/tasks/{id}',
    )
    expect(task?.method).toBe('GET')
    expect(task?.input?.required).toEqual(['id'])
    const cancel = endpoints.find(
      (e) => e.dbId === 'byteplus/contents/generations/tasks/{id}:delete',
    )
    expect(cancel?.method).toBe('DELETE')
    expect(cancel?.input?.required).toEqual(['id'])
    expect(cancel?.output).toBeUndefined()
    const defs = task?.output?.$defs as
      | Record<string, { properties?: Record<string, unknown> }>
      | undefined
    expect(defs?.Content?.properties?.video_url).toMatchObject({
      type: 'string',
    })
  })

  it('re-applies curated fields and descriptions the SDK omits', async () => {
    const { result: fetched } = await withGoSdk('ok', () =>
      byteplusProvider.fetchSpec({}),
    )
    const { endpoints } = classifyAndBundle(byteplusProvider, fetched)
    const chat = endpoints.find((e) => e.dbId === 'byteplus/chat/completions')
    const props = chat?.input?.properties as Record<
      string,
      Record<string, unknown>
    >
    // Present in the fixture, so straight from the SDK.
    expect(props.thinking).toBeDefined()
    // Absent from the SDK entirely — restored from the curated list.
    expect(props.reasoning_effort).toMatchObject({ type: 'string' })
    expect(props.top_k).toMatchObject({ type: 'integer' })
    expect(props.seed).toMatchObject({ type: 'integer' })
    // Curated prose beats the (here absent) Go doc comment.
    expect(String(props.model?.description)).toContain('Ark model id')

    const image = endpoints.find(
      (e) => e.dbId === 'byteplus/images/generations',
    )
    const imageProps = image?.input?.properties as Record<
      string,
      Record<string, unknown>
    >
    expect(String(imageProps.watermark?.description)).toContain(
      'DEFAULTS TO TRUE',
    )
  })

  it('falls back to the embedded document when the SDK is unreachable', async () => {
    const { result: fetched } = await withGoSdk('unreachable', () =>
      byteplusProvider.fetchSpec({}),
    )
    expect(fetched.specs).toHaveLength(2)
    expect(fetched.sources[0]?.url).toMatch(/^https:\/\/docs\.byteplus\.com\//)
    expect(fetched.warnings?.[0]).toContain('served the embedded Ark document')

    // Degraded freshness, not a degraded service: every endpoint survives.
    const { endpoints, warnings } = classifyAndBundle(byteplusProvider, fetched)
    expect(warnings).toEqual([])
    expect(endpoints).toHaveLength(9)
  })

  it.each(['ok', 'unreachable'] as const)(
    'images schema (%s SDK) carries every request field the Seedream 5.0 pro card reads',
    async (mode) => {
      const { result: fetched } = await withGoSdk(mode, () =>
        byteplusProvider.fetchSpec({}),
      )
      const image = classifyAndBundle(byteplusProvider, fetched).endpoints.find(
        (e) => e.dbId === 'byteplus/images/generations',
      )
      const props = Object.keys(image?.input?.properties ?? {})
      const card = compileSeedreamProCard(
        {
          extraInput: 0.003,
          maxLowPixels: 2.61e6,
          lowLevel: '1.5K',
          low: 0.045,
          high: 0.09,
        },
        {
          url: BYTEPLUS_PRICING_URL,
          hash: 'a'.repeat(64),
          extractedAt: '2026-10-02T00:00:00Z',
        },
      )
      // The write gate refuses a card whose request param the schema lacks.
      expect(card && cardRequestParamsOk(card, new Set(props))).toBe(true)
    },
  )

  it('derives identical content hashes on every build (sync idempotence)', async () => {
    const { result: a } = await withGoSdk('ok', () =>
      byteplusProvider.fetchSpec({}),
    )
    const { result: b } = await withGoSdk('ok', () =>
      byteplusProvider.fetchSpec({}),
    )
    expect(a.sources.map((s) => s.hash)).toEqual(b.sources.map((s) => s.hash))
  })

  it('does not send GITHUB_TOKEN to raw.githubusercontent.com', async () => {
    const { urls, authorizations } = await withGoSdk('ok', () =>
      byteplusProvider.fetchSpec({ GITHUB_TOKEN: 'ghp_test' }),
    )
    expect(urls).toHaveLength(4)
    for (const url of urls) {
      expect(url.startsWith('https://raw.githubusercontent.com/')).toBe(true)
    }
    expect(authorizations).toEqual([null, null, null, null])
  })
})

/** A rendered detail page that names `family` and lists no card. */
function squareSilence(family: string): string {
  return `"bootstrap":{"kind":"detail","modelName":"${family}","data":{"modelTabs":{"items":[]}}}`
}

/**
 * Detail bootstrap in the live shape. `iconBefore` is an iconUrl placed
 * ahead of displayName, which the old 600-character window would miss.
 */
function squareDetailCard(
  family: string,
  maker: string,
  iconBefore = '',
): string {
  const vendor =
    iconBefore === ''
      ? `{"name":"Bytedance","displayName":"${maker}"}`
      : `{"iconUrl":"${iconBefore}","displayName":"${maker}","name":"Bytedance"}`
  return `"bootstrap":{"kind":"detail","modelName":"${family}","data":{"modelTabs":{"items":[{"model":{"name":"${family}","vendor":${vendor}}}]}}}`
}

/** Keyless listModels with each fixture page swapped by URL (`null`: 503). */
async function listWith(pages: Record<string, (() => string) | null>) {
  const original = globalThis.fetch
  globalThis.fetch = ((url: string) => {
    const href = String(url)
    if (href in pages) {
      const page = pages[href]
      return Promise.resolve(
        page ? new Response(page()) : new Response('down', { status: 503 }),
      )
    }
    if (href.startsWith(BYTEPLUS_SQUARE_DETAIL)) {
      const family = decodeURIComponent(
        href.slice(BYTEPLUS_SQUARE_DETAIL.length),
      )
      // A rendered page that names the family and lists no card.
      return Promise.resolve(new Response(squareSilence(family)))
    }
    const doc = DOC_FIXTURES[href]
    if (doc) return Promise.resolve(new Response(doc()))
    throw new Error(`Unmocked native source in listWith: ${href}`)
  }) as typeof fetch
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  try {
    const result = await byteplusProvider.listModels({})
    const warnings = warn.mock.calls.map(([line]) => String(line))
    return { ...result, warnings }
  } finally {
    globalThis.fetch = original
    warn.mockRestore()
  }
}

describe('byteplus pricing pages failing', () => {
  it('publishes billed-only Seedance cards when the tutorial is down', async () => {
    const { models } = await listWith({
      [BYTEPLUS_PRICING_URL]: pricingFixtureHtml,
      [BYTEPLUS_VIDEO_GUIDE_URL]: null,
      [BYTEPLUS_MODEL_LIST_URL]: modelListFixtureHtml,
    })
    const seedance = models.find((m) => m.rawId === 'seedance-1-0-pro-250528')
    expect(seedance?.pricing).toMatchObject({
      inputs: { completion_tokens: { bound: 'usage' } },
    })
    expect(seedance?.pricing).not.toMatchObject({
      inputs: { completion_tokens: { estimate: expect.anything() as object } },
    })
    expect(
      models.find((m) => m.rawId === 'seed-2-0-pro-260328')?.pricing,
    ).toBeTruthy()
  })

  it('throws when the pricing page loses a table, keeping stored cards', async () => {
    const withoutVideo = () =>
      routerHtml(
        pricingDoc(
          PRICING_TABLES.filter((table) => table.rows[0]?.[0] !== 'Model'),
        ),
      )
    await expect(
      listWith({
        [BYTEPLUS_PRICING_URL]: withoutVideo,
        [BYTEPLUS_VIDEO_GUIDE_URL]: guideFixtureHtml,
        [BYTEPLUS_MODEL_LIST_URL]: modelListFixtureHtml,
      }),
    ).rejects.toThrow(/video\): parsed 0/)
  })
})

describe('byteplus maker (#710)', () => {
  const doc = modelListProviders as ByteplusDoc

  it('reads the merged Provider cells of the model list (2026-11-21)', () => {
    const { makers, named } = parseByteplusMakers(doc)
    expect(makers.get('seed-2-0-lite-260428')).toBe('ByteDance')
    expect(makers.get('deepseek-v4-pro-ga-260813')).toBe('DeepSeek')
    expect(makers.get('deepseek-v4-pro-260425')).toBe('DeepSeek')
    expect(makers.get('glm-5-3-flash-260828')).toBe('Z.ai')
    expect(makers.get('glm-5-2-260617')).toBe('Z.ai')
    expect(makers.get('hitem3d-2-0-251223')).toBe('Hitem3D')
    expect(makers.has('gpt-oss-120b-250805')).toBe(false)
    // A Model ID column with no Provider names the id and no maker.
    expect(makers.has('seedance-1-0-pro-250528')).toBe(false)
    expect(named.has('seedance-1-0-pro-250528')).toBe(true)
    // Absent from every table: the page says nothing about it.
    expect(named.has('gpt-oss-120b-250805')).toBe(false)
  })

  it('throws on a list with no Provider table', () => {
    expect(() => parseByteplusMakers({ data: { '0': { ops: [] } } })).toThrow(
      /parsed 0 model rows/,
    )
  })

  it('names the maker, says when a listed id has none, keeps it when down', async () => {
    const pick = (models: Array<{ rawId: string; maker?: unknown }>) =>
      Object.fromEntries(
        models
          .filter((m) =>
            [
              'glm-5-2-260617',
              'gpt-oss-120b-250805',
              'seedance-1-0-pro-250528',
              'seed-1-6-250615',
            ].includes(m.rawId),
          )
          .map((m) => [m.rawId, m]),
      )
    const read = pick(
      (
        await listWith({
          [BYTEPLUS_MODEL_LIST_URL]: () => routerHtml(doc),
        })
      ).models,
    )
    expect(read['glm-5-2-260617']).toMatchObject({
      maker: 'Z.ai',
      factSources: {
        maker: { sourceUrl: BYTEPLUS_MODEL_LIST_URL, path: 'Provider' },
      },
    })
    // The list names this id with a blank Provider. The 2025 release names
    // `bytedance-seedance-1-0-pro` + `250528`, which is this catalog id.
    expect(read['seedance-1-0-pro-250528']).toMatchObject({
      maker: 'ByteDance',
      factSources: { maker: { sourceUrl: RELEASES_2025, path: 'Provider' } },
    })
    expect(read['seed-1-6-250615']).toMatchObject({
      maker: 'ByteDance',
      factSources: { maker: { sourceUrl: RELEASES_2025, path: 'Provider' } },
    })
    // The list never names gpt-oss; the 2025 release table does.
    expect(read['gpt-oss-120b-250805']).toMatchObject({
      maker: 'Open AI',
      factSources: { maker: { sourceUrl: RELEASES_2025, path: 'Provider' } },
    })
    const down = await listWith({ [BYTEPLUS_MODEL_LIST_URL]: null })
    const facts = (id: string) => down.models.find((m) => m.rawId === id)
    // The list is down. A release page that names the id still fills it.
    expect(facts('glm-5-2-260617')?.maker).toBe('Z.ai')
    expect(facts('seedance-1-0-pro-250528')?.maker).toBe('ByteDance')
    expect(facts('seedance-1-0-pro-250528')?.absent?.maker).toBeUndefined()
    // A release page down: an id only it could name keeps its stored maker.
    const partial = await listWith({ [RELEASES_2025]: null })
    expect(
      partial.models.find((m) => m.rawId === 'gpt-oss-120b-250805')?.absent,
    ).toMatchObject({ maker: 'unavailable' })
  })

  it('reads the Provider column of the release tables (live, 2026-12-04)', () => {
    const recent = parseByteplusReleaseMakers(releasePage('2026')())
    expect(recent.get('glm-4-7-251222')).toBe('Z.ai')
    expect(recent.get('seed-1-8-251228')).toBe('ByteDance')
    const older = parseByteplusReleaseMakers(releasePage('2025')())
    expect(older.get('deepseek-v3-2-251201')).toBe('DeepSeek')
    // "Model Name" + "Model Version", lowercased, dots as hyphens.
    expect(older.get('gpt-oss-120b-250805')).toBe('Open AI')
    expect(older.get('deepseek-v3-1-250821')).toBe('DeepSeek')
    expect(older.get('kimi-k2-250711')).toBe('Moonshot AI')
    // A leading `bytedance-` on a versioned id is the catalog id too.
    // The prefixed id stays. An unversioned name is not `seed-1-6`.
    expect(older.get('bytedance-seed-1-6-250615')).toBe('ByteDance')
    expect(older.get('seed-1-6-250615')).toBe('ByteDance')
    expect(older.get('seed-1-6-flash-250615')).toBe('ByteDance')
    expect(older.get('seedance-1-0-pro-250528')).toBe('ByteDance')
    expect(older.has('seed-1-6')).toBe(false)
    expect(() => parseByteplusReleaseMakers('# Model releases\n')).toThrow(
      /parsed 0 model rows/,
    )
    expect(() =>
      parseByteplusReleaseMakers(
        '|Provider |Model ID |\n|---|---|\n|Z.ai |glm-9-1 |\n|DeepSeek |glm-9-1 |\n',
      ),
    ).toThrow(/glm-9-1 has providers Z.ai and DeepSeek/)
    expect(() =>
      parseByteplusReleaseMakers(
        '|Provider |Change |\n|---|---|\n|Z.ai |New |\n',
      ),
    ).toThrow(/no model column/)
  })

  const squareCard = (family: string, maker: string) => () =>
    squareDetailCard(family, maker)

  it('reads vendor.displayName from the live detail bootstrap (#873)', () => {
    // Fetched 2026-12-08. The card is the page's `bootstrap` object, and
    // displayName sits beside a long iconUrl, not in a fixed window.
    expect(parseByteplusSquareMaker(squareDetail['seed-1-6'], 'seed-1-6')).toBe(
      'ByteDance',
    )
    expect(
      parseByteplusSquareMaker(
        squareDetail['skylark-embedding-vision'],
        'skylark-embedding-vision',
      ),
    ).toBe('BytePlus')
    expect(() =>
      parseByteplusSquareMaker(squareDetail['not-found'], 'seed-1-6'),
    ).toThrow(/model not on the page/)
    // The page names this family and lists no card: silence, not a maker.
    expect(
      parseByteplusSquareMaker(squareSilence('seed-asr'), 'seed-asr'),
    ).toBe(null)
    expect(() => parseByteplusSquareMaker('<html></html>', 'seed-1-6')).toThrow(
      /no detail bootstrap/,
    )
    const longIcon = squareDetailCard('seed-1-6', 'ByteDance', 'x'.repeat(700))
    expect(parseByteplusSquareMaker(longIcon, 'seed-1-6')).toBe('ByteDance')
    expect(() =>
      parseByteplusSquareMaker(
        `"bootstrap":{"kind":"detail","modelName":"seed-1-6","data":{"modelTabs":{"items":[{"model":{"name":"seed-1-6","vendor":{"displayName":1}}}]}}}`,
        'seed-1-6',
      ),
    ).toThrow(/not the card this parse reads/)
  })

  it('refetches a square page until it carries a detail bootstrap', async () => {
    const original = globalThis.fetch
    const bodies = ['<html></html>', squareDetail['seed-1-6']]
    const fetchMock = vi.fn(() => {
      const body = bodies.length > 1 ? bodies.shift() : bodies[0]
      return Promise.resolve(new Response(body))
    })
    globalThis.fetch = fetchMock
    try {
      const url = `${BYTEPLUS_SQUARE_DETAIL}seed-1-6`
      await expect(fetchByteplusSquare(url)).resolves.toBe(
        squareDetail['seed-1-6'],
      )
      expect(fetchMock).toHaveBeenCalledTimes(2)
    } finally {
      globalThis.fetch = original
    }
  })

  it('throws when every square fetch is the shell, and does not retry HTTP errors', async () => {
    const original = globalThis.fetch
    const url = `${BYTEPLUS_SQUARE_DETAIL}seed-1-6`
    const shell = vi.fn(() => Promise.resolve(new Response('<html></html>')))
    globalThis.fetch = shell
    try {
      await expect(fetchByteplusSquare(url)).rejects.toThrow(
        `${url}: served no detail bootstrap 3 times`,
      )
      expect(shell).toHaveBeenCalledTimes(3)
    } finally {
      globalThis.fetch = original
    }
    const down = vi.fn(() =>
      Promise.resolve(new Response('unavailable', { status: 503 })),
    )
    globalThis.fetch = down
    try {
      await expect(fetchByteplusSquare(url)).rejects.toThrow(/503/)
      expect(down).toHaveBeenCalledTimes(1)
    } finally {
      globalThis.fetch = original
    }
  })

  it('fills a snapshot the docs never name, and leaves a silent family unnamed', async () => {
    const url = `${BYTEPLUS_SQUARE_DETAIL}seed-1-6`
    const { models } = await listWith({
      [BYTEPLUS_MODEL_LIST_URL]: () => routerHtml(doc),
      [url]: squareCard('seed-1-6', 'ByteDance'),
    })
    const row = (rawId: string) => models.find((m) => m.rawId === rawId)
    // 250615 is on the 2025 release table. The square page is not consulted.
    expect(row('seed-1-6-250615')?.factSources?.maker).toMatchObject({
      sourceUrl: RELEASES_2025,
      path: 'Provider',
    })
    expect(row('seed-1-6-250915')).toMatchObject({
      maker: 'ByteDance',
      factSources: { maker: { sourceUrl: url, path: 'vendor.displayName' } },
    })
    // seed-1-6-flash is a different family. Its page names the id and no vendor.
    expect(row('seed-1-6-flash-250715')?.maker).toBeUndefined()
    expect(row('seed-1-6-flash-250715')?.factSources?.maker).toBeUndefined()
    // Seed Speech is BytePlus's own product. The voice page names no company.
    expect(row('seed-asr')).toMatchObject({
      maker: null,
      factSources: {
        maker: { sourceUrl: BYTEPLUS_ASR_PRICING_URL, path: 'unstated' },
      },
    })
    expect(row('seed-audio-1.0')).toMatchObject({
      maker: null,
      factSources: {
        maker: { sourceUrl: BYTEPLUS_AUDIO_PRICING_URL, path: 'unstated' },
      },
    })
    expect(row('dola-seed-tts-3.0')).toMatchObject({
      maker: null,
      factSources: {
        maker: { sourceUrl: BYTEPLUS_TTS_BILLING_URL, path: 'unstated' },
      },
    })
    // The 2026 release table names ByteDance, so the square page is not read.
    expect(row('dola-seed-audio-1-5-261128')).toMatchObject({
      maker: 'ByteDance',
      factSources: { maker: { sourceUrl: RELEASES_2026, path: 'Provider' } },
    })
  })

  it('keeps the stored maker when that family page is down', async () => {
    const url = `${BYTEPLUS_SQUARE_DETAIL}seed-1-6`
    const { models } = await listWith({
      [BYTEPLUS_MODEL_LIST_URL]: () => routerHtml(doc),
      [url]: null,
    })
    const later = models.find((m) => m.rawId === 'seed-1-6-250915')
    expect(later?.absent?.maker).toBe('unavailable')
    expect(later?.maker).toBeUndefined()
    expect(models.find((m) => m.rawId === 'seed-1-6-250615')?.maker).toBe(
      'ByteDance',
    )
  })
})

describe('byteplus Seed Speech cards (#672)', () => {
  it('prices both rows from the voice billing pages', async () => {
    const { models } = await listWith({})
    const audio = models.find((m) => m.rawId === 'seed-audio-1.0')
    expect(audio?.absent?.pricing).toBeUndefined()
    expect(audio?.pricing).toMatchObject({
      inputs: {
        original_duration: {
          bound: 'usage',
          estimate: { value: 120, source: { url: BYTEPLUS_AUDIO_API_URL } },
        },
      },
      source: { url: BYTEPLUS_AUDIO_PRICING_URL },
    })
    expect(models.find((m) => m.rawId === 'seed-asr')?.pricing).toMatchObject({
      inputs: { audio_seconds: { bound: 'usage' } },
      source: { url: BYTEPLUS_ASR_PRICING_URL },
    })
    expect(
      models.find((m) => m.rawId === 'dola-seed-tts-3.0')?.pricing,
    ).toMatchObject({
      inputs: { characters: { bound: 'usage' } },
      source: { url: BYTEPLUS_TTS_BILLING_URL },
    })
    const audio15 = models.find((m) => m.rawId === 'dola-seed-audio-1-5-261128')
    expect(audio15?.absent?.pricing).toBeUndefined()
    expect(audio15?.pricing).toMatchObject({
      inputs: {
        duration_ms: { bound: 'usage' },
        task: { bound: 'usage' },
      },
      source: { url: BYTEPLUS_AUDIO_GENERATION_PRICING_URL },
    })
  })

  it('keeps the stored card and reports the page when one is down', async () => {
    const { models, docsFailures } = await listWith({
      [BYTEPLUS_AUDIO_API_URL]: null,
    })
    const audio = models.find((m) => m.rawId === 'seed-audio-1.0')
    expect(audio?.pricing).toBeFalsy()
    expect(audio?.absent?.pricing).toBe('unavailable')
    // The billing page still loaded, so the maker source stands.
    expect(audio?.factSources?.maker).toMatchObject({
      sourceUrl: BYTEPLUS_AUDIO_PRICING_URL,
      path: 'unstated',
    })
    const asrDown = await listWith({ [BYTEPLUS_ASR_PRICING_URL]: null })
    expect(
      asrDown.models.find((m) => m.rawId === 'seed-asr')?.absent?.maker,
    ).toBe('unavailable')
    expect(docsFailures?.first.map((f) => f.source)).toContain(
      BYTEPLUS_AUDIO_API_URL,
    )
    expect(models.find((m) => m.rawId === 'seed-asr')?.pricing).toBeTruthy()
  })
})

describe('byteplus ids the pricing page no longer names (#646)', () => {
  // 2026-11-12: the page dropped its "Retiring models" tables. Eight listed
  // ids (seed-1-8-251228, glm-4-7-251222, …) are named nowhere on it.
  it('clears the price of an id the page does not name', async () => {
    const { models } = await listWith({})
    const row = (rawId: string) => models.find((m) => m.rawId === rawId)
    expect(row('seed-1-8-251228')?.pricing).toBeFalsy()
    expect(row('seed-1-8-251228')?.absent?.pricing).toBe('cleared')
    expect(row('glm-4-7-251222')?.absent?.pricing).toBe('cleared')
    // A priced row carries no reason.
    expect(row('seed-2-0-pro-260328')?.absent?.pricing).toBeUndefined()
    // Named on the audio-generation page, so the Ark clearer does not run.
    expect(row('dola-seed-audio-1-5-261128')?.absent?.pricing).toBeUndefined()
    expect(row('dola-seed-audio-1-5-261128')?.pricing).toBeTruthy()
  })

  it('keeps the stored card of an id the page names but no table prices', async () => {
    const unread = () =>
      routerHtml(
        pricingDoc([
          ...PRICING_TABLES,
          {
            tab: 'Standard',
            rows: [
              PRICING_TABLES[0]?.rows[0] ?? [],
              // A bracket this parser refuses, and an undated id.
              ['', 'seed-1-8-251228', 'Peak', '$1', '$1', '$1', '$1'],
              ['', 'glm-4-7', 'About 128', '$1', '$1', '$1', '$1'],
            ],
          },
        ]),
      )
    const { models } = await listWith({ [BYTEPLUS_PRICING_URL]: unread })
    for (const rawId of ['seed-1-8-251228', 'glm-4-7-251222']) {
      const row = models.find((m) => m.rawId === rawId)
      expect(row?.pricing).toBeFalsy()
      expect(row?.absent?.pricing).toBeUndefined()
    }
  })
})

describe('byteplus Seedance rows the page names but no card prices', () => {
  // Monitor 2026-12-16 (pricing_lost parser_miss, 18 polls):
  // seedance-1-0-pro-250528 and seedance-1-0-pro-fast-251015 were named
  // on the pricing page and got no card, and no log line said which step
  // dropped them. These tables are made up, not the live page (the job
  // that wrote this could not reach docs.byteplus.com). Each one hits one
  // of the paths that used to drop a row with no log.
  const VIDEO_HEADER = [
    ['Model', 'Online inference', '', '', 'Offline inference'],
    ['', '480p and 720p', '1080p', '4K', ''],
  ]
  const page = (tables: Array<PricingTable>) => () =>
    routerHtml(pricingDoc([...PRICING_TABLES, ...tables]))
  const skipped = (warnings: Array<string>) =>
    warnings.flatMap((line) => {
      const parsed = JSON.parse(line) as { skipped?: string; table?: string }
      return parsed.skipped ? [`${parsed.table ?? ''}:${parsed.skipped}`] : []
    })

  it('prices online per resolution beside one offline price', async () => {
    const { models } = await listWith({
      [BYTEPLUS_PRICING_URL]: page([
        {
          tab: 'Input without video',
          rows: [
            ...VIDEO_HEADER,
            // Online per resolution, offline one price for every resolution.
            [
              'seedance-1-0-pro-fast-251015',
              '$1.0',
              '$1.2',
              'Not supported',
              '$0.5',
            ],
          ],
        },
      ]),
    })
    const row = models.find((m) => m.rawId === 'seedance-1-0-pro-fast-251015')
    expect(row?.pricing).toMatchObject({
      tables: {
        rate: {
          default: { '480p': { all: 1 }, '720p': { all: 1 } },
          flex: { '480p': { all: 0.5 }, '720p': { all: 0.5 } },
        },
      },
    })
  })

  it('logs a card the rates cannot compile (tiers price other variants)', async () => {
    const { models, warnings } = await listWith({
      [BYTEPLUS_PRICING_URL]: page([
        {
          rows: [
            ['Model', 'Online inference', '', 'Offline inference'],
            ['', 'Video with audio', 'Video without audio', ''],
            // Online splits on audio, offline does not: tiers disagree.
            ['seedance-1-0-pro-fast-251015', '$2.0', '$1.0', '$0.5'],
          ],
          merges: [[[0], [1, 2]]],
        },
      ]),
    })
    const row = models.find((m) => m.rawId === 'seedance-1-0-pro-fast-251015')
    expect(row?.pricing).toBeFalsy()
    // Named on the page, so the stored card is kept (pricing_lost)...
    expect(row?.absent?.pricing).toBeUndefined()
    // ...and the step that dropped it is in the logs.
    expect(skipped(warnings)).toContain(
      'video card:seedance-1-0-pro-fast-251015',
    )
  })

  it('logs a video table keyed by another id column, and a row priced nowhere', async () => {
    const { warnings } = await listWith({
      [BYTEPLUS_PRICING_URL]: page([
        {
          tab: 'Input without video',
          rows: [
            ['Model ID', 'Online inference', 'Offline inference'],
            ['seedance-1-0-pro-fast-251015', '$1.0', '$0.5'],
          ],
        },
        {
          tab: 'Input without video',
          rows: [
            ...VIDEO_HEADER,
            [
              'seedance-1-0-pro-fast-251015',
              'Not supported',
              'Not supported',
              'Not supported',
              'Not supported',
            ],
          ],
        },
      ]),
    })
    expect(skipped(warnings)).toEqual(
      expect.arrayContaining([
        'video header:Model ID',
        'video:seedance-1-0-pro-fast-251015',
      ]),
    )
  })
})

/** The doc center's client-render shell on the first fetch, then `page`. */
function shellThen(page: () => string): () => string {
  const shell = readFileSync(
    new URL('./fixtures/byteplus-doc-shell.html.txt', import.meta.url),
    'utf8',
  )
  let served = false
  return () => {
    if (served) return page()
    served = true
    return shell
  }
}

describe('byteplus doc center shell', () => {
  it('refetches each pricing doc that first comes back as the shell', async () => {
    const { models } = await listWith({
      [BYTEPLUS_PRICING_URL]: shellThen(pricingFixtureHtml),
      [BYTEPLUS_VIDEO_GUIDE_URL]: shellThen(guideFixtureHtml),
      [BYTEPLUS_MODEL_LIST_URL]: shellThen(modelListFixtureHtml),
    })
    const priced = (rawId: string) =>
      models.find((m) => m.rawId === rawId)?.pricing
    expect(priced('seed-2-0-pro-260328')).toBeTruthy()
    expect(priced('seedance-1-0-pro-250528')).toMatchObject({
      inputs: {
        completion_tokens: {
          estimate: { source: { url: BYTEPLUS_VIDEO_GUIDE_URL } },
        },
      },
    })
    expect(priced('seedream-5-0-260128')).toMatchObject({
      inputs: { generated_images: { bound: 'usage' } },
    })
  })
})

describe('byteplus curated models (no ARK_API_KEY)', () => {
  it('lists the ported @tanstack/ai-byteplus catalog with metadata', async () => {
    const original = globalThis.fetch
    globalThis.fetch = ((url: string, init?: RequestInit) => {
      const doc = DOC_FIXTURES[String(url)]
      if (doc) return Promise.resolve(new Response(doc()))
      return original(url, init)
    }) as typeof fetch
    const { models, skipped, docsFailures } = await byteplusProvider
      .listModels({})
      .finally(() => {
        globalThis.fetch = original
      })
    // Keyless is a supported mode, not a skip: the embedded catalog stands
    // in, and the poll records the fallback so it is not a healthy poll.
    expect(skipped).toBeUndefined()
    // First, so a docs-page failure in the same poll does not hide it.
    // `failed` may be higher when a docs source also fails.
    expect(docsFailures?.failed).toBeGreaterThanOrEqual(1)
    expect(docsFailures?.first[0]).toEqual({
      source: 'https://ark.ap-southeast.bytepluses.com/api/v3/models',
      error: 'ARK_API_KEY is unset; serving the embedded catalog',
      elapsedMs: 0,
    })
    // 18 chat + 7 video + 5 image + 4 audio.
    expect(models).toHaveLength(34)
    expect(new Set(models.map((m) => m.rawId)).size).toBe(34)

    const byActivity = new Map<string, number>()
    for (const m of models) {
      expect(m.activity, m.rawId).toBeTruthy()
      byActivity.set(
        m.activity ?? '',
        (byActivity.get(m.activity ?? '') ?? 0) + 1,
      )
    }
    expect(byActivity.get('chat')).toBe(18)
    expect(byActivity.get('video')).toBe(7)
    expect(byActivity.get('image')).toBe(5)
    expect(byActivity.get('audio')).toBe(4)

    const seedance = models.find((m) => m.rawId === 'seedance-1-5-pro-251215')
    expect(seedance?.releasedAt).toBe(Date.parse('2025-12-15') / 1000)
    // Video and image rows from the pricing page become cards.
    const priced = (rawId: string) =>
      models.find((m) => m.rawId === rawId)?.pricing
    expect(priced('seedance-1-0-pro-250528')).toMatchObject({
      inputs: {
        completion_tokens: {
          bound: 'usage',
          estimate: { source: { url: BYTEPLUS_VIDEO_GUIDE_URL } },
        },
      },
    })
    expect(priced('seedream-4-5-251128')).toMatchObject({
      inputs: { generated_images: { bound: 'usage' } },
    })
    // Model list: seedream-5-0-260128 also supports the priced lite row.
    expect(priced('seedream-5-0-260128')).toMatchObject({
      inputs: { generated_images: { bound: 'usage' } },
    })
    // Seed Speech is priced from the voice billing pages (#672).
    expect(priced('seed-asr')).toBeTruthy()
    expect(priced('seed-audio-1.0')).toBeTruthy()
    expect(priced('dola-seed-tts-3.0')).toBeTruthy()
    expect(priced('dola-seed-audio-1-5-261128')).toBeTruthy()
    // Undated Seed Speech ids keep their poll-time firstSeenAt.
    const asr = models.find((m) => m.rawId === 'seed-asr')
    expect(asr?.releasedAt).toBeNull()
    expect(
      models.find((m) => m.rawId === 'dola-seed-tts-3.0')?.releasedAt,
    ).toBeNull()
    expect(
      models.find((m) => m.rawId === 'dola-seed-audio-1-5-261128')?.releasedAt,
    ).toBe(Date.parse('2026-11-28') / 1000)

    const glm = models.find((m) => m.rawId === 'glm-5-2-260617')
    expect(glm?.contextWindow).toBe(1_024_000)
    expect(glm?.maxOutput).toBe(128_000)
  })
})

describe('ark task_type → activity', () => {
  it('prefers generation task types over the modality-input ones', () => {
    // Chat models that accept audio input carry SpeechToText alongside
    // TextGeneration; they are chat endpoints, not transcription ones.
    expect(
      arkTaskActivity([
        'TextGeneration',
        'VisualQuestionAnswering',
        'SpeechToText',
      ]),
    ).toBe('chat')
    expect(arkTaskActivity(['ImageToVideo', 'TextToVideo'])).toBe('video')
    expect(arkTaskActivity(['text_to_video', 'image_to_video'])).toBe('video')
    expect(arkTaskActivity(['MultimodalToVideo', 'VideoEditing'])).toBe('video')
    expect(arkTaskActivity(['multimodal_to_video', 'video_editing'])).toBe(
      'video',
    )
    expect(arkTaskActivity(['ImageToImage', 'TextToImage'])).toBe('image')
    expect(arkTaskActivity(['text_to_image', 'image_to_image'])).toBe('image')
    expect(
      arkTaskActivity([
        'ImageEmbedding',
        'MultimodalEmbedding',
        'TextEmbedding',
      ]),
    ).toBe('embeddings')
    expect(arkTaskActivity(['image_embedding', 'text_embedding'])).toBe(
      'embeddings',
    )
    expect(arkTaskActivity(['SpeechToText'])).toBe('audio')
    expect(
      arkTaskActivity([
        'text_generation',
        'visual_question_answering',
        'speech_to_text',
      ]),
    ).toBe('chat')
    // 3D-generation models report no task_type at all.
    expect(arkTaskActivity([])).toBeNull()
    expect(arkTaskActivity(undefined)).toBeNull()
    expect(arkTaskActivity(['SomethingNew'])).toBeNull()
  })
})

describe('byteplus live models (ARK_API_KEY set)', () => {
  // Verbatim rows from Ark's GET /models, captured 2026-08-12.
  const ARK_PAGE = {
    data: [
      {
        id: 'seed-2-0-lite-260428',
        name: 'seed-2-0-lite',
        created: 1_778_162_292,
        domain: 'VLM',
        task_type: [
          'TextGeneration',
          'VisualQuestionAnswering',
          'SpeechToText',
        ],
        modalities: {
          input_modalities: ['text', 'image', 'video', 'audio'],
          output_modalities: ['text'],
        },
        token_limits: {
          context_window: 262_144,
          max_output_token_length: 131_072,
          max_reasoning_token_length: 131_072,
        },
        features: {
          structured_outputs: { json_object: true, json_schema: true },
          tools: { function_calling: true },
        },
      },
      {
        id: 'kimi-k2-250905',
        name: 'kimi-k2',
        created: 1_757_927_317,
        status: 'Shutdown',
        domain: 'LLM',
        task_type: ['TextGeneration'],
        modalities: { input_modalities: ['text'], output_modalities: ['text'] },
        token_limits: {
          context_window: 262_144,
          max_output_token_length: 32_768,
        },
        features: {},
      },
      {
        id: 'hitem3d-2-0-251223',
        name: 'hitem3d-2-0',
        created: 1_774_855_941,
        domain: '3DGeneration',
        modalities: {},
        token_limits: {},
        features: {},
      },
    ],
  }

  function withStubbedFetch<T>(body: unknown, run: () => Promise<T>) {
    const original = globalThis.fetch
    const calls: Array<{ url: string; auth: string | null }> = []
    globalThis.fetch = ((url: string, init?: RequestInit) => {
      const href = String(url)
      calls.push({
        url: href,
        auth: new Headers(init?.headers).get('authorization'),
      })
      const doc = DOC_FIXTURES[href]
      if (doc) return Promise.resolve(new Response(doc()))
      if (!href.includes('/api/v3/models')) return original(url, init)
      return Promise.resolve(new Response(JSON.stringify(body)))
    }) as typeof fetch
    return run()
      .then((result) => ({ result, calls }))
      .finally(() => {
        globalThis.fetch = original
      })
  }

  it('maps live rows and sends the bearer key', async () => {
    const { result, calls } = await withStubbedFetch(ARK_PAGE, () =>
      byteplusProvider.listModels({ ARK_API_KEY: 'ark-test' }),
    )
    const ark = calls.find((call) => call.url.includes('/api/v3/models'))
    expect(ark?.url).toBe(
      'https://ark.ap-southeast.bytepluses.com/api/v3/models',
    )
    expect(ark?.auth).toBe('Bearer ark-test')

    const seed = result.models.find((m) => m.rawId === 'seed-2-0-lite-260428')
    expect(seed?.activity).toBe('chat')
    expect(seed?.displayName).toBe('seed-2-0-lite')
    expect(seed?.contextWindow).toBe(262_144)
    expect(seed?.maxOutput).toBe(131_072)
    // Upstream `created` beats the id-suffix fallback.
    expect(seed?.releasedAt).toBe(1_778_162_292)
    expect(seed?.modalities).toEqual({
      input: ['text', 'image', 'video', 'audio'],
      output: ['text'],
    })
    expect(seed?.deprecated).toBe(false)

    // Shutdown and Retiring both read as deprecated.
    expect(
      result.models.find((m) => m.rawId === 'kimi-k2-250905')?.deprecated,
    ).toBe(true)
    // 3D generation is outside our taxonomy.
    expect(
      result.models.find((m) => m.rawId === 'hitem3d-2-0-251223')?.activity,
    ).toBeNull()
  })

  it('projects chat features onto the shared string[] vocabulary', async () => {
    const { result } = await withStubbedFetch(ARK_PAGE, () =>
      byteplusProvider.listModels({ ARK_API_KEY: 'ark-test' }),
    )
    // Ark advertises json_schema here, but a real request 400s: the probe
    // verdict wins, so response_format stays and structured_outputs goes.
    expect(
      result.models.find((m) => m.rawId === 'seed-2-0-lite-260428')
        ?.capabilities,
    ).toEqual(['tools', 'tool_choice', 'reasoning', 'response_format'])
    // Every chat row, curated gap-fillers included, is a string[].
    for (const m of result.models.filter((row) => row.activity === 'chat')) {
      expect(Array.isArray(m.capabilities)).toBe(true)
    }
  })

  it('keeps json_object-only models off structured_outputs', () => {
    expect(
      arkChatCapabilities({
        id: 'glm-5-3-flash-260828',
        token_limits: { max_reasoning_token_length: 131_072 },
        features: {
          structured_outputs: { json_object: true, json_schema: false },
          tools: { function_calling: true },
          cache: { prefix_cache: true, session_cache: true },
        },
      }),
    ).toEqual(['tools', 'tool_choice', 'reasoning', 'response_format'])
  })

  it.each([
    ['an empty data array', { data: [] }],
    ['no data field', {}],
    ['a null body', null],
    ['data that is not an array', { data: { id: 'seed-2-0-lite-260428' } }],
  ])(
    'throws when Ark returns %s, so the poll keeps the stored rows',
    async (_label, body) => {
      await expect(
        withStubbedFetch(body, () =>
          byteplusProvider.listModels({ ARK_API_KEY: 'ark-test' }),
        ),
      ).rejects.toThrow(/returned no models; refusing the embedded catalog/)
    },
  )

  it('fills the gaps the listing omits from the curated catalog', async () => {
    const { result } = await withStubbedFetch(ARK_PAGE, () =>
      byteplusProvider.listModels({ ARK_API_KEY: 'ark-test' }),
    )
    const ids = result.models.map((m) => m.rawId)
    expect(new Set(ids).size).toBe(ids.length)
    // Seed Speech lives on another host and is in no Ark listing.
    expect(ids).toContain('seed-audio-1.0')
    expect(ids).toContain('seed-asr')
    expect(ids).toContain('dola-seed-tts-3.0')
    expect(ids).toContain('dola-seed-audio-1-5-261128')
    // Served by Ark but absent from its own listing.
    expect(ids).toContain('seedream-5-0-lite-260128')
    // A live row must not be duplicated by its curated twin.
    expect(ids.filter((id) => id === 'seed-2-0-lite-260428')).toHaveLength(1)
  })

  it('links image and video rows the listing no longer classifies', async () => {
    const { result } = await withStubbedFetch(
      {
        data: [
          {
            id: 'dreamina-seedance-2-0-260128',
            domain: 'VideoGeneration',
            task_type: ['text_to_video', 'image_to_video'],
            modalities: {
              input_modalities: ['text', 'image', 'video', 'audio'],
              output_modalities: ['video'],
            },
          },
          {
            id: 'dola-seedream-5-5-261028',
            domain: 'ImageGeneration',
            modalities: {},
          },
          { id: 'seedance-1-0-pro-250528', modalities: {} },
          { id: 'seedream-4-0-20260415' },
          {
            id: 'seed-2-0-lite-260428',
            task_type: [
              'text_generation',
              'visual_question_answering',
              'speech_to_text',
            ],
            modalities: {
              input_modalities: ['text', 'image', 'video', 'audio'],
              output_modalities: ['text'],
            },
            features: { tools: { function_calling: true } },
          },
        ],
      },
      () => byteplusProvider.listModels({ ARK_API_KEY: 'ark-test' }),
    )
    const row = (rawId: string) => result.models.find((m) => m.rawId === rawId)
    expect(row('dreamina-seedance-2-0-260128')).toMatchObject({
      activity: 'video',
      modalities: {
        input: ['text', 'image', 'video', 'audio'],
        output: ['video'],
      },
    })
    // Domain states image generation; the listing states no modalities.
    expect(row('dola-seedream-5-5-261028')).toMatchObject({
      activity: 'image',
      modalities: { output: ['image'] },
    })
    expect(row('dola-seedream-5-5-261028')?.modalities).toEqual({
      output: ['image'],
    })
    // The curated catalog still names this id's input and output.
    expect(row('seedance-1-0-pro-250528')).toMatchObject({
      activity: 'video',
      modalities: { input: ['text', 'image'], output: ['video'] },
    })
    // No task type, domain, or modalities. The id is a Seedream model.
    expect(row('seedream-4-0-20260415')).toMatchObject({
      activity: 'image',
      modalities: { output: ['image'] },
    })
    expect(row('seedream-4-0-20260415')?.modalities).toEqual({
      output: ['image'],
    })
    const seed = row('seed-2-0-lite-260428')
    expect(seed?.activity).toBe('chat')
    expect(seed?.capabilities).toEqual(['tools', 'tool_choice'])
  })

  it('reports a listed video id with no duration row and still returns it', async () => {
    await runIngestScope(async () => {
      const { result } = await withStubbedFetch(
        {
          data: [
            { id: 'dreamina-seedance-2-0-260128', domain: 'VideoGeneration' },
            {
              id: 'dreamina-not-in-the-duration-table',
              domain: 'VideoGeneration',
            },
          ],
        },
        () => byteplusProvider.listModels({ ARK_API_KEY: 'ark-test' }),
      )
      expect(
        result.models.find(
          (model) => model.rawId === 'dreamina-not-in-the-duration-table',
        )?.activity,
      ).toBe('video')
      expect(
        takeIngestEvents().filter((event) => event.event === 'ingest_failed'),
      ).toEqual([
        {
          event: 'ingest_failed',
          properties: {
            job: 'models-poll',
            providerId: 'byteplus',
            error: `no Seedance duration for dreamina-not-in-the-duration-table (${SEEDANCE_DURATION_DOCS})`,
          },
        },
      ])
    })
  })
})

describe('byteplus schema provenance', () => {
  it('grades each endpoint by how its schema was arrived at', async () => {
    const { result: fetched } = await withGoSdk('ok', () =>
      byteplusProvider.fetchSpec({}),
    )
    const { endpoints } = classifyAndBundle(byteplusProvider, fetched)
    const by = new Map(
      endpoints.map((e) => [e.dbId, [e.derivation, e.verifiedAt] as const]),
    )
    // Ark is re-derived from the Go SDK every sync, so it self-heals and
    // carries no point-in-time claim.
    expect(by.get('byteplus/chat/completions')).toEqual(['generated', null])
    expect(by.get('byteplus/images/generations')).toEqual(['generated', null])
    expect(by.get('byteplus/contents/generations/tasks')).toEqual([
      'generated',
      null,
    ])
    expect(by.get('byteplus/contents/generations/tasks/{id}')).toEqual([
      'generated',
      null,
    ])
    expect(by.get('byteplus/contents/generations/tasks/{id}:delete')).toEqual([
      'generated',
      null,
    ])
    // Seed Speech is hand-written: TTS was exercised live, ASR never was.
    expect(by.get('byteplus/tts/create')).toEqual([
      'probe-verified',
      '2026-08-12',
    ])
    expect(by.get('byteplus/auc/bigmodel/recognize/flash')).toEqual([
      'docs-derived',
      null,
    ])
    // Spliced from the public docs, including when the Go SDK succeeds.
    expect(by.get('byteplus/contents/generations')).toEqual([
      'docs-derived',
      null,
    ])
    expect(by.get('byteplus/text-to-speech/{voice_id}/streaming')).toEqual([
      'docs-derived',
      null,
    ])
  })

  it('downgrades Ark to a dated claim when it falls back to the embedded doc', async () => {
    const { result: fetched } = await withGoSdk('unreachable', () =>
      byteplusProvider.fetchSpec({}),
    )
    const { endpoints } = classifyAndBundle(byteplusProvider, fetched)
    const chat = endpoints.find((e) => e.dbId === 'byteplus/chat/completions')
    // No longer self-healing, and it says so.
    expect(chat?.derivation).toBe('probe-verified')
    expect(chat?.verifiedAt).toBe('2026-07-31')
    const cancel = endpoints.find(
      (e) => e.dbId === 'byteplus/contents/generations/tasks/{id}:delete',
    )
    expect(cancel?.derivation).toBe('docs-derived')
    expect(cancel?.verifiedAt).toBeNull()
    const audio = endpoints.find(
      (e) => e.dbId === 'byteplus/contents/generations',
    )
    expect(audio?.derivation).toBe('docs-derived')
    expect(
      endpoints.find(
        (e) => e.dbId === 'byteplus/text-to-speech/{voice_id}/streaming',
      )?.derivation,
    ).toBe('docs-derived')
  })
})
