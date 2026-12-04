import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { takeIngestEvents } from '#/server/ingest/ingest-signals.ts'

import { cachedGoogleDocs } from './google-docs.ts'
import { cachedDocs, docsCacheKey } from './model-facts.ts'

// Two loaders that cache different shapes under one docs key break each
// other on every warm poll: BytePlus makers and Tool use both cached the
// model list as `docs:v46:<url>` (2026-11-21). A second parse of a page
// takes its own `#suffix`. ponytail: matches key expressions as written, so
// two constants with the same URL, or a helper's `url` parameter, pass.
// Every call also passes the parser's schema as `shape` (#752), so a shared
// key those cases hide is a reported reload at the read, not a crash. This
// guard still catches the visible ones before they reload on every poll.
const SAME_SHAPE = new Set([
  // nvidia.ts and nvidia-sitemap.ts both cache parseNvidiaInferSitemap.
  'NVIDIA_SITEMAP_URL',
])

describe('docs cache keys', () => {
  it('gives each cached parse of a page its own key', () => {
    const dir = new URL('.', import.meta.url)
    const sites = new Map<string, string[]>()
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    for (const file of files) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue
      const src = readFileSync(new URL(file, dir), 'utf8')
      const calls = src.matchAll(
        /\b(?:cached|cachedDocs|cachedGoogleDocs)\s*(?:<[^>()]*>)?\(\s*[^,()]+?\s*,\s*([^,]+?)\s*,/g,
      )
      for (const [, key = ''] of calls) {
        // A helper's parameter (or its declaration, `url: string`) is the
        // caller's key, not a key of its own.
        if (/^[a-z]\w*(:|$)/.test(key) || SAME_SHAPE.has(key)) continue
        sites.set(key, [...(sites.get(key) ?? []), file])
      }
    }
    const shared = [...sites].filter(([, where]) => where.length > 1)
    expect(shared).toEqual([])
  })

  function memoryKv(): KVNamespace {
    const store = new Map<string, string>()
    return {
      get: (key: string) => Promise.resolve(store.get(key) ?? null),
      put: (key: string, value: string) => {
        store.set(key, value)
        return Promise.resolve()
      },
    } as KVNamespace
  }

  // What a helper with a `url` parameter looks like to the guard above.
  const helper = <T>(
    cached: typeof cachedDocs,
    kv: KVNamespace,
    url: string,
    value: T,
    shape: z.ZodType<T>,
  ): Promise<T> => cached(kv, url, async () => value, shape)
  const makers = z.object({ makers: z.record(z.string(), z.string()) })
  const tools = z.object({ mcp: z.record(z.string(), z.boolean()) })

  it.each([
    ['cachedDocs', 'https://example.com/models', cachedDocs],
    [
      'cachedGoogleDocs',
      'https://docs.cloud.google.com/models',
      cachedGoogleDocs,
    ],
  ])(
    '%s reports two shapes at one URL at the read',
    async (_name, url, cached) => {
      const kv = memoryKv()
      takeIngestEvents()
      await helper(cached, kv, url, { makers: { a: 'Acme' } }, makers)
      // The second parse gets its own shape, not the first one's entry.
      expect(
        await helper(cached, kv, url, { mcp: { a: true } }, tools),
      ).toEqual({ mcp: { a: true } })
      const events = takeIngestEvents()
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({
        event: 'ingest_failed',
        properties: { providerId: 'docs-cache', source: docsCacheKey(url) },
      })
      // The entry now holds the second shape and reads back with no report.
      await helper(cached, kv, url, { mcp: { a: true } }, tools)
      expect(takeIngestEvents()).toEqual([])
    },
  )

  it('keeps a field the schema does not list, fresh and cached', async () => {
    const kv = memoryKv()
    const url = 'https://example.com/extra'
    const value = { mcp: { a: true }, hash: 'h' }
    expect(await helper(cachedDocs, kv, url, value, tools)).toEqual(value)
    expect(await helper(cachedDocs, kv, url, value, tools)).toEqual(value)
  })

  it('does not store a load that is not the declared shape', async () => {
    const kv = memoryKv()
    const bad = { mcp: new Map([['a', true]]) } as unknown as z.infer<
      typeof tools
    >
    // A Map is `{}` after the JSON round-trip: a valid empty record.
    expect(
      await helper(cachedDocs, kv, 'https://example.com/a', bad, tools),
    ).toEqual({ mcp: {} })
    await expect(
      helper(
        cachedDocs,
        kv,
        'https://example.com/b',
        { mcp: 'yes' } as unknown as z.infer<typeof tools>,
        tools,
      ),
    ).rejects.toThrow()
    expect(await kv.get(docsCacheKey('https://example.com/b'))).toBeNull()
  })
})
