import { price } from '@modelschemas/rate-card'
import { afterEach, describe, expect, it } from 'vitest'

import { classifyAndBundle } from '#/server/ingest/sync.ts'
import { parseStoredRateCard } from '#/server/rate-card.ts'

import type { OpenApiDocument } from '../types.ts'
import {
  FISH_AUDIO_PRICING_URL,
  fishAudioCard,
  parseFishAudioPricing,
  provider,
} from './fish-audio.ts'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

// Excerpt of the pricing page as served on 2026-11-10.
const PRICING_PAGE = `
## API Pricing

### Text-to-Speech (TTS) Models

| Model Name | Price (USD) |
| - | - |
| \`drama-3\` | \\$50.00 / M UTF-8 bytes |
| \`s2.1-pro\` | \\$15.00 / M UTF-8 bytes |
| \`s2.1-pro-free\` | \\$0.00 / M UTF-8 bytes |
| \`s1\` (deprecated, retiring December 31, 2026) | \\$15.00 / M UTF-8 bytes |

Through November 30, 2026 (until December 1, 00:00 PT / 08:00 UTC), \`drama-3\` is
billed at a launch promotion price of \\$10.00 / M UTF-8 bytes, 80% off the list
price above.

### Automatic Speech Recognition (ASR) Models

| Model Name | Price (USD) |
| - | - |
| \`transcribe-1-pro\` (recommended) | \\$0.36 / audio hour |
| \`transcribe-stream-1\` (Realtime ASR, Preview) | \\$0.36 / session hour |

### Voice Design

| Model Name | Price (USD) |
| - | - |
| \`voice-design-1\` | \\$0.01 / successful API request |

## Rate Limits

| Tier | Spending Threshold | Concurrent Requests |
| - | - | - |
| Starter | \\< \\$100 paid | 5 requests |
`

const SOURCE = {
  url: FISH_AUDIO_PRICING_URL,
  hash: 'a'.repeat(64),
  extractedAt: '2026-11-10T00:00:00.000Z',
}
const PROMO_END = Date.UTC(2026, 11, 1, 8)

describe('parseFishAudioPricing', () => {
  const rows = parseFishAudioPricing(PRICING_PAGE)

  it('reads each section row and the drama-3 promotion', () => {
    expect([...rows.keys()]).toEqual([
      'drama-3',
      's2.1-pro',
      's2.1-pro-free',
      's1',
      'transcribe-1-pro',
      'transcribe-stream-1',
      'voice-design-1',
    ])
    expect(rows.get('drama-3')?.promo).toEqual({ usd: 10, endsAt: PROMO_END })
    expect(rows.get('transcribe-1-pro')?.route).toBe('v1/asr')
  })

  it('bills the promotion until it ends, then the list price', () => {
    const drama = rows.get('drama-3')
    if (!drama) throw new Error('no drama-3')
    const during = fishAudioCard(drama, SOURCE, PROMO_END - 1)
    expect(during && price(during, {}, { utf8_bytes: 1e6 })).toBeCloseTo(10)
    expect(during?.source.expiresAt).toBe('2026-12-01T08:00:00.000Z')
    const after = fishAudioCard(drama, SOURCE, PROMO_END)
    expect(after && price(after, {}, { utf8_bytes: 1e6 })).toBeCloseTo(50)
    expect(after?.source.expiresAt).toBeUndefined()
  })

  it('prices per audio second, per request, and free at zero', () => {
    const card = (id: string) => {
      const row = rows.get(id)
      return row ? fishAudioCard(row, SOURCE, 0) : null
    }
    const asr = card('transcribe-1-pro')
    expect(asr && price(asr, {}, { audio_seconds: 3600 })).toBeCloseTo(0.36)
    const design = card('voice-design-1')
    expect(design && price(design)).toBeCloseTo(0.01)
    const free = card('s2.1-pro-free')
    expect(parseStoredRateCard(free)).not.toBeNull()
    expect(free && price(free, {}, { utf8_bytes: 1e6 })).toBe(0)
  })

  it('throws on an unread price, an unparsed promotion, or a row with no id', () => {
    expect(() =>
      parseFishAudioPricing(PRICING_PAGE.replace('/ audio hour', '/ minute')),
    ).toThrow(
      'fish-audio pricing: transcribe-1-pro has an unread price: "| `transcribe-1-pro` (recommended) | \\$0.36 / minute |"',
    )
    expect(() =>
      parseFishAudioPricing(
        PRICING_PAGE.replace('Through November 30, 2026', 'Until Nov 30'),
      ),
    ).toThrow(/promotion/)
    expect(() =>
      parseFishAudioPricing(PRICING_PAGE.replace('`s2.1-pro`', 's2.1-pro')),
    ).toThrow(/row "s2.1-pro" names no model id/)
  })
})

describe('parseFishAudioPricing promotion mentions', () => {
  // The 2026-12-08 (25 polls), 2026-12-12 (24 polls), 2026-12-13 (24
  // polls), 2026-12-13 22:17 to 2026-12-14 04:03 UTC (24 polls, main
  // without this fix), 2026-12-14 00:17 to 06:04 UTC (24 polls, main
  // without this fix), 2026-12-14 14:19 to 20:02 UTC (24 polls, main
  // without this fix) and 2026-12-14 16:18 to 22:02 UTC (24 polls, main
  // without this fix) failures said only
  // "a promotion sentence did not parse". The live page was not reachable
  // from the fix job, so these pages are edits of the 2026-11-10 excerpt,
  // not upstream text: they pin that the throw now quotes the paragraph
  // that failed.
  const SENTENCE = PRICING_PAGE.slice(
    PRICING_PAGE.indexOf('Through November 30, 2026'),
    PRICING_PAGE.indexOf('price above.') + 'price above.'.length,
  )

  it('the excerpt still holds the promotion sentence', () => {
    expect(SENTENCE).toMatch(/^Through .* launch promotion price .*above\.$/s)
  })

  it('an ended promotion leaves the list price', () => {
    const ended =
      'The `drama-3` launch promotion price ended on November 30, 2026.'
    const rows = parseFishAudioPricing(PRICING_PAGE.replace(SENTENCE, ended))
    expect(rows.get('drama-3')?.usd).toBe(50)
    expect(rows.get('drama-3')?.promo).toBeUndefined()
  })

  it('counts a mention that wraps across lines or is capitalised', () => {
    const extra = '\n\nLaunch promotion\nprice details are on the blog.\n'
    expect(() =>
      parseFishAudioPricing(
        PRICING_PAGE.replace('### Voice Design', `${extra}\n### Voice Design`),
      ),
    ).toThrow(
      'a promotion sentence did not parse: "Launch promotion price details are on the blog."',
    )
  })

  it('reads a sentence that ends after the unit or gives a one-digit hour', () => {
    const variant = SENTENCE.replace('08:00 UTC', '8:00 UTC').replace(
      ', 80% off the list\nprice above.',
      '. That is 80% off the list price above.',
    )
    expect(variant).not.toBe(SENTENCE)
    const rows = parseFishAudioPricing(PRICING_PAGE.replace(SENTENCE, variant))
    expect(rows.get('drama-3')?.promo).toEqual({ usd: 10, endsAt: PROMO_END })
  })

  it('reads a sentence wrapped inside its date and its until clause', () => {
    // 2026-12-13 (24 polls): the counted mention already allowed a line
    // break, but the date group did not, so a rewrapped sentence threw.
    // Edit of the 2026-11-10 excerpt, not upstream text.
    const wrapped = SENTENCE.replace(
      'Through November 30, 2026 (until December 1,',
      'Through November\n30, 2026 (until\nDecember 1,',
    )
    expect(wrapped).not.toBe(SENTENCE)
    const rows = parseFishAudioPricing(PRICING_PAGE.replace(SENTENCE, wrapped))
    expect(rows.get('drama-3')?.promo).toEqual({ usd: 10, endsAt: PROMO_END })
  })

  it('reads a sentence wrapped inside "launch promotion price"', () => {
    // On main the check counted only the single-spaced phrase while the
    // regex took any whitespace, so this page threw "a promotion sentence
    // did not parse". Edit of the 2026-11-10 excerpt, not upstream text.
    const wrapped = SENTENCE.replace(
      'launch promotion price of',
      'launch\npromotion\nprice of',
    )
    expect(wrapped).not.toBe(SENTENCE)
    const rows = parseFishAudioPricing(PRICING_PAGE.replace(SENTENCE, wrapped))
    expect(rows.get('drama-3')?.promo).toEqual({ usd: 10, endsAt: PROMO_END })
  })

  it('reads a sentence wrapped inside its unit', () => {
    // A wrap inside "M UTF-8 bytes" left a line break in the captured unit,
    // which then failed the unit check. Edit of the 2026-11-10 excerpt, not
    // upstream text.
    const wrapped = SENTENCE.replace('M UTF-8 bytes', 'M UTF-8\nbytes')
    expect(wrapped).not.toBe(SENTENCE)
    const rows = parseFishAudioPricing(PRICING_PAGE.replace(SENTENCE, wrapped))
    expect(rows.get('drama-3')?.promo).toEqual({ usd: 10, endsAt: PROMO_END })
  })

  it('a parsed promotion does not hide an unread one', () => {
    const page = PRICING_PAGE.replace(
      '### Automatic Speech Recognition',
      'Until further notice, `s2.1-pro` is billed at a launch promotion\nprice of \\$5.00 / M UTF-8 bytes.\n\n### Automatic Speech Recognition',
    )
    expect(() => parseFishAudioPricing(page)).toThrow(
      'fish-audio pricing: a promotion sentence did not parse: "Until further notice, `s2.1-pro` is billed at a launch promotion price of \\$5.00 / M UTF-8 bytes."',
    )
  })

  it('accepts the parsed sentence and a page with no promotion', () => {
    expect(parseFishAudioPricing(PRICING_PAGE).get('drama-3')?.promo).toEqual({
      usd: 10,
      endsAt: PROMO_END,
    })
    const none = parseFishAudioPricing(PRICING_PAGE.replace(SENTENCE, ''))
    expect(none.get('drama-3')?.promo).toBeUndefined()
  })
})

describe('parseFishAudioPricing live schedule', () => {
  // Pricing page as served on 2027-01-01. The January column is the list
  // rate. `(launch price)` is a note, not a unit.
  const LIVE_PAGE = `
### Text-to-Speech (TTS) Models

| Model Name | Price (USD) |
| - | - |
| \`drama-3\` | \\$50.00 / M UTF-8 bytes |

The \`drama-3\` launch promotion price of \\$10.00 / M UTF-8 bytes ended on
December 14, 2026 (December 15, 00:00 PT / 08:00 UTC). Since then, \`drama-3\` is
billed at the list price above.

### Automatic Speech Recognition (ASR) Models

| Model Name | Price through December 31, 2026 (USD) | Price from January 1, 2027 (USD) |
| - | - | - |
| \`transcribe-2-pro\` (recommended) | \\$0.06 / audio hour (launch price) | \\$0.16 / audio hour |
| \`transcribe-1-pro\` | \\$0.36 / audio hour | \\$0.36 / audio hour |
| \`transcribe-1\` | \\$0.36 / audio hour | Retired: served and billed as \`transcribe-2-pro\` |
| \`transcribe-stream-2\` (Realtime ASR, recommended) | \\$0.12 / session hour (launch price) | \\$0.26 / session hour |
| Pro speaker diarization (\`results.diarization_mode: "pro"\` add-on for \`transcribe-stream-2\`) | +\\$0.06 / session hour | +\\$0.06 / session hour |
| \`transcribe-stream-1\` (Realtime ASR) | \\$0.36 / session hour | \\$0.36 / session hour |

Through December 31, 2026 (until January 1, 2027, 00:00 PT / 08:00 UTC), \`transcribe-2-pro\` is billed at a launch promotion price of \\$0.06 / audio hour. From then on, it is billed at the list price of \\$0.16 / audio hour.

Through December 31, 2026, \`transcribe-stream-2\` is billed at a launch promotion price of \\$0.12 / session hour. From January 1, 2027, 08:00 UTC, it is billed at the list price of \\$0.26 / session hour.

### Voice Design

| Model Name | Price (USD) |
| - | - |
| \`voice-design-1\` | \\$0.01 / successful API request |
`
  const LIST_AT = Date.UTC(2027, 0, 1, 8)

  it('bills the January column once the launch window ends', () => {
    const rows = parseFishAudioPricing(LIVE_PAGE)
    expect(rows.get('drama-3')).toMatchObject({ usd: 50 })
    expect(rows.get('drama-3')?.promo).toBeUndefined()
    expect(rows.has('transcribe-1')).toBe(false)
    expect([...rows.keys()]).not.toContain('results.diarization_mode: "pro"')
    const file = rows.get('transcribe-2-pro')
    const stream = rows.get('transcribe-stream-2')
    if (!file || !stream) throw new Error('missing asr rows')
    expect(file.promo).toEqual({ usd: 0.06, endsAt: LIST_AT })
    expect(stream.promo).toEqual({ usd: 0.12, endsAt: LIST_AT })
    const fileCard = fishAudioCard(file, SOURCE, LIST_AT)
    const streamCard = fishAudioCard(stream, SOURCE, LIST_AT)
    expect(
      fileCard && price(fileCard, {}, { audio_seconds: 3600 }),
    ).toBeCloseTo(0.16)
    expect(
      streamCard && price(streamCard, {}, { session_seconds: 3600 }),
    ).toBeCloseTo(0.26)
    const during = fishAudioCard(file, SOURCE, LIST_AT - 1)
    expect(during && price(during, {}, { audio_seconds: 3600 })).toBeCloseTo(
      0.06,
    )
  })

  it('binds no HTTP route for the realtime ASR models', async () => {
    globalThis.fetch = () => Promise.resolve(new Response(LIVE_PAGE))
    const { models } = await provider.listModels({})
    const byId = new Map(models.map((model) => [model.rawId, model]))
    expect(byId.get('transcribe-stream-2')?.schemaEndpointId).toBeNull()
    expect(byId.get('transcribe-stream-1')?.schemaEndpointId).toBeNull()
    expect(byId.get('transcribe-2-pro')?.schemaEndpointId).toBe('v1/asr')
  })
})

describe('parseFishAudioPricing unread price rows', () => {
  it('quotes a row with no price cell', () => {
    const page = PRICING_PAGE.replace(
      '| `transcribe-stream-1`',
      '| `transcribe-2-pro` |\n| `transcribe-stream-1`',
    )
    expect(() => parseFishAudioPricing(page)).toThrow(
      'fish-audio pricing: transcribe-2-pro has an unread price: "| `transcribe-2-pro` |"',
    )
  })
})

describe('fish-audio provider', () => {
  it('lists models from the pricing page; the realtime model binds no route', async () => {
    globalThis.fetch = () => Promise.resolve(new Response(PRICING_PAGE))
    const { models } = await provider.listModels({})
    const byId = new Map(models.map((m) => [m.rawId, m]))
    expect(byId.get('s2.1-pro')?.schemaEndpointId).toBe('v1/tts')
    expect(byId.get('transcribe-stream-1')?.schemaEndpointId).toBeNull()
    expect(byId.get('transcribe-1-pro')?.modalities).toMatchObject({
      input: ['audio'],
      output: ['text'],
    })
    expect(models.every((m) => m.activity === 'audio')).toBe(true)
  })

  it('classifies the speech routes and voice-model create, not agents', () => {
    const body = (properties: Record<string, unknown>) => ({
      requestBody: {
        content: {
          'application/json': { schema: { type: 'object', properties } },
        },
      },
      responses: { '200': { description: 'ok' } },
    })
    const spec = {
      openapi: '3.1.0',
      paths: {
        '/v1/tts': { post: body({ text: { type: 'string' } }) },
        '/v1/asr': { post: body({ audio: { type: 'string' } }) },
        '/model': { post: body({ title: { type: 'string' } }) },
        '/v1/agent/agents': { post: body({ name: { type: 'string' } }) },
      },
    } as unknown as OpenApiDocument
    const { endpoints } = classifyAndBundle(provider, {
      specs: [spec],
      sources: [
        {
          url: 'https://docs.fish.audio/api-reference/openapi.json',
          hash: 'h',
        },
      ],
      outputStrategy: 'post-200',
    })
    expect(endpoints.map((e) => e.dbId)).toEqual([
      'fish-audio/v1/tts',
      'fish-audio/v1/asr',
      'fish-audio/model',
    ])
  })
})
