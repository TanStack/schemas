import { readFileSync } from 'node:fs'

import { requestUrl } from '#/lib/text.ts'
import {
  PRICING_REASON_MAX,
  observePricingWrite,
} from '#/server/ingest/ingest-signals.ts'
import { afterEach, describe, expect, it } from 'vitest'

import { docsReport, docsRun } from './model-facts.ts'
import {
  OPENAI_MODELS_INDEX_URL,
  OPENAI_MODEL_PAGE,
  openaiModelFacts,
  parseModelPage,
  parseModelPricing,
} from './openai-model-docs.ts'

// Monitor openai/pricing_lost: gpt-4o-transcribe, gpt-4o-mini-transcribe,
// gpt-4o-transcribe-diarize and gpt-4o-mini-transcribe-2025-12-15 logged
// `parser_miss` on every poll while this fix was unmerged:
//   2026-12-14T22:15Z to 2026-12-15T04:00Z, 24 polls
//   2026-12-15T06:15Z to 12:00Z, 23 polls (96 events)
//   2026-12-15T16:15Z to 22:00Z, 24 polls (96 events)
//   2026-12-16T00:15Z to 06:00Z, 24 polls (96 events)
//   2026-12-16T02:15Z to 08:00Z, 23 polls (92 events)
//   2026-12-16T14:15Z to 20:00Z, 24 polls (96 events)
//   2026-12-16T16:15Z to 22:00Z, 24 polls (96 events)
//   2026-12-16T20:15Z to 2026-12-17T02:00Z, 24 polls (96 events)
//   2026-12-16T22:15Z to 2026-12-17T04:00Z, 24 polls (96 events)
//   2026-12-17T08:15Z to 14:00Z, 24 polls (96 events)
//   2026-12-17T12:15Z to 17:45Z, 23 polls (92 events)
//   2026-12-18T00:15Z to 06:00Z, 24 polls (864 events), now every shape:
//     gpt-5.4, gpt-5.5, gpt-5.5-2026-04-23, gpt-5.6-sol, gpt-5.6-terra,
//     gpt-4o-transcribe-diarize, gpt-4o-mini-transcribe, gpt-realtime-2,
//     gpt-realtime-translate, gpt-image-2.5-sunburst
//   2026-12-18T02:15Z to 08:00Z, 24 polls (864 events), also
//     gpt-realtime-whisper
//   2026-12-18T06:15Z to 12:00Z, 24 polls (864 events): gpt-5.4,
//     gpt-5.6-sol, gpt-4o-transcribe-diarize, gpt-5.5-2026-04-23,
//     gpt-4o-mini-transcribe, gpt-5.5, gpt-realtime-translate,
//     gpt-realtime-2, gpt-realtime-whisper, gpt-5.6-terra
//   2026-12-18T10:15Z to 16:00Z, 24 polls (864 events): gpt-5.4,
//     gpt-5.6-sol, gpt-4o-transcribe-diarize, gpt-5.5-2026-04-23,
//     gpt-4o-mini-transcribe, gpt-5.5, gpt-realtime-translate,
//     gpt-realtime-2, gpt-realtime-whisper, gpt-image-2.5-sunburst
//   2026-12-18T22:15Z to 2026-12-19T04:00Z, 24 polls (864 events): gpt-5.4,
//     gpt-5.6-sol, gpt-4o-transcribe-diarize, gpt-5.5-2026-04-23,
//     gpt-4o-mini-transcribe, gpt-5.5, gpt-realtime-translate,
//     gpt-realtime-2, gpt-realtime-whisper, gpt-5.6-terra
//   2026-12-19T14:15Z to 20:00Z, 24 polls (864 events): EVIDENCE_2026_12_19
//     below, the exact rawIds of that event
//   2026-12-20T00:15Z to 06:00Z, 24 polls (864 events): EVIDENCE_2026_12_20
//     below, the same rows with gpt-realtime-2 in place of
//     gpt-realtime-whisper
//   2026-12-20T02:15Z to 08:00Z, 24 polls (864 events):
//     EVIDENCE_2026_12_20_LATE below, gpt-realtime-whisper and
//     gpt-realtime-2 both, and gpt-5.6-terra not among the ten
// A row that no indexed page names, or whose page states no price, still
// logged a bare parser_miss; it now carries `pricingMiss` on the event.
// The event names no section, row or bullet, so it does not show what
// changed on the page, and the fix job cannot reach developers.openai.com.
// This page is CONSTRUCTED, not captured: token tables beside the
// per-minute estimate that the pricing page states for these models
// (fixtures/openai-pricing.md.txt, Transcription table). It shows that a
// refusal now names its location.
const TRANSCRIBE_PAGE = `# GPT-4o Transcribe

Model ID: \`gpt-4o-transcribe\`

## Model details

- Input modalities: audio, text
- Output modalities: text

## Pricing

### Text tokens

| Metric | Price | Unit |
| --- | ---: | --- |
| Input | $2.50 | 1M tokens |
| Output | $10 | 1M tokens |

### Transcription audio duration

| Metric | Price | Unit |
| --- | ---: | --- |
| Estimated cost | $0.006 | minute |

## Snapshots

- \`gpt-4o-transcribe\`
`

// Trimmed https://developers.openai.com/api/docs/models/gpt-4o.md, 2026-11-21:
// a deprecated page with no Pricing section at all.
const GPT_4O = readFileSync(
  new URL('./fixtures/openai-gpt-4o.md.txt', import.meta.url),
  'utf8',
)

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
})

function serve(pages: Record<string, string>) {
  globalThis.fetch = (input) => {
    const url = requestUrl(input)
    if (url === OPENAI_MODELS_INDEX_URL) {
      return Promise.resolve(
        new Response(
          Object.keys(pages)
            .map((slug) => `[${slug}](/api/docs/models/${slug}.md)`)
            .join('\n'),
        ),
      )
    }
    for (const [slug, page] of Object.entries(pages)) {
      if (url === OPENAI_MODEL_PAGE(slug)) {
        return Promise.resolve(new Response(page))
      }
    }
    return Promise.resolve(new Response('outage', { status: 503 }))
  }
}

/** The constructed page under another model id, with an optional default snapshot. */
function transcribePage(name: string, id: string, snapshot?: string): string {
  return TRANSCRIBE_PAGE.replace('# GPT-4o Transcribe', `# ${name}`)
    .replace('Model ID: `gpt-4o-transcribe`', `Model ID: \`${id}\``)
    .replace(
      '- Output modalities: text',
      snapshot
        ? `- Output modalities: text\n- Default snapshot: \`${snapshot}\``
        : '- Output modalities: text',
    )
    .replace('- `gpt-4o-transcribe`', `- \`${snapshot ?? id}\``)
}

// The GPT-Live-1.1 page as captured (a `### Live session duration` table).
const LIVE_PAGE = readFileSync(
  new URL('./fixtures/openai-gpt-live-1.1.md.txt', import.meta.url),
  'utf8',
)

describe('openai model page pricing refusals (openai pricing_lost)', () => {
  // 2026-12-18: token, per-minute, realtime and image rows all lost their
  // price in the same poll, which a change to one table shape does not
  // explain. A Pricing table whose `### ` heading is gone (here a level
  // down) used to parse as a page that states no price, with no location.
  it('refuses a Pricing table that has no "### " heading over it', () => {
    expect(parseModelPage(LIVE_PAGE)?.pricing?.session).toBeDefined()
    const shifted = LIVE_PAGE.replace(
      '### Live session duration',
      '#### Live session duration',
    )
    const page = parseModelPage(shifted)
    expect(page?.pricing).toBeNull()
    expect(page?.pricingRefused).toBe(
      'Pricing section states a price under no "### " table heading',
    )
    // Prose with no table and no amount still states no price.
    const prose = LIVE_PAGE.replace(
      /### Live session duration[\s\S]*?\n## Endpoints/,
      '## Endpoints',
    )
    expect(parseModelPage(prose)?.pricing).toBeNull()
    expect(parseModelPage(prose)?.pricingRefused).toBeUndefined()
  })

  it('names the section a refused Pricing table stopped at', () => {
    const page = parseModelPage(TRANSCRIBE_PAGE)
    expect(page?.pricing).toBeNull()
    expect(page?.pricingRefused).toBe(
      'per-unit section "Transcription audio duration" beside 1 other pricing table(s)',
    )
    const reasons: Array<string> = []
    expect(
      parseModelPricing(
        TRANSCRIBE_PAGE.replace('| Input | $2.50 |', '| Input | Free |'),
        (reason) => reasons.push(reason),
      ),
    ).toBeNull()
    expect(reasons).toEqual([
      'section "Text tokens": unreadable row "Input | Free | 1M tokens"',
    ])
  })

  it('states nothing for a page with no Pricing section', () => {
    const page = parseModelPage(GPT_4O)
    expect(page?.pricing).toBeNull()
    expect(page?.pricingRefused).toBeUndefined()
  })

  it('reports the refusal once with its page and keeps the stored card', async () => {
    serve({ 'gpt-4o-transcribe': TRANSCRIBE_PAGE, 'gpt-4o': GPT_4O })
    const run = docsRun()
    const facts = await openaiModelFacts(
      ['gpt-4o-transcribe', 'gpt-4o'],
      undefined,
      run,
    )
    const transcribe = facts('gpt-4o-transcribe')
    expect(transcribe.pricing).toBeNull()
    expect(transcribe.absent?.pricing).toBe('unavailable')
    const refusals = docsReport(run).first.filter(
      (failure) => failure.source === OPENAI_MODEL_PAGE('gpt-4o-transcribe'),
    )
    expect(refusals).toEqual([
      {
        source: OPENAI_MODEL_PAGE('gpt-4o-transcribe'),
        error:
          'openai model page gpt-4o-transcribe: pricing refused: per-unit section "Transcription audio duration" beside 1 other pricing table(s)',
        elapsedMs: 0,
      },
    ])
    // Other page facts still load from the same page.
    expect(transcribe.modalities).toEqual({
      input: ['audio', 'text'],
      output: ['text'],
    })
    // A page that states no price is not a refusal.
    expect(
      docsReport(run).first.some(
        (failure) => failure.source === OPENAI_MODEL_PAGE('gpt-4o'),
      ),
    ).toBe(false)
  })

  it('keeps the stored card of all four ids the 2026-12-15 events named', async () => {
    // Same constructed shape on each page. The dated mini snapshot is that
    // page's default snapshot, so it shares the page's price and refusal.
    serve({
      'gpt-4o-transcribe-diarize': transcribePage(
        'GPT-4o Transcribe Diarize',
        'gpt-4o-transcribe-diarize',
      ),
      'gpt-4o-mini-transcribe': transcribePage(
        'GPT-4o mini Transcribe',
        'gpt-4o-mini-transcribe',
        'gpt-4o-mini-transcribe-2025-12-15',
      ),
      'gpt-4o-transcribe': TRANSCRIBE_PAGE,
    })
    const rawIds = [
      'gpt-4o-transcribe-diarize',
      'gpt-4o-mini-transcribe',
      'gpt-4o-transcribe',
      'gpt-4o-mini-transcribe-2025-12-15',
    ]
    const run = docsRun()
    const facts = await openaiModelFacts(rawIds, undefined, run)
    for (const rawId of rawIds) {
      const row = facts(rawId)
      expect(row.pricing, rawId).toBeNull()
      expect(row.absent?.pricing, rawId).toBe('unavailable')
      // The poll keeps the stored card and logs no `pricing_lost`.
      expect(
        observePricingWrite({
          providerId: 'openai',
          rawId,
          incomingNull: true,
          hadStoredCard: true,
          keepExtracted: false,
          ...(row.absent?.pricing ? { absent: row.absent.pricing } : {}),
        }),
        rawId,
      ).toEqual({ keepPrior: true, events: [], failure: 0 })
    }
    // One located report per page, not one bare miss per id. The stub
    // serves no pricing page, so that source fails too; it is not counted.
    expect(
      docsReport(run)
        .first.map((failure) => failure.source)
        .filter((source) => source.includes('/api/docs/models/'))
        .sort(),
    ).toEqual(
      [
        OPENAI_MODEL_PAGE('gpt-4o-mini-transcribe'),
        OPENAI_MODEL_PAGE('gpt-4o-transcribe'),
        OPENAI_MODEL_PAGE('gpt-4o-transcribe-diarize'),
      ].sort(),
    )
  })

  it('reports a parsed price that compiles to no card', async () => {
    // CONSTRUCTED: the page parse reads a `$0` per-second size rate, and
    // the unit-card compiler refuses a rate that is not above zero. Before,
    // the row's pricing came back null with no reason (a bare parser_miss).
    const video = `# Sora 2

Model ID: \`sora-2\`

## Pricing

### Video generation

| Metric | Price | Unit |
| --- | ---: | --- |
| Portrait: 720x1280 | $0 | second |
`
    expect(parseModelPage(video)?.pricing?.unit).toBeDefined()
    expect(parseModelPage(video)?.pricingRefused).toBeUndefined()
    serve({ 'sora-2': video })
    const run = docsRun()
    const facts = await openaiModelFacts(['sora-2'], undefined, run)
    expect(facts('sora-2').pricing).toBeNull()
    expect(facts('sora-2').absent?.pricing).toBe('unavailable')
    expect(
      docsReport(run).first.filter(
        (failure) => failure.source === OPENAI_MODEL_PAGE('sora-2'),
      ),
    ).toEqual([
      {
        source: OPENAI_MODEL_PAGE('sora-2'),
        error:
          'openai model page sora-2: pricing refused: the parsed price compiles to no rate card',
        elapsedMs: 0,
      },
    ])
  })

  it('names the index or page on a row it cannot price', async () => {
    serve({ 'gpt-4o': GPT_4O })
    const facts = await openaiModelFacts(
      ['gpt-4o', 'gpt-4o-2024-05-13', 'gpt-unpaged-1'],
      undefined,
      docsRun(),
    )
    expect(facts('gpt-4o').pricingMiss).toBe(
      'openai model page gpt-4o: the page states no price',
    )
    expect(facts('gpt-4o-2024-05-13').pricingMiss).toBe(
      'openai model page prices only its model id and default snapshot, not this id',
    )
    expect(facts('gpt-unpaged-1')).toMatchObject({
      pricing: null,
      pricingMiss: 'openai models index: no model page names this id',
    })
    // The poll puts it after the fixed reason on pricing_lost.
    expect(
      observePricingWrite({
        providerId: 'openai',
        rawId: 'gpt-unpaged-1',
        incomingNull: true,
        hadStoredCard: true,
        keepExtracted: false,
        miss: facts('gpt-unpaged-1').pricingMiss,
      }).events,
    ).toEqual([
      {
        event: 'pricing_lost',
        properties: {
          providerId: 'openai',
          rawId: 'gpt-unpaged-1',
          reason:
            'parser_miss: openai models index: no model page names this id',
        },
      },
    ])
  })

  it('carries no miss on a priced row', async () => {
    serve({ 'gpt-live-1.1': LIVE_PAGE })
    const facts = await openaiModelFacts(['gpt-live-1.1'], undefined, docsRun())
    expect(facts('gpt-live-1.1').pricing).not.toBeNull()
    expect(facts('gpt-live-1.1').pricingMiss).toBeUndefined()
  })

  // The ten rawIds of the 2026-12-19T14:15Z to 20:00Z event, as sent.
  const EVIDENCE_2026_12_19 = [
    'gpt-5.4',
    'gpt-5.6-sol',
    'gpt-4o-transcribe-diarize',
    'gpt-5.5-2026-04-23',
    'gpt-4o-mini-transcribe',
    'gpt-5.5',
    'gpt-realtime-translate',
    'gpt-image-2.5-sunburst',
    'gpt-5.6-terra',
    'gpt-realtime-whisper',
  ]

  // The ten rawIds of the 2026-12-20T00:15Z to 06:00Z event, as sent.
  const EVIDENCE_2026_12_20 = [
    'gpt-5.4',
    'gpt-5.6-sol',
    'gpt-4o-transcribe-diarize',
    'gpt-5.5-2026-04-23',
    'gpt-4o-mini-transcribe',
    'gpt-5.5',
    'gpt-realtime-translate',
    'gpt-image-2.5-sunburst',
    'gpt-5.6-terra',
    'gpt-realtime-2',
  ]

  // The ten rawIds of the 2026-12-20T02:15Z to 08:00Z event, as sent.
  const EVIDENCE_2026_12_20_LATE = [
    'gpt-5.4',
    'gpt-5.6-sol',
    'gpt-4o-transcribe-diarize',
    'gpt-5.5-2026-04-23',
    'gpt-4o-mini-transcribe',
    'gpt-5.5',
    'gpt-realtime-translate',
    'gpt-realtime-2',
    'gpt-realtime-whisper',
    'gpt-image-2.5-sunburst',
  ]

  it('keeps every reason of the 2026-12-20 events inside the monitor limit', async () => {
    // A located reason quotes a page row or bullet. The monitor refuses an
    // error over 300 characters, which would fail its whole job.
    serve({ 'gpt-live-1.1': LIVE_PAGE })
    const listed = [
      ...new Set([...EVIDENCE_2026_12_20, ...EVIDENCE_2026_12_20_LATE]),
    ]
    const facts = await openaiModelFacts(listed, undefined, docsRun())
    for (const rawId of listed) {
      const miss = facts(rawId).pricingMiss
      expect(miss, rawId).toBe(
        'openai models index: no model page names this id',
      )
      const [event] = observePricingWrite({
        providerId: 'openai',
        rawId,
        incomingNull: true,
        hadStoredCard: true,
        keepExtracted: false,
        miss,
      }).events
      expect(event?.properties, rawId).toMatchObject({
        reason: `parser_miss: ${miss ?? ''}`,
      })
    }
    const [long] = observePricingWrite({
      providerId: 'openai',
      rawId: 'gpt-5.5',
      incomingNull: true,
      hadStoredCard: true,
      keepExtracted: false,
      miss: `openai model page gpt-5.5: pricing refused: unread bullet "${'x'.repeat(400)}"`,
    }).events
    const reason = long?.event === 'pricing_lost' ? long.properties.reason : ''
    expect(reason).toHaveLength(PRICING_REASON_MAX)
    expect(reason.startsWith('parser_miss: openai model page gpt-5.5: ')).toBe(
      true,
    )
  })

  it('gives every id of the 2026-12-19 event a located reason, never a bare miss', async () => {
    // One page per id that refuses its Pricing tables, and an index that
    // links no page for the rest: the two causes the event cannot tell apart.
    const paged = EVIDENCE_2026_12_19.filter((_, index) => index % 2 === 0)
    serve(
      Object.fromEntries(
        paged.map((id) => [id, transcribePage(id, id)] as const),
      ),
    )
    const run = docsRun()
    const facts = await openaiModelFacts(EVIDENCE_2026_12_19, undefined, run)
    for (const id of EVIDENCE_2026_12_19) {
      const row = facts(id)
      expect(row.pricing, id).toBeNull()
      if (paged.includes(id)) {
        // Refused: the stored card is kept and the page is reported once.
        expect(row.absent?.pricing, id).toBe('unavailable')
      } else if (paged.includes(id.replace(/-\d{4}-\d{2}-\d{2}$/, ''))) {
        // A dated snapshot the page does not name as its default.
        expect(row.pricingMiss, id).toBe(
          'openai model page prices only its model id and default snapshot, not this id',
        )
      } else {
        expect(row.pricingMiss, id).toBe(
          'openai models index: no model page names this id',
        )
      }
    }
    // The pricing page and guides answer 503 here and count too; the
    // refused page is reported with its section.
    expect(docsReport(run).first).toContainEqual({
      source: OPENAI_MODEL_PAGE(paged[0] ?? ''),
      error: `openai model page ${paged[0]}: pricing refused: per-unit section "Transcription audio duration" beside 1 other pricing table(s)`,
      elapsedMs: 0,
    })
  })
})
