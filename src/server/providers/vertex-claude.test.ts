import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { price } from '@modelschemas/rate-card'
import {
  claudeCardModels,
  claudeCardPaths,
  claudeGlobalPrices,
  VERTEX_CLAUDE_PRICING_URL,
  VERTEX_CLAUDE_URL,
  vertexClaudeModels,
  vertexClaudeRoute,
} from './vertex-claude.ts'
import { normModelName } from './vertex-text.ts'

const fixture = (name: string) =>
  readFileSync(
    new URL(`./fixtures/vertex-claude/${name}.html.txt`, import.meta.url),
    'utf8',
  )
const card = fixture('sonnet-4-6')
const prices = fixture('global-pricing')
const source = {
  url: 'https://cloud.google.com/pricing',
  hash: 'fixture-hash',
  extractedAt: '2026-10-09',
}

describe('Google native Claude sources', () => {
  it('reads exact hosted model identity and published facts without a body-schema guess', () => {
    const [row] = claudeCardModels(
      card,
      'https://docs.cloud.google.com/card',
      'hash',
    )
    expect(row).toMatchObject({
      rawId: 'claude-sonnet-4-6',
      contextWindow: 1_000_000,
      maxOutput: 128_000,
      modalities: { input: ['text', 'image', 'pdf'], output: ['text'] },
      capabilities: ['tools', 'reasoning'],
      reasoning: null,
      requestMap: null,
      schemaEndpointId: null,
    })
    expect(row?.factSources?.maxOutput?.sourceHash).toBe('hash')
  })
  it('reads the model name from a card title that leads with the vendor', () => {
    const [row] = claudeCardModels(
      card.replace(
        'Claude Sonnet 4.6 on Google Cloud<devsite-actions',
        'Anthropic&#39;s Claude Sonnet 4.6 on Google Cloud<devsite-actions',
      ),
      'https://docs.cloud.google.com/card',
      'hash',
    )
    expect(row?.displayName).toBe('Claude Sonnet 4.6')
    // vertexClaudeModels joins cards to prices on this key.
    const key = normModelName(
      (row?.displayName ?? '').replace(/^Claude\s+/i, ''),
    )
    expect(claudeGlobalPrices(prices, source).get(key)).toBeDefined()
  })
  it('does not turn unreadable identity or token limits into a successful empty listing', () => {
    expect(() =>
      claudeCardModels(
        card.replaceAll('claude-sonnet-4-6', 'unknown'),
        source.url,
        'hash',
      ),
    ).toThrow('unreadable model id')
    expect(() =>
      claudeCardModels(
        card.replace(
          'Maximum output tokens: 128,000',
          'Maximum output tokens: unknown',
        ),
        source.url,
        'hash',
      ),
    ).toThrow('unreadable Maximum output tokens')
    expect(() => claudeCardPaths('<article>No models</article>')).toThrow(
      'no linked model cards',
    )
  })
  it('reads the live catalogue card links under /gemini/platform/ (#865)', () => {
    // Captured 2026-12-08. The page 301s from the old catalog URL and
    // links cards at `/gemini/platform/models/…`. The old-root-only
    // filter kept none of these and threw "no linked model cards".
    expect(claudeCardPaths(fixture('catalog'))).toEqual([
      '/gemini/platform/models/partner-models/claude/fable-5-2',
      '/gemini/platform/models/partner-models/claude/fable-5-1',
      '/gemini/platform/models/partner-models/claude/fable-5',
      '/gemini/platform/models/partner-models/claude/opus-5-5',
      '/gemini/platform/models/partner-models/claude/opus-5',
      '/gemini/platform/models/partner-models/claude/opus-4-8',
      '/gemini/platform/models/partner-models/claude/opus-4-7',
      '/gemini/platform/models/partner-models/claude/opus-4-6',
      '/gemini/platform/models/partner-models/claude/opus-4-5',
      '/gemini/platform/models/partner-models/claude/sonnet-5-5',
      '/gemini/platform/models/partner-models/claude/sonnet-5',
      '/gemini/platform/models/partner-models/claude/sonnet-4-6',
      '/gemini/platform/models/partner-models/claude/sonnet-4-5',
      '/gemini/platform/models/partner-models/claude/haiku-5-5',
      '/gemini/platform/models/partner-models/claude/haiku-4-5',
    ])
    expect(
      claudeCardPaths(
        '<article><a href="/gemini-enterprise-agent-platform/models/partner-models/claude/opus-5-5">Opus</a></article>',
      ),
    ).toEqual([
      '/gemini-enterprise-agent-platform/models/partner-models/claude/opus-5-5',
    ])
  })
  it('uses the explicitly Global rates with separately published prompt-length tiers', () => {
    const book = claudeGlobalPrices(prices, source)
    const sonnet = book.get('sonnet 4 6')
    expect(sonnet).toBeDefined()
    expect(
      price(sonnet!, {}, { input_tokens: 1_000_000, output_tokens: 1_000_000 }),
    ).toBe(18)
    const haiku = book.get('haiku 5 5')
    expect(haiku).toBeDefined()
    expect(
      price(haiku!, {}, { input_tokens: 50_000, output_tokens: 1_000_000 }),
    ).toBeCloseTo(0.505)
    expect(
      price(haiku!, {}, { input_tokens: 200_000, output_tokens: 1_000_000 }),
    ).toBeCloseTo(2.6)
  })
  it('rejects malformed published prices and missing Global panels', () => {
    expect(() =>
      claudeGlobalPrices(prices.replace('$0.10', '$unknown'), source),
    ).toThrow('unreadable price')
    expect(() =>
      claudeGlobalPrices(prices.replace(/>Global</g, '>Regional<'), source),
    ).toThrow('no Global Claude price rows')
  })
  it('does not read a regional table after an empty Global panel', () => {
    const table = prices.match(/<table\b[\s\S]*?<\/table>/i)?.[0] ?? ''
    const emptyGlobal = prices.replace(table, '')
    expect(() =>
      claudeGlobalPrices(
        `${emptyGlobal}<div role="tabpanel" aria-labelledby="regional">${table}</div>`,
        source,
      ),
    ).toThrow('no Global Claude price rows')
  })
  it('leaves an incomplete published long tier unpriced instead of copying short rates', () => {
    // The native Global table leaves Opus 5.5's long input cell blank while
    // publishing other long-context prices. It supplies no complete card.
    expect(claudeGlobalPrices(prices, source).has('opus 5 5')).toBe(false)
  })
})

describe('vertexClaudeModels cache', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the pages it read when a later page answers 429 (#516)', async () => {
    const stored = new Map<string, string>()
    const kv = {
      get: async (key: string) => stored.get(key) ?? null,
      put: async (key: string, value: string) => {
        stored.set(key, value)
      },
    } as unknown as KVNamespace
    const cardUrl = `${VERTEX_CLAUDE_URL}/sonnet-4-6`
    let pricingStatus = 429
    const fetched: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(url)
      if (url === VERTEX_CLAUDE_URL)
        return new Response(
          `<article><a href="${new URL(cardUrl).pathname}">Sonnet</a></article>`,
        )
      if (url === cardUrl) return new Response(card)
      if (url === VERTEX_CLAUDE_PRICING_URL)
        return new Response(pricingStatus === 200 ? prices : 'slow down', {
          status: pricingStatus,
        })
      throw new Error(`unexpected fetch ${url}`)
    })

    await expect(vertexClaudeModels(kv)).rejects.toThrow('429')
    pricingStatus = 200
    const rows = await vertexClaudeModels(kv)

    expect(fetched).toEqual([
      VERTEX_CLAUDE_URL,
      cardUrl,
      VERTEX_CLAUDE_PRICING_URL,
      VERTEX_CLAUDE_PRICING_URL,
    ])
    expect(rows[0]?.rawId).toBe('claude-sonnet-4-6')
    expect(rows[0]?.pricing).not.toBeNull()
  })
})

describe('vertexClaudeRoute (issue #716)', () => {
  const page = fixture('use-claude')
  it('reads the :rawPredict URL with Vertex placeholders', () => {
    expect(vertexClaudeRoute(page)).toBe(
      'v1/projects/{projectsId}/locations/{locationsId}/publishers/anthropic/models/{modelsId}:rawPredict',
    )
  })
  it('throws when the page states no :rawPredict URL', () => {
    expect(() =>
      vertexClaudeRoute(page.replaceAll(':rawPredict', ':predict')),
    ).toThrow(/no :rawPredict URL/)
  })
})
