import { requestUrl } from '#/lib/text.ts'
import { afterEach, describe, expect, it } from 'vitest'
import guides from './fixtures/openai-gpt5-guides.json'
import realtime from './fixtures/openai-native-realtime-efforts.json'
import { docsRun } from './model-facts.ts'
import {
  OPENAI_MODELS_INDEX_URL,
  OPENAI_PRICING_URL,
  openaiModelFacts,
  pageSlugFor,
  parseModelIndex,
} from './openai-model-docs.ts'

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
})

/** One line of a captured page that holds `link`, exactly as served. */
function servedLine(page: string, link: string): string {
  const line = page.split('\n').find((text) => text.includes(link))
  if (line === undefined) throw new Error(`fixture lacks ${link}`)
  return line
}

// PostHog, 2026-12-19: openai `pricing_lost` with `parser_miss` on 864 rows
// over 24 polls (gpt-5.4, gpt-5.5, gpt-5.5-2026-04-23, gpt-5.6-sol,
// gpt-5.6-terra, gpt-realtime-2, gpt-realtime-translate,
// gpt-realtime-whisper, gpt-4o-mini-transcribe, gpt-4o-transcribe-diarize).
// OpenAI's markdown links model pages without `.md`, and sometimes with
// the absolute host. The index parser read only `](/api/docs/models/x.md)`,
// so those ids resolved to no page and got no price.
describe('openai models index links', () => {
  // Exact upstream text: the GPT-5 Mini page and the realtime models guide.
  const relative = servedLine(
    guides['gpt-5-mini-page.md'],
    '](/api/docs/models/gpt-5.6-terra)',
  )
  const absolute = servedLine(
    Object.values(realtime).join('\n'),
    '](https://developers.openai.com/api/docs/models/gpt-realtime-2)',
  )

  it('reads extensionless and absolute model links as slugs', () => {
    expect(relative).toBe('[GPT-5.6 Terra](/api/docs/models/gpt-5.6-terra).')
    expect(absolute.trim()).toBe(
      '[`gpt-realtime-2`](https://developers.openai.com/api/docs/models/gpt-realtime-2)',
    )
    const slugs = parseModelIndex(
      [
        relative,
        absolute,
        '- [GPT-5.5](/api/docs/models/gpt-5.5.md): x',
        '- [Whisper](/api/docs/models/gpt-realtime-whisper#pricing): y',
      ].join('\n'),
    )
    expect([...slugs].sort()).toEqual([
      'gpt-5.5',
      'gpt-5.6-terra',
      'gpt-realtime-2',
      'gpt-realtime-whisper',
    ])
    // A dated snapshot still resolves through its undated slug.
    expect(pageSlugFor('gpt-5.5-2026-04-23', slugs)).toBe('gpt-5.5')
  })

  it('does not read a link outside the models path', () => {
    expect(
      parseModelIndex(
        '[guide](/api/docs/guides/realtime) [other](https://example.com/api/docs/models/x)',
      ).size,
    ).toBe(0)
  })

  it('prices a listed id the index links without `.md`', async () => {
    const page = `# GPT-5.6 Terra

Model ID: \`gpt-5.6-terra\`

## Model details

- Input modalities: text
- Output modalities: text

## Pricing

### Text tokens

| Metric | Price | Unit |
| --- | ---: | --- |
| Input | $2.00 | 1M tokens |
| Output | $12.00 | 1M tokens |

## Endpoints
`
    const fetched: Array<string> = []
    globalThis.fetch = async (input) => {
      const url = requestUrl(input)
      fetched.push(url)
      if (url === OPENAI_MODELS_INDEX_URL) return new Response(relative)
      if (url === OPENAI_PRICING_URL) {
        return new Response('outage', { status: 503 })
      }
      if (url.endsWith('/models/gpt-5.6-terra.md')) return new Response(page)
      throw new Error('unexpected source ' + url)
    }
    const run = docsRun()
    const row = (await openaiModelFacts(['gpt-5.6-terra'], undefined, run))(
      'gpt-5.6-terra',
    )
    expect(fetched).toContain(
      'https://developers.openai.com/api/docs/models/gpt-5.6-terra.md',
    )
    expect(row.pricing).not.toBeNull()
    expect(row.factSources?.pricing?.sourceUrl).toBe(
      'https://developers.openai.com/api/docs/models/gpt-5.6-terra.md',
    )
  })
})
