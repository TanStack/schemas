import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  GROQ_DEPRECATIONS_URL,
  MISTRAL_DEPRECATIONS_URL,
  MISTRAL_VOXTRAL_MIGRATION_URL,
  mergeMistralDeprecations,
  parseGroqDeprecations,
  parseMistralDeprecations,
  parseMistralVoxtralMigration,
} from './deprecations.ts'

// Fetched 2026-10-22: https://console.groq.com/docs/deprecations.md and
// https://docs.mistral.ai/models.md.
const GROQ = readFileSync(
  new URL('./fixtures/groq-deprecations.md.txt', import.meta.url),
  'utf8',
)
const MISTRAL = readFileSync(
  new URL('./fixtures/mistral-models.md.txt', import.meta.url),
  'utf8',
)
const VOXTRAL_MIGRATION = readFileSync(
  new URL('./fixtures/mistral-voxtral-migration.md.txt', import.meta.url),
  'utf8',
)

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000

describe('groq deprecations page', () => {
  const rows = new Map(parseGroqDeprecations(GROQ).map((r) => [r.rawId, r]))

  it('reads every id issue #410 names, with shutdown date and replacements', () => {
    expect(rows.get('llama-3.3-70b-versatile')).toEqual({
      rawId: 'llama-3.3-70b-versatile',
      deprecatedAt: day('2026-06-17'),
      retiresAt: day('2026-08-16'),
      replacedBy: ['openai/gpt-oss-120b', 'qwen/qwen3.6-27b'],
      sourceUrl: GROQ_DEPRECATIONS_URL,
    })
    expect(rows.get('meta-llama/llama-4-maverick-17b-128e-instruct')).toEqual(
      expect.objectContaining({
        deprecatedAt: day('2026-02-20'),
        retiresAt: day('2026-03-09'),
        replacedBy: ['openai/gpt-oss-120b'],
      }),
    )
    for (const id of [
      'llama-3.1-8b-instant',
      'meta-llama/llama-4-scout-17b-16e-instruct',
      'meta-llama/llama-guard-4-12b',
      'moonshotai/kimi-k2-instruct-0905',
      'qwen/qwen3-32b',
    ]) {
      expect(rows.get(id)?.retiresAt).toBeTypeOf('number')
    }
  })

  it('states no replacement for a dash, and no date where the prose has none', () => {
    expect(rows.get('groq/compound')).toEqual(
      expect.objectContaining({
        deprecatedAt: day('2026-08-24'),
        retiresAt: day('2026-09-21'),
        replacedBy: null,
      }),
    )
    // "we are announcing": no announcement date stated.
    expect(rows.get('mistral-saba-24b')?.deprecatedAt).toBeNull()
    // "In November 2024": a month, not a day.
    expect(rows.get('llama-3.2-90b-text-preview')).toEqual(
      expect.objectContaining({
        deprecatedAt: null,
        replacedBy: ['llama-3.2-90b-vision-preview', 'llama-3.1-70b-versatile'],
      }),
    )
  })

  it('keeps the newest entry for an id listed twice', () => {
    expect(rows.get('deepseek-r1-distill-llama-70b-specdec')?.retiresAt).toBe(
      day('2025-04-14'),
    )
  })

  it('throws on a cell it cannot read', () => {
    expect(() =>
      parseGroqDeprecations(
        GROQ.replace(
          '| openai/gpt-oss-safeguard-20b ',
          '| none                         ',
        ),
      ),
    ).toThrow(/replacement id/)
    expect(() =>
      parseGroqDeprecations(GROQ.replace('| 08/16/26 ', '| soon     ')),
    ).toThrow(/shutdown date/)
    expect(() => parseGroqDeprecations('# nothing')).toThrow()
  })
})

describe('mistral deprecations table', () => {
  const rows = new Map(
    parseMistralDeprecations(MISTRAL).map((r) => [r.rawId, r]),
  )

  it('reads the ids issue #410 names, resolving replacement links to API names', () => {
    expect(rows.get('pixtral-12b-2409')).toEqual({
      rawId: 'pixtral-12b-2409',
      deprecatedAt: day('2025-12-02'),
      retiresAt: day('2025-12-31'),
      replacedBy: ['ministral-14b-2512'],
      sourceUrl: MISTRAL_DEPRECATIONS_URL,
    })
    expect(rows.get('mistral-small-2503')?.replacedBy).toEqual([
      'mistral-small-2603',
    ])
    expect(rows.get('pixtral-large-2411')?.replacedBy).toEqual([
      'mistral-medium-3-5',
    ])
    expect(rows.get('open-mistral-nemo-2407')?.retiresAt).toBe(
      day('2026-07-31'),
    )
    expect(rows.get('mistral-medium-2505')?.deprecatedAt).toBe(
      day('2026-05-22'),
    )
  })

  it('reads prose dates, and leaves empty cells null', () => {
    expect(rows.get('magistral-small-2509')).toEqual(
      expect.objectContaining({
        deprecatedAt: day('2026-04-30'),
        retiresAt: day('2026-07-31'),
      }),
    )
    expect(rows.get('labs-leanstral-1-5')?.replacedBy).toBeNull()
  })

  it('skips rows with no API name', () => {
    expect([...rows.keys()].every((id) => id !== '')).toBe(true)
  })

  it('throws on a reshaped table', () => {
    expect(() =>
      parseMistralDeprecations(MISTRAL.replace('| Retirement |', '| Ends |')),
    ).toThrow(/header/)
    expect(() =>
      parseMistralDeprecations(MISTRAL.replace('| 2026-08-31 |', '| soon |')),
    ).toThrow(/date/)
    expect(() =>
      parseMistralDeprecations(
        // The live row stops naming the API id the replacement link needs.
        MISTRAL.replace('| `ministral-14b-2512` |', '|  |'),
      ),
    ).toThrow(/no API name/)
  })
})

function catalogHtml(models: Array<unknown>): string {
  const stream = `1:${JSON.stringify(models)}\n`
  return `<html><script>self.__next_f.push([1,${JSON.stringify(stream)}])</script></html>`
}

function catalogRow(overrides: Record<string, unknown> = {}) {
  return {
    slug: 'pixtral-12b-24-09',
    status: 'deprecated',
    modelIds: ['pixtral-12b-2409'],
    shortDescription: 'Vision model.',
    deprecatedAt: '2025-12-02T00:00:00.000Z',
    retiredAt: '2025-12-31T00:00:00.000Z',
    replacedBy: { modelIds: ['ministral-14b-2512'] },
    inputs: ['text', 'image'],
    outputs: ['text'],
    features: [],
    maxOutputTokens: null,
    releasedAt: '2024-09-17T00:00:00.000Z',
    pricing: [],
    isFree: false,
    tags: [],
    ...overrides,
  }
}

describe('mistral deprecations catalog', () => {
  it('reads one entry per API id, with the successor primary id', () => {
    const rows = new Map(
      parseMistralDeprecations(
        catalogHtml([
          catalogRow(),
          catalogRow({
            slug: 'mistral-medium-3-5-26-04',
            modelIds: ['mistral-medium-3-5', 'mistral-medium-latest'],
            deprecatedAt: '2026-10-31T00:00:00.000Z',
            retiredAt: '2027-04-30T00:00:00.000Z',
            replacedBy: {
              modelIds: ['mistral-large-4', 'mistral-large-4-0'],
            },
          }),
          catalogRow({
            slug: 'leanstral-1-5',
            modelIds: ['labs-leanstral-1-5'],
            replacedBy: null,
          }),
          catalogRow({
            slug: 'voxtral-mini-25-07',
            status: 'retired',
            modelIds: [],
          }),
          catalogRow({
            slug: 'mistral-small-4',
            status: 'ga',
            modelIds: ['mistral-small-2603'],
          }),
        ]),
      ).map((row) => [row.rawId, row]),
    )
    expect(rows.get('pixtral-12b-2409')).toEqual({
      rawId: 'pixtral-12b-2409',
      deprecatedAt: day('2025-12-02'),
      retiresAt: day('2025-12-31'),
      replacedBy: ['ministral-14b-2512'],
      sourceUrl: MISTRAL_DEPRECATIONS_URL,
    })
    expect(rows.get('mistral-medium-latest')?.replacedBy).toEqual([
      'mistral-large-4',
    ])
    expect(rows.get('labs-leanstral-1-5')?.replacedBy).toBeNull()
    expect(rows.has('mistral-small-2603')).toBe(false)
    expect([...rows.keys()].some((id) => id === '')).toBe(false)
  })

  it('throws when the payload has no deprecated rows, or a replacement names no API id', () => {
    expect(() =>
      parseMistralDeprecations(
        catalogHtml([
          catalogRow({ status: 'ga', modelIds: ['mistral-large-4'] }),
        ]),
      ),
    ).toThrow(/parsed 0 model rows/)
    expect(() =>
      parseMistralDeprecations(
        '<html><script>self.__next_f.push([1,"1:[]\\n"])</script></html>',
      ),
    ).toThrow(/parsed 0 model rows/)
    expect(() =>
      parseMistralDeprecations(
        catalogHtml([catalogRow({ replacedBy: { modelIds: [] } })]),
      ),
    ).toThrow(/no API name/)
    expect(() =>
      parseMistralDeprecations(catalogHtml([catalogRow({ replacedBy: 100 })])),
    ).toThrow(/no API name/)
    const successor = catalogRow({
      id: 100,
      slug: 'ministral-14b-25-12',
      status: 'ga',
      modelIds: ['ministral-14b-2512', 'ministral-14b-latest'],
      deprecatedAt: null,
      retiredAt: null,
      replacedBy: null,
    })
    expect(
      parseMistralDeprecations(
        catalogHtml([catalogRow({ replacedBy: 100 }), successor]),
      ).find((row) => row.rawId === 'pixtral-12b-2409')?.replacedBy,
    ).toEqual(['ministral-14b-2512'])
    expect(() =>
      parseMistralDeprecations(
        catalogHtml([
          catalogRow({ replacedBy: 100 }),
          successor,
          catalogRow({
            id: 100,
            slug: 'other-successor',
            status: 'ga',
            modelIds: ['other-id'],
            replacedBy: null,
          }),
        ]),
      ),
    ).toThrow(/names two API lists/)
    expect(() =>
      parseMistralDeprecations(
        catalogHtml([
          catalogRow({ replacedBy: 100 }),
          catalogRow({
            id: 100,
            slug: 'family-page',
            status: 'ga',
            modelIds: [],
            replacedBy: null,
          }),
        ]),
      ),
    ).toThrow(/no API name/)
    const populated = catalogRow()
    expect(
      parseMistralDeprecations(
        catalogHtml([catalogRow({ replacedBy: 100 }), populated]),
      ).find((row) => row.rawId === 'pixtral-12b-2409')?.replacedBy,
    ).toEqual(['ministral-14b-2512'])
    expect(() =>
      parseMistralDeprecations(
        catalogHtml([
          catalogRow({
            modelIds: ['same-id'],
            retiredAt: '2025-12-31T00:00:00.000Z',
          }),
          catalogRow({
            slug: 'other',
            modelIds: ['same-id'],
            retiredAt: '2026-01-01T00:00:00.000Z',
          }),
        ]),
      ),
    ).toThrow(/listed twice/)
  })
})

describe('voxtral migration guide', () => {
  it('maps each Voxtral 2 id and states no dates', () => {
    expect(parseMistralVoxtralMigration(VOXTRAL_MIGRATION)).toEqual([
      { from: 'voxtral-mini-2602', to: 'voxtral-mini-transcribe-3-0' },
      {
        from: 'voxtral-mini-transcribe-realtime-2602',
        to: 'voxtral-mini-transcribe-realtime-3-0',
      },
      { from: 'voxtral-small-2507', to: 'voxtral-small-transcribe-latest' },
      { from: 'voxtral-mini-tts-2603', to: 'voxtral-mini-tts-3-0' },
    ])
  })

  it('throws when the timeline gains text or the table moves', () => {
    expect(() =>
      parseMistralVoxtralMigration(
        VOXTRAL_MIGRATION.replace(
          '### Deprecation timeline\n\n### Migration checklist',
          '### Deprecation timeline\n\nRetired 2027-04-30.\n\n### Migration checklist',
        ),
      ),
    ).toThrow(/deprecation timeline is unread/)
    expect(() =>
      parseMistralVoxtralMigration('# Migrate\n\nNo table.\n'),
    ).toThrow(/no Model mapping section/)
    expect(() =>
      parseMistralVoxtralMigration(
        VOXTRAL_MIGRATION.replace('Model ID', 'Successor'),
      ),
    ).toThrow(/table header/)
  })

  it('keeps a catalog row and adds an id the overview dropped', () => {
    const catalog = parseMistralDeprecations(MISTRAL)
    const merged = mergeMistralDeprecations(
      catalog,
      parseMistralVoxtralMigration(VOXTRAL_MIGRATION),
    )
    expect(
      merged.find((row) => row.rawId === 'pixtral-12b-2409')?.replacedBy,
    ).toEqual(['ministral-14b-2512'])
    expect(merged.find((row) => row.rawId === 'voxtral-small-2507')).toEqual({
      rawId: 'voxtral-small-2507',
      deprecatedAt: null,
      retiresAt: null,
      replacedBy: ['voxtral-small-transcribe-latest'],
      sourceUrl: MISTRAL_VOXTRAL_MIGRATION_URL,
    })
    expect(() =>
      mergeMistralDeprecations(
        [
          {
            rawId: 'voxtral-small-2507',
            deprecatedAt: null,
            retiresAt: null,
            replacedBy: ['voxtral-small-transcribe-3-0'],
            sourceUrl: MISTRAL_DEPRECATIONS_URL,
          },
        ],
        [{ from: 'voxtral-small-2507', to: 'voxtral-small-transcribe-latest' }],
      ),
    ).toThrow(/disagrees with the catalog/)
  })
})
