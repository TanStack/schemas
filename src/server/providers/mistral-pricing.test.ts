import { price } from '@modelschemas/rate-card'
import type { RateCard } from '@modelschemas/rate-card'
import { describe, expect, it } from 'vitest'

import {
  MISTRAL_WEBSEARCH_GUIDE,
  mistralModelPage,
  tip,
} from './fixtures/mistral-model-page.ts'
import { mistralPageCatalog, parseMistralCatalog } from './mistral-catalog.ts'
import type { MistralCatalogModel } from './mistral-catalog.ts'
import {
  MISTRAL_WEBSEARCH_URL,
  copyMistralAliasFacts,
  copyMistralUnlistedAliasTools,
  indexMistralApiIds,
  indexMistralModalities,
  mistralCatalogModalities,
  mistralCatalogPrice,
  mistralConversationTools,
  mistralIndexSlugFor,
  mistralModelPricing,
  mistralRateCard,
  parseMistralApiIds,
  parseMistralApiSlugs,
  parseMistralMakers,
  parseMistralMarkdownPrice,
  parseMistralModelIndex,
  parseMistralPageFeatures,
  parseMistralPageMaxOutput,
  parseMistralPageModalities,
  parseMistralPagePrice,
  parseMistralPricing,
  parseMistralSamePrice,
  parseMistralWebSearchTools,
  withDocumentInput,
} from './mistral-pricing.ts'

const PAGE = `<h2>Flagship models</h2>
<p>Prices /M Tokens</p>
<table>
<tr><td><a href="/models/mistral-large-3-25-12">Mistral Large 3</a></td><td>$0.5</td><td>$0.05</td><td>$1.5</td></tr>
<tr><td><a href="/models/codestral-embed-25-05">Codestral Embed</a></td><td>$0.15</td><td>$0.015</td><td>—</td></tr>
</table>
<h2>Specialized models</h2>
<p>Prices as marked</p>
<table>
<tr><td><a href="/models/ocr-4-1">OCR 4.1</a></td><td>$4 /1000 Pages</td><td>$0.4 /1000 Pages</td><td>—</td></tr>
<tr><td><a href="/models/voxtral-mini-transcribe-26-02">Voxtral</a></td><td>$0.003 /Min</td><td>—</td><td>—</td></tr>
<tr><td><a href="/models/voxtral-tts-26-03">TTS</a></td><td>$0 /M Chars</td><td>$0 /M Chars</td><td>$16 /M Chars</td></tr>
<tr><td><a href="/models/mixed-units">Mixed</a></td><td>$1 /Min</td><td>—</td><td>$2 /M Chars</td></tr>
<tr><td><a href="/models/leanstral-1-5">Leanstral</a></td><td>Free</td><td>Free</td><td>Free</td></tr>
</table>
<h2>Code models</h2>
<p>Prices /M Tokens</p>
<table>
<tr><td><a href="/models/codestral-25-08">Codestral</a></td><td>$0.3</td><td>$0.03</td><td>$0.9</td></tr>
</table>`

describe('mistral pricing page', () => {
  it('reads per-million tables and unit rows, and skips free or mixed units', () => {
    const rates = parseMistralPricing(PAGE)
    expect(rates.get('mistral-large-3-25-12')).toEqual({
      kind: 'tokens',
      rates: {
        input_tokens: 0.5 / 1e6,
        cache_read_tokens: 0.05 / 1e6,
        output_tokens: 1.5 / 1e6,
      },
    })
    const codestral = rates.get('codestral-25-08')
    expect(codestral?.kind === 'tokens' && codestral.rates.output_tokens).toBe(
      0.9 / 1e6,
    )
    expect(rates.get('codestral-embed-25-05')).toEqual({
      kind: 'tokens',
      rates: {
        input_tokens: 0.15 / 1e6,
        cache_read_tokens: 0.015 / 1e6,
      },
    })
    expect(rates.get('ocr-4-1')).toEqual({
      kind: 'unit',
      meters: [
        { param: 'pages', rate: 4 / 1000 },
        { param: 'cached_pages', rate: 0.4 / 1000, default: 0 },
      ],
    })
    expect(rates.get('voxtral-mini-transcribe-26-02')).toEqual({
      kind: 'unit',
      meters: [{ param: 'audio_minutes', rate: 0.003 }],
    })
    expect(rates.get('voxtral-tts-26-03')).toEqual({
      kind: 'unit',
      meters: [{ param: 'output_characters', rate: 16 / 1e6 }],
    })
    expect(rates.has('mixed-units')).toBe(false)
    expect(rates.has('leanstral-1-5')).toBe(false)
    expect(rates.has('mistral-embed')).toBe(false)
  })

  it('uses the current sale amount, including an unreadable historical quote', () => {
    const sale = `<h2>Flagship</h2><p>Prices /M Tokens</p><table>
<tr><td><a href="/models/synthetic-sale">Sale</a></td>
<td><del><span>Original price: </span>$9</del><ins><span>Sale price: </span>$3</ins></td>
<td><del>unknown historical amount</del><ins>$0.2</ins></td>
<td><del>$12</del><ins>$4</ins></td></tr></table>`
    expect(parseMistralPricing(sale).get('synthetic-sale')).toEqual({
      kind: 'tokens',
      rates: {
        input_tokens: 3 / 1e6,
        cache_read_tokens: 0.2 / 1e6,
        output_tokens: 4 / 1e6,
      },
    })
  })

  it.each([
    '<del>$9</del>',
    '<del>$9</del><ins>unknown</ins>',
    '<del>$9</del><ins>$3</ins><ins>$2</ins>',
  ])(
    'fails unreadable current sale markup instead of using the old rate: %s',
    (cell) => {
      const html = `<h2>Flagship</h2><p>Prices /M Tokens</p><table>
<tr><td><a href="/models/synthetic-sale">Sale</a></td><td>${cell}</td><td>$1</td><td>$4</td></tr></table>`
      expect(() => parseMistralPricing(html)).toThrow(/current sale price/)
    },
  )

  it('gives bare cells the unit their section header states', () => {
    const html = `<h2>OCR models</h2>
<div>Prices /1000 Pages</div>
<table>
<tr><td><a href="/models/ocr-4-1">OCR 4.1</a></td><td>$4</td><td>$0.4</td><td>—</td></tr>
</table>
<h2>Other models</h2>
<div>Prices /Furlongs</div>
<table>
<tr><td><a href="/models/unknown-unit">Odd</a></td><td>$1</td><td>—</td><td>—</td></tr>
</table>`
    const rates = parseMistralPricing(html)
    expect(rates.get('ocr-4-1')).toEqual(
      parseMistralPricing(PAGE).get('ocr-4-1'),
    )
    expect(rates.has('unknown-unit')).toBe(false)
  })

  it('compiles a unit card from the parsed meters', () => {
    const row = parseMistralPricing(PAGE).get('ocr-4-1')
    expect(row?.kind).toBe('unit')
    if (row?.kind !== 'unit') return
    const card = mistralRateCard(row, {
      url: 'https://docs.mistral.ai/inference/pricing',
      hash: 'a'.repeat(64),
      extractedAt: '2026-10-03T00:00:00.000Z',
    })
    expect(card).not.toBeNull()
    if (!card) return
    expect(price(card, {}, { pages: 1000 })).toBeCloseTo(4, 9)
    expect(price(card, {}, { pages: 1000, cached_pages: 1000 })).toBeCloseTo(
      4.4,
      9,
    )
    const audio = parseMistralPricing(PAGE).get('voxtral-mini-transcribe-26-02')
    if (audio?.kind !== 'unit') throw new Error('expected an audio unit row')
    const audioCard = mistralRateCard(audio, {
      url: 'https://docs.mistral.ai/inference/pricing',
      hash: 'b'.repeat(64),
      extractedAt: '2026-10-03T00:00:00.000Z',
    })
    if (!audioCard) throw new Error('expected an audio card')
    expect(price(audioCard, {}, { audio_minutes: 10 })).toBeCloseTo(0.03, 9)
  })

  it('refuses a priced slug whose model page named no API ids', () => {
    const rates = parseMistralPricing(PAGE)
    expect(() =>
      indexMistralApiIds(rates, [
        {
          slug: 'mistral-large-3-25-12',
          ids: ['mistral-large-2512'],
          hash: 'a',
        },
      ]),
    ).toThrow(
      'mistral model pages: no API ids for codestral-embed-25-05, ocr-4-1, voxtral-mini-transcribe-26-02, voxtral-tts-26-03, codestral-25-08',
    )
  })

  it('copies a changelog same-price chat id and skips unpriced rows', () => {
    const rates = parseMistralPricing(PAGE)
    const byId = indexMistralApiIds(rates, [
      {
        slug: 'mistral-large-3-25-12',
        ids: ['mistral-large-2512'],
        hash: 'a',
      },
      { slug: 'codestral-embed-25-05', ids: ['codestral-embed'], hash: 'b' },
      { slug: 'codestral-25-08', ids: ['zai-glm-5-3'], hash: 'c' },
      {
        slug: 'ocr-4-1',
        ids: ['mistral-ocr-4-1', 'mistral-ocr-latest'],
        hash: 'd',
      },
      {
        slug: 'voxtral-mini-transcribe-26-02',
        ids: ['voxtral-mini-2602'],
        hash: 'e',
      },
      { slug: 'voxtral-tts-26-03', ids: ['voxtral-mini-tts-2603'], hash: 'f' },
    ])
    const changelog = `
      Z.ai GLM 5.2 ( zai-glm-5-2 ) is deprecated and retires on October 31, 2026.
      Use Z.ai GLM 5.3 ( zai-glm-5-3 ) instead, at the same price.
      OCR 4.0 ( mistral-ocr-4-0 ) is deprecated. Use OCR 4.1 ( mistral-ocr-4-1 ) instead, at the same price.
      Leanstral 1.5 ( labs-leanstral-1-5 ) is deprecated and retires on September 30, 2026.
    `
    for (const [from, to] of parseMistralSamePrice(changelog)) {
      const row = byId.get(to)
      if (!row || byId.has(from)) continue
      byId.set(from, row)
    }
    const glm = byId.get('zai-glm-5-2')
    expect(glm?.kind === 'tokens' && glm.rates.output_tokens).toBe(0.9 / 1e6)
    expect(byId.get('mistral-ocr-latest')?.kind).toBe('unit')
    expect(byId.get('voxtral-mini-2602')?.kind).toBe('unit')
    expect(byId.has('mistral-ocr-4-0')).toBe(false)
    expect(byId.has('voxtral-mini-realtime-2602')).toBe(false)
    expect(byId.has('labs-leanstral-1-5')).toBe(false)
    expect(byId.has('magistral-medium-latest')).toBe(false)
  })

  it('reads the API ids a model page lists for the slug', () => {
    const html =
      'other "names":["docs","agents"] payload names\\":[\\"mistral-large-2512\\",\\"mistral-large-latest\\"]'
    expect(parseMistralApiIds(html, 'mistral-large-3-25-12')).toEqual([
      'mistral-large-2512',
      'mistral-large-latest',
    ])
  })
})

describe('mistral model page modalities', () => {
  const parse = (...blocks: Array<Array<unknown>>) =>
    parseMistralPageModalities(mistralModelPage(['m-1'], blocks))
  const base = [tip('Text input'), tip('Text output')]

  it('reads the tooltips of the Modalities block', () => {
    expect(
      parse([tip('Image input'), tip('Text input'), tip('Text output')]),
    ).toEqual({ input: ['text', 'image'], output: ['text'] })
    expect(parse([tip('Audio input'), tip('Text output')])).toEqual({
      input: ['audio'],
      output: ['text'],
    })
    // The side is matched whatever its case.
    expect(
      parse([tip('Text Input'), tip('Image input'), tip('Text OUTPUT')]),
    ).toEqual({ input: ['text', 'image'], output: ['text'] })
    // A reasoning marker is not a medium; the page's "Max output" span is
    // outside the block.
    expect(parse([...base, tip('Reasoning output')])).toEqual({
      input: ['text'],
      output: ['text'],
    })
    // A label served as its own lazy row.
    expect(
      parseMistralPageModalities(
        mistralModelPage(
          ['m-1'],
          [
            [
              tip('Text input'),
              [
                '$',
                '$L4f',
                'k',
                {
                  children: [['$', '$L50', null, { asChild: true }], '$Lc0'],
                },
              ],
            ],
          ],
          { c0: ['$', '$L51', null, { children: 'Text output' }] },
        ),
      ),
    ).toEqual({ input: ['text'], output: ['text'] })
    // A tooltip that gains a prop or a key is still a tooltip.
    expect(
      parse([
        ...base,
        tip('Image input', { side: 'top' }),
        [
          '$',
          '$L4f',
          'audio',
          {
            children: [
              ['$', '$L50', null, { asChild: true }],
              ['$', '$L51', 'k1', { children: 'Audio input' }],
            ],
          },
        ],
      ]),
    ).toEqual({ input: ['text', 'image', 'audio'], output: ['text'] })
  })

  it.each([
    ['an unknown medium', tip('Hologram input')],
    ['a two-word medium', tip('Point cloud input')],
    ['a medium with a digit', tip('3D input')],
    ['a hyphenated medium', tip('3D-mesh input')],
    ['a plural', tip('Images input')],
    ['a reworded label', tip('Input: Image')],
    ['a label with no side', tip('Accepts images')],
    ['an empty tooltip', tip('')],
    ['a tooltip that is not text', tip(['$', 'b', null, { children: 'x' }])],
    ['reasoning as an input', tip('Reasoning input')],
  ])('reads nothing when the block holds %s', (_name, extra) => {
    expect(parse([...base, extra])).toBeNull()
  })

  // A tooltip the walk cannot reach must not be dropped and the rest kept.
  const image = tip('Image input')
  const el = (tag: string, props: object) => ['$', tag, null, props]
  const trigger = (asChild: unknown) =>
    el('$L4f', {
      children: [
        el('$L50', asChild === undefined ? {} : { asChild }),
        el('$L51', { children: 'Image input' }),
      ],
    })
  it.each([
    ['a reference with no row', '$Lnope'],
    ['a tooltip in a Suspense', el('$Sreact.suspense', { children: '$Lc1' })],
    ['a tooltip under a `content` prop', el('$L60', { content: image })],
    ['a tooltip under a `fallback` prop', el('div', { fallback: image })],
    ['object-valued children', el('div', { children: { nested: image } })],
    ['a trigger with no asChild', trigger(undefined)],
    ['a trigger with asChild "true"', trigger('true')],
    ['a lone icon', el('svg', { 'aria-label': 'Image input' })],
    ['text', 'Image input'],
  ])('reads nothing when the block holds %s', (_name, extra) => {
    expect(
      parseMistralPageModalities(
        mistralModelPage(['m-1'], [[...base, extra]], { c1: image }),
      ),
    ).toBeNull()
  })

  it('follows a reference to a tooltip, and reads through plain wrappers', () => {
    const full = { input: ['text', 'image'], output: ['text'] }
    for (const extra of ['$Lc1', [[image]], el('div', { children: [image] })]) {
      expect(
        parseMistralPageModalities(
          mistralModelPage(['m-1'], [[...base, extra]], { c1: image }),
        ),
      ).toEqual(full)
    }
    // The arrows between the two sides are not tooltips.
    const arrows = el('div', {
      className: 'flex',
      children: [el('svg', {}), el('svg', {})],
    })
    expect(
      parse([tip('Text input'), image, arrows, tip('Text output')]),
    ).toEqual(full)
  })

  it('reads nothing from one side, no block, or blocks that differ', () => {
    expect(parse([tip('Text input'), tip('Image input')])).toBeNull()
    expect(parse([tip('Text input'), tip('Reasoning output')])).toBeNull()
    expect(parse()).toBeNull()
    expect(parseMistralPageModalities('<h1>Mistral Medium</h1>')).toBeNull()
    // The page renders the block once per layout; both must agree, so a
    // second model's block cannot be merged in.
    expect(parse(base, base)).toEqual({ input: ['text'], output: ['text'] })
    expect(parse(base, [tip('Audio input'), tip('Audio output')])).toBeNull()
    // Tooltips outside a Modalities block are not read.
    expect(
      parseMistralPageModalities(
        `<script>self.__next_f.push([1,${JSON.stringify(
          `1:${JSON.stringify(base)}\n`,
        )}])</script>`,
      ),
    ).toBeNull()
  })

  it('refuses a poll in which no model page states modalities', async () => {
    const original = globalThis.fetch
    globalThis.fetch = ((url: string) => {
      const href = String(url)
      const body = href.endsWith('/pricing')
        ? PAGE
        : href.endsWith('/changelogs')
          ? ''
          : mistralModelPage([href.slice(href.lastIndexOf('/') + 1)], [])
      return Promise.resolve(new Response(body))
    }) as typeof fetch
    try {
      await expect(mistralModelPricing()).rejects.toThrow(
        /mistral model pages: 0 of \d+ state modalities/,
      )
    } finally {
      globalThis.fetch = original
    }
  })

  it('drops an API id two pages state differently', () => {
    const text = { input: ['text'], output: ['text'] }
    const vision = { input: ['text', 'image'], output: ['text'] }
    const byId = indexMistralModalities([
      { slug: 'a-1', ids: ['a-1', 'a-latest'], hash: 'h1', modalities: text },
      { slug: 'a-2', ids: ['a-2', 'a-latest'], hash: 'h2', modalities: vision },
      { slug: 'b-1', ids: ['b-1'], hash: 'h3', modalities: null },
    ])
    expect([...byId.keys()]).toEqual(['a-1', 'a-2'])
    expect(byId.get('a-2')).toEqual({
      modalities: vision,
      url: 'https://docs.mistral.ai/models/a-2',
      hash: 'h2',
    })
  })
})

describe('mistral model page price and max output', () => {
  const widget = {
    type: 'custom',
    free: false,
    input: [
      { type: 'range', price: 0.004, denominator: '/Min' },
      { type: 'flat', price: 0.1, denominator: '/M Tokens' },
    ],
    output: [{ type: 'range', price: 0.4, denominator: '/M Tokens' }],
  }
  const page = (extra: Record<string, unknown>) =>
    mistralModelPage(['voxtral-small-2507'], [[tip('Text input')]], extra)

  it('keeps native OCR annotated-page pricing distinct from ordinary pages', () => {
    // OCR 4.1's source widget names both denominators; numbers here are synthetic.
    const ocr = {
      type: 'custom',
      free: false,
      input: [
        { type: 'flat', price: 7, denominator: '/1000 Pages' },
        { type: 'flat', price: 11, denominator: '/1000 Annotated Pages' },
      ],
      output: [],
    }
    expect(parseMistralPagePrice(page({ a1: ocr }))).toEqual({
      kind: 'unit',
      meters: [
        { param: 'pages', rate: 7 / 1000 },
        { param: 'annotated_pages', rate: 11 / 1000, default: 0 },
      ],
    })
    expect(() =>
      parseMistralPagePrice(
        page({
          a1: {
            ...ocr,
            input: [
              ocr.input[0],
              {
                type: 'flat',
                originalPrice: 11,
                denominator: '/1000 Annotated Pages',
              },
            ],
          },
        }),
      ),
    ).toThrow('unreadable amount')
    expect(() =>
      parseMistralPagePrice(
        page({
          a1: {
            ...ocr,
            input: [
              ocr.input[0],
              { type: 'flat', price: -1, denominator: '/1000 Annotated Pages' },
            ],
          },
        }),
      ),
    ).toThrow('negative amount')
  })

  it('reads mixed units and uses the current widget price', () => {
    expect(parseMistralPagePrice(page({ a1: widget }))).toEqual({
      kind: 'tokens',
      rates: {
        audio_minutes: 0.004,
        input_tokens: 0.1 / 1e6,
        output_tokens: 0.4 / 1e6,
      },
    })
    const card = mistralRateCard(
      parseMistralPagePrice(page({ a1: widget })) ?? {
        kind: 'tokens',
        rates: {},
      },
      {
        url: 'https://docs.mistral.ai/models/voxtral-small-25-07',
        hash: 'c'.repeat(64),
        extractedAt: '2026-10-08T00:00:00.000Z',
      },
    )
    expect(card).not.toBeNull()
    if (!card) return
    expect(
      price(card, {}, { input_tokens: 1_000_000, output_tokens: 1_000_000 }),
    ).toBeCloseTo(0.5, 9)
    expect(
      price(
        card,
        {},
        {
          input_tokens: 1_000_000,
          output_tokens: 1_000_000,
          audio_minutes: 2,
        },
      ),
    ).toBeCloseTo(0.508, 9)
    expect(
      parseMistralPagePrice(
        page({
          a3: {
            type: 'custom',
            free: false,
            input: [
              {
                price: 0.68,
                originalPrice: 1.36,
                denominator: '/M Tokens',
                label: 'Input',
              },
              {
                price: 0.07,
                originalPrice: 0.14,
                denominator: '/M Tokens',
                label: 'Cached input',
              },
            ],
            output: [
              {
                price: 2.09,
                originalPrice: 4.18,
                denominator: '/M Tokens',
                label: 'Output',
              },
            ],
          },
        }),
      ),
    ).toEqual({
      kind: 'tokens',
      rates: {
        input_tokens: 0.68 / 1e6,
        cache_read_tokens: 0.07 / 1e6,
        output_tokens: 2.09 / 1e6,
      },
    })
  })

  it('rejects a missing current widget price rather than using originalPrice', () => {
    expect(() =>
      parseMistralPagePrice(
        page({
          a1: {
            type: 'custom',
            free: false,
            input: [{ originalPrice: 9, denominator: '/M Tokens' }],
            output: [{ price: 4, denominator: '/M Tokens' }],
          },
        }),
      ),
    ).toThrow(/unreadable amount/)
  })

  it('stores no card for a free widget and throws when widgets disagree', () => {
    expect(
      parseMistralPagePrice(
        page({
          a1: { type: 'flat', free: true, price: 0, denominator: '/M Tokens' },
        }),
      ),
    ).toBeNull()
    expect(() =>
      parseMistralPagePrice(
        page({
          a1: widget,
          a2: {
            type: 'custom',
            free: false,
            input: [{ price: 1, denominator: '/M Tokens' }],
            output: [{ price: 2, denominator: '/M Tokens' }],
          },
        }),
      ),
    ).toThrow(/widgets disagree/)
  })

  it('reads the Max output stat as 1024-based tokens', () => {
    const stat = (label: string, value: string) => [
      [
        '$',
        'span',
        null,
        {
          className: 'uppercase',
          children: ['$undefined', label],
        },
      ],
      [
        '$',
        'div',
        null,
        {
          className: 'text-lg font-bold font-mono text-primary-soft',
          children: value,
        },
      ],
    ]
    expect(
      parseMistralPageMaxOutput(page({ aa: stat('Max output', '128k') })),
    ).toBe(128 * 1024)
    // The context stat is not a max-output cap.
    expect(
      parseMistralPageMaxOutput(page({ aa: stat('Context', '1M') })),
    ).toBeNull()
    expect(
      parseMistralPageMaxOutput(
        page({
          aa: stat('Max output', '128k'),
          ab: stat('Max output', '256k'),
        }),
      ),
    ).toBeNull()
  })

  it('matches one index slug and no more', () => {
    const slugs = parseMistralModelIndex(
      '<a href="/models/overview">o</a><a href="/models/voxtral-small-25-07">v</a><a href="/models/leanstral-1-5">l</a><a href="/models/zai-glm-5-2">g</a> /models/page-abc "url":"https://legal.mistral.ai/ai-governance/models/mistral-medium-3" https://docs.mistral.ai/models/zai-glm-5-2',
    )
    const set = new Set(slugs)
    expect(slugs).toEqual([
      'voxtral-small-25-07',
      'leanstral-1-5',
      'zai-glm-5-2',
    ])
    expect(mistralIndexSlugFor('voxtral-small-2507', set)).toBe(
      'voxtral-small-25-07',
    )
    expect(mistralIndexSlugFor('labs-leanstral-1-5', set)).toBe('leanstral-1-5')
    expect(mistralIndexSlugFor('zai-glm-5-2', set)).toBe('zai-glm-5-2')
    expect(mistralIndexSlugFor('mistral-medium-2604', set)).toBeNull()
    expect(mistralIndexSlugFor('magistral-medium-latest', set)).toBeNull()
  })

  it('reads the markdown Pricing line the HTML widget no longer shows', () => {
    expect(
      parseMistralMarkdownPrice(
        '- Pricing: Input $1.5 /M Tokens; Output $7.5 /M Tokens\n',
      ),
    ).toEqual({
      kind: 'tokens',
      rates: { input_tokens: 1.5 / 1e6, output_tokens: 7.5 / 1e6 },
    })
    expect(
      parseMistralMarkdownPrice(
        '- Pricing: Input $0.7 /M Tokens; Cached input $0.07 /M Tokens; Output $2.1 /M Tokens',
      ),
    ).toEqual({
      kind: 'tokens',
      rates: {
        input_tokens: 0.7 / 1e6,
        cache_read_tokens: 0.07 / 1e6,
        output_tokens: 2.1 / 1e6,
      },
    })
    expect(parseMistralMarkdownPrice('- Pricing: Input $0.003 /Min')).toEqual({
      kind: 'unit',
      meters: [{ param: 'audio_minutes', rate: 0.003 }],
    })
    const pages = parseMistralMarkdownPrice(
      '- Pricing: Input $4 /1000 Pages; Input $5 /1000 Annotated Pages',
    )
    expect(pages?.kind).toBe('unit')
    if (pages?.kind !== 'unit') return
    expect(pages.meters.map((meter) => meter.param)).toEqual([
      'pages',
      'annotated_pages',
    ])
    expect(
      parseMistralMarkdownPrice(
        '- Pricing: Free; Input $0 /M Tokens; Output $0 /M Tokens',
      ),
    ).toBeNull()
    // #584: mistral-moderation-26-03 states no side on its free meter.
    expect(
      parseMistralMarkdownPrice('- Pricing: Free; $0 /M Tokens'),
    ).toBeNull()
    expect(() =>
      parseMistralMarkdownPrice('- Pricing: $0.1 /M Tokens'),
    ).toThrow(/unreadable markdown meter/)
    // No `Free`: a side-less $0 could be a placeholder, not a stated price.
    expect(() => parseMistralMarkdownPrice('- Pricing: $0 /M Tokens')).toThrow(
      /unreadable markdown meter/,
    )
    expect(() =>
      parseMistralMarkdownPrice('- Pricing: Free; $0 /request'),
    ).toThrow(/unknown denominator/)
    expect(
      parseMistralMarkdownPrice('# Model\n- Status: Deprecated'),
    ).toBeNull()
    expect(() =>
      parseMistralMarkdownPrice('- Pricing: Input $1 /request'),
    ).toThrow(/unknown denominator/)
  })

  it('pairs one overview API name with one slug and drops a name used twice', () => {
    const slugs = parseMistralApiSlugs(`
| [Medium 3.5](/models/mistral-medium-3-5-26-04) | \`mistral-medium-3-5\` | Deprecated | 256k | x | 2026-10-31 | 2027-04-30 | [Large 4](/models/mistral-large-4-0) |
| [Large 3](/models/mistral-large-3-25-12) | \`mistral-large-2512\` | Deprecated |
| [Seven](/models/mistral-7b-0-3) | \`open-mistral-7b\` | Retired |
| [Seven older](/models/mistral-7b-0-2) | \`open-mistral-7b\` | Retired |
| [Next](/models/mistral-next) |  | Retired |
`)
    expect(slugs.get('mistral-medium-3-5')).toBe('mistral-medium-3-5-26-04')
    expect(slugs.get('mistral-large-2512')).toBe('mistral-large-3-25-12')
    expect(slugs.has('open-mistral-7b')).toBe(false)
    expect(slugs.has('mistral-large-4')).toBe(false)
    expect(() => parseMistralApiSlugs('| no ids |')).toThrow(
      /parsed 0 API slugs/,
    )
  })

  it('prices a dropped row from the model page markdown', async () => {
    const original = globalThis.fetch
    const docs: Record<string, string> = {
      'https://docs.mistral.ai/inference/pricing': `<h2>Flagship models</h2>
<p>Prices /M Tokens</p>
<table>
<tr><td><a href="/models/mistral-small-4-0-26-03">Small</a></td><td>$0.15</td><td>—</td><td>$0.6</td></tr>
</table>`,
      'https://docs.mistral.ai/resources/changelogs': '',
      'https://docs.mistral.ai/models':
        '| [Medium 3.5](/models/mistral-medium-3-5-26-04) | `mistral-medium-3-5` | Deprecated |',
      'https://docs.mistral.ai/models/mistral-small-4-0-26-03':
        mistralModelPage(
          ['mistral-small-2603'],
          [[tip('Text input'), tip('Text output')]],
        ),
      'https://docs.mistral.ai/models/mistral-medium-3-5-26-04':
        mistralModelPage(
          ['mistral-medium-3-5', 'mistral-medium-latest'],
          [[tip('Text input'), tip('Text output')]],
        ),
      'https://docs.mistral.ai/models/mistral-medium-3-5-26-04.md':
        '- Release date: 2026-04-28\n- Pricing: Input $1.5 /M Tokens; Output $7.5 /M Tokens\n',
      [MISTRAL_WEBSEARCH_URL]: MISTRAL_WEBSEARCH_GUIDE,
    }
    globalThis.fetch = ((url: string) => {
      const body = docs[String(url)]
      return Promise.resolve(
        body === undefined
          ? new Response('missing', { status: 404 })
          : new Response(body),
      )
    }) as typeof fetch
    try {
      const lookup = await mistralModelPricing(undefined, [
        'mistral-small-2603',
        'mistral-medium-3-5',
        'mistral-medium-latest',
        'mistral-medium',
      ])
      const medium = lookup('mistral-medium-3-5')
      const card = medium.pricing
      if (!card) throw new Error('expected a medium card')
      expect(
        price(
          card as RateCard,
          {},
          {
            input_tokens: 1_000_000,
            output_tokens: 1_000_000,
          },
        ),
      ).toBeCloseTo(9, 6)
      expect(medium.factSources?.pricing).toMatchObject({
        sourceUrl: 'https://docs.mistral.ai/models/mistral-medium-3-5-26-04.md',
      })
      expect(lookup('mistral-medium-latest').pricing).toEqual(card)
      expect(lookup.seen.has('mistral-medium-3-5')).toBe(true)
      expect(lookup.seen.has('mistral-medium-latest')).toBe(true)
      // A listing alias the page does not name stays out of `seen`.
      expect(lookup.seen.has('mistral-medium')).toBe(false)
      expect(lookup('mistral-small-2603').factSources?.pricing?.sourceUrl).toBe(
        'https://docs.mistral.ai/inference/pricing',
      )
    } finally {
      globalThis.fetch = original
    }
  })

  it('keeps the card when the markdown twin 404s and clears a page that states no price', async () => {
    const original = globalThis.fetch
    const docs: Record<string, string> = {
      'https://docs.mistral.ai/inference/pricing': `<h2>Flagship models</h2>
<p>Prices /M Tokens</p>
<table>
<tr><td><a href="/models/mistral-small-4-0-26-03">Small</a></td><td>$0.15</td><td>—</td><td>$0.6</td></tr>
</table>`,
      'https://docs.mistral.ai/resources/changelogs': '',
      'https://docs.mistral.ai/models': `| [TTS](/models/voxtral-tts-26-03) | \`voxtral-mini-tts-2603\` | Deprecated |
| [Leanstral](/models/leanstral-1-5) | \`labs-leanstral-1-5\` | Deprecated |`,
      'https://docs.mistral.ai/models/mistral-small-4-0-26-03':
        mistralModelPage(
          ['mistral-small-2603'],
          [[tip('Text input'), tip('Text output')]],
        ),
      'https://docs.mistral.ai/models/voxtral-tts-26-03': mistralModelPage(
        ['voxtral-mini-tts-2603'],
        [[tip('Text input'), tip('Text output')]],
      ),
      'https://docs.mistral.ai/models/leanstral-1-5': mistralModelPage(
        ['labs-leanstral-1-5'],
        [[tip('Text input'), tip('Text output')]],
      ),
      'https://docs.mistral.ai/models/leanstral-1-5.md':
        '- Release date: 2026-06-30\n- Pricing: Free; Input $0 /M Tokens; Output $0 /M Tokens\n',
      [MISTRAL_WEBSEARCH_URL]: MISTRAL_WEBSEARCH_GUIDE,
    }
    globalThis.fetch = ((url: string) => {
      const body = docs[String(url)]
      return Promise.resolve(
        body === undefined
          ? new Response('missing', { status: 404 })
          : new Response(body),
      )
    }) as typeof fetch
    try {
      const lookup = await mistralModelPricing(undefined, [
        'mistral-small-2603',
        'voxtral-mini-tts-2603',
        'labs-leanstral-1-5',
      ])
      expect(lookup.seen.has('voxtral-mini-tts-2603')).toBe(false)
      expect(lookup('voxtral-mini-tts-2603').pricing).toBeUndefined()
      // The 404 twin is unread for the release date too (#708).
      expect(lookup('voxtral-mini-tts-2603').absent).toEqual({
        pricing: 'unavailable',
        releasedAt: 'unavailable',
      })
      expect(lookup('voxtral-mini-tts-2603').modalities).toEqual({
        input: ['text'],
        output: ['text'],
      })
      expect(lookup.seen.has('labs-leanstral-1-5')).toBe(true)
      expect(lookup('labs-leanstral-1-5').pricing).toBeUndefined()
      expect(lookup('labs-leanstral-1-5').absent).toBeUndefined()
    } finally {
      globalThis.fetch = original
    }
  })
})

describe('voxtral small page gone (#787)', () => {
  const overview = `| [Small](/models/mistral-small-4-0-26-03) | \`mistral-small-2603\` | GA | 256k | text |
| [Voxtral Small Transcribe 3](/models/voxtral-small-transcribe-3-0) | \`voxtral-small-transcribe-3-0\` | Preview | 32k | text |

## Deprecated and retired models

| Model | API name | Status | Context | Summary | Deprecation | Retirement | Replacement |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [Pixtral](/models/pixtral-large) | \`pixtral-12b-2409\` | Deprecated | 128k | x | 2025-12-02 | 2025-12-31 | [Small](/models/mistral-small-4-0-26-03) |
`

  it('keeps the id unread when every candidate page 404s and does not take the successor price', async () => {
    const original = globalThis.fetch
    const docs: Record<string, string> = {
      'https://docs.mistral.ai/inference/pricing': `<h2>Flagship models</h2>
<p>Prices /M Tokens</p>
<table>
<tr><td><a href="/models/mistral-small-4-0-26-03">Small</a></td><td>$0.15</td><td>—</td><td>$0.6</td></tr>
</table>
<h2>Audio models</h2>
<p>Prices as marked</p>
<table>
<tr><td><a href="/models/voxtral-small-transcribe-3-0">Voxtral 3</a></td><td>$0.004 /Min</td><td>—</td><td>—</td></tr>
</table>`,
      'https://docs.mistral.ai/resources/changelogs': '',
      'https://docs.mistral.ai/models': overview,
      'https://docs.mistral.ai/models/voxtral-small-transcribe-3-0':
        mistralModelPage(
          ['voxtral-small-transcribe-3-0', 'voxtral-small-transcribe-latest'],
          [[tip('Audio input'), tip('Text output')]],
        ),
      'https://docs.mistral.ai/models/voxtral-small-transcribe-3-0.md':
        '- Release date: 2026-11-18\n',
      'https://docs.mistral.ai/models/mistral-small-4-0-26-03':
        mistralModelPage(
          ['mistral-small-2603'],
          [[tip('Text input'), tip('Text output')]],
        ),
      'https://docs.mistral.ai/models/mistral-small-4-0-26-03.md':
        '- Release date: 2026-03-16\n',
      [MISTRAL_WEBSEARCH_URL]: MISTRAL_WEBSEARCH_GUIDE,
    }
    globalThis.fetch = ((url: string) => {
      const body = docs[String(url)]
      return Promise.resolve(
        body === undefined
          ? new Response('missing', { status: 404 })
          : new Response(body),
      )
    }) as typeof fetch
    try {
      const lookup = await mistralModelPricing(
        undefined,
        ['voxtral-small-2507', 'voxtral-small-transcribe-3-0'],
        undefined,
        ['voxtral-small-2507'],
      )
      const successor = lookup('voxtral-small-transcribe-3-0')
      expect(successor.pricing).toBeTruthy()
      expect(
        price(successor.pricing as RateCard, {}, { audio_minutes: 1 }),
      ).toBeCloseTo(0.004, 6)
      const old = lookup('voxtral-small-2507')
      expect(old.pricing).toBeUndefined()
      expect(old.absent).toEqual({ pricing: 'unavailable' })
      expect(lookup.seen.has('voxtral-small-2507')).toBe(false)
      expect(old.pricing).not.toEqual(successor.pricing)
    } finally {
      globalThis.fetch = original
    }
  })

  it('reads a candidate page that is still published', async () => {
    const original = globalThis.fetch
    const docs: Record<string, string> = {
      'https://docs.mistral.ai/inference/pricing': `<h2>Flagship models</h2>
<p>Prices /M Tokens</p>
<table>
<tr><td><a href="/models/mistral-small-4-0-26-03">Small</a></td><td>$0.15</td><td>—</td><td>$0.6</td></tr>
</table>`,
      'https://docs.mistral.ai/resources/changelogs': '',
      'https://docs.mistral.ai/models': overview,
      'https://docs.mistral.ai/models/mistral-small-4-0-26-03':
        mistralModelPage(
          ['mistral-small-2603'],
          [[tip('Text input'), tip('Text output')]],
        ),
      'https://docs.mistral.ai/models/mistral-small-4-0-26-03.md':
        '- Release date: 2026-03-16\n',
      'https://docs.mistral.ai/models/voxtral-small-25-07': mistralModelPage(
        ['voxtral-small-2507', 'voxtral-small-latest'],
        [[tip('Audio input'), tip('Text output')]],
      ),
      'https://docs.mistral.ai/models/voxtral-small-25-07.md':
        '- Release date: 2025-07-16\n- Pricing: Input $0.001 /Min\n',
      [MISTRAL_WEBSEARCH_URL]: MISTRAL_WEBSEARCH_GUIDE,
    }
    globalThis.fetch = ((url: string) => {
      const body = docs[String(url)]
      return Promise.resolve(
        body === undefined
          ? new Response('missing', { status: 404 })
          : new Response(body),
      )
    }) as typeof fetch
    try {
      const lookup = await mistralModelPricing(
        undefined,
        ['voxtral-small-2507'],
        undefined,
        ['voxtral-small-2507'],
      )
      expect(
        price(
          lookup('voxtral-small-2507').pricing as RateCard,
          {},
          {
            audio_minutes: 1,
          },
        ),
      ).toBeCloseTo(0.001, 6)
      expect(lookup('voxtral-small-2507').absent?.pricing).toBeUndefined()
      expect(lookup.seen.has('voxtral-small-2507')).toBe(true)
      expect(lookup.seen.has('voxtral-small-latest')).toBe(true)
    } finally {
      globalThis.fetch = original
    }
  })
})

describe('mistral alias facts', () => {
  it('copies one agreed fact onto mutual aliases and skips a conflict', () => {
    const source = {
      derivation: 'docs-derived' as const,
      sourceUrl: 'https://docs.mistral.ai/models/mistral-small-4-0-26-03',
    }
    const models = [
      {
        rawId: 'mistral-small-latest',
        modalities: { input: ['text'], output: ['text'] },
        maxOutput: 131072,
        factSources: { modalities: source, maxOutput: source },
      },
      { rawId: 'mistral-vibe-cli-fast' },
      {
        rawId: 'left',
        pricing: { price: 1 },
      },
      {
        rawId: 'right',
        pricing: { price: 2 },
      },
      { rawId: 'neither' },
    ]
    copyMistralAliasFacts(
      models,
      new Map([
        ['mistral-small-latest', ['mistral-vibe-cli-fast']],
        ['mistral-vibe-cli-fast', ['mistral-small-latest']],
        ['left', ['right', 'neither']],
        ['right', ['left']],
        ['neither', ['left']],
      ]),
    )
    expect(models[1]).toMatchObject({
      modalities: { input: ['text'], output: ['text'] },
      maxOutput: 131072,
      factSources: { modalities: source, maxOutput: source },
    })
    expect(models[4]?.pricing).toBeUndefined()
  })

  it('copies the listing name when the alias group disagrees', () => {
    const mediumSource = {
      derivation: 'docs-derived' as const,
      sourceUrl: 'https://docs.mistral.ai/models/mistral-medium-3-5-26-04',
      path: 'Pricing',
    }
    const magistralSource = {
      derivation: 'docs-derived' as const,
      sourceUrl: 'https://docs.mistral.ai/models/magistral-medium-1-2-25-09',
      path: 'Pricing',
    }
    const medium = { price: 1.5 }
    const magistral = { price: 2 }
    const models = [
      {
        rawId: 'mistral-medium-latest',
        pricing: medium,
        factSources: { pricing: mediumSource },
      },
      {
        rawId: 'magistral-medium-latest',
        pricing: magistral,
        factSources: { pricing: magistralSource },
      },
      { rawId: 'mistral-medium-2604' },
      { rawId: 'mistral-vibe-cli-latest' },
      { rawId: 'display-name' },
    ]
    const group = [
      'mistral-medium-latest',
      'magistral-medium-latest',
      'mistral-medium-2604',
      'mistral-vibe-cli-latest',
      'display-name',
    ]
    copyMistralAliasFacts(
      models,
      new Map(group.map((id) => [id, group.filter((other) => other !== id)])),
      new Map([
        ['mistral-medium-2604', 'mistral-medium-latest'],
        ['mistral-vibe-cli-latest', 'mistral-medium-latest'],
        ['magistral-medium-latest', 'mistral-medium-latest'],
        ['display-name', 'Mistral Medium'],
      ]),
    )
    expect(models[0]?.pricing).toEqual(medium)
    expect(models[1]?.pricing).toEqual(magistral)
    expect(models[2]).toMatchObject({
      pricing: medium,
      factSources: { pricing: mediumSource },
    })
    expect(models[3]?.pricing).toEqual(medium)
    expect(models[4]?.pricing).toBeUndefined()
  })

  it('copies an agreed source-silent serverTools entry onto aliases with none (#707)', () => {
    const silent = {
      derivation: 'source-silent' as const,
      sourceUrl: 'https://docs.mistral.ai/models/zai-glm-5-3',
    }
    const models = [
      {
        rawId: 'zai-glm-5-3',
        factSources: { serverTools: silent },
      },
      { rawId: 'glm-5-latest' },
      { rawId: 'glm-5-latest-short' },
      {
        rawId: 'has-tools',
        serverTools: ['web_search'],
      },
      { rawId: 'tool-alias' },
    ]
    copyMistralAliasFacts(
      models,
      new Map([
        ['zai-glm-5-3', ['glm-5-latest', 'glm-5-latest-short']],
        ['glm-5-latest', ['zai-glm-5-3', 'glm-5-latest-short']],
        ['glm-5-latest-short', ['zai-glm-5-3', 'glm-5-latest']],
        ['has-tools', ['tool-alias']],
        ['tool-alias', ['has-tools']],
      ]),
    )
    expect(models[1]?.serverTools).toBeUndefined()
    expect(models[1]?.factSources?.serverTools).toEqual(silent)
    expect(models[2]?.factSources?.serverTools).toEqual(silent)
    // A member that lists tools keeps the array copy. Silence is not added.
    expect(models[4]?.serverTools).toEqual(['web_search'])
    expect(models[4]?.factSources?.serverTools).toBeUndefined()
  })

  it('copies a tool statement from an unlisted alias page (#707)', () => {
    const silent = {
      derivation: 'source-silent' as const,
      sourceUrl: 'https://docs.mistral.ai/models/codestral-25-08',
    }
    const models = [
      { rawId: 'mistral-code-latest' },
      { rawId: 'already', factSources: { serverTools: silent } },
    ]
    copyMistralUnlistedAliasTools(
      models,
      new Map([
        ['mistral-code-latest', ['codestral-2508']],
        ['already', ['codestral-2508']],
      ]),
      (rawId) =>
        rawId === 'codestral-2508'
          ? { factSources: { serverTools: silent } }
          : {},
    )
    expect(models[0]?.factSources?.serverTools).toEqual(silent)
    expect(models[1]?.factSources?.serverTools).toEqual(silent)
  })
})

describe('usdExpr', () => {
  it('throws rather than compose a non-USD card and drop its currency', async () => {
    const { compileTokenCard } = await import('@modelschemas/rate-card')
    const { usdExpr } = await import('./mistral-pricing.ts')
    const source = {
      url: 'https://example.test/pricing',
      hash: 'a'.repeat(64),
      extractedAt: '2026-10-07T00:00:00Z',
    }
    const usd = compileTokenCard({ input_tokens: 1e-6 }, [], source)
    const yuan = compileTokenCard({ input_tokens: 1e-6 }, [], source, {
      currency: 'CNY',
    })
    if (!usd || !yuan) throw new Error('did not compile')
    expect(usdExpr(usd)).toBe(usd.price)
    expect(() => usdExpr(yuan)).toThrow('cannot extend a CNY card')
  })
})

describe('mistral model page features', () => {
  // The live shape (2026-10-22): a "Features" heading, then a grid of
  // `div`s keyed by feature id; later ones arrive as lazy rows.
  const feature = (id: string, disabled: unknown = '$undefined') => [
    '$',
    'div',
    id,
    { className: 'flex flex-col', 'aria-disabled': disabled, children: [] },
  ]
  const page = (
    grid: Array<unknown>,
    extra: Record<string, unknown> = {},
    ids: Array<string> = ['m-1'],
  ) =>
    mistralModelPage(ids, [[tip('Text input'), tip('Text output')]], {
      f: [
        '$',
        '$L5b',
        null,
        {
          children: [
            [
              '$',
              '$L1c',
              null,
              { children: ['$', '$L1d', null, { children: 'Features' }] },
            ],
            ['$', 'div', null, { className: 'grid', children: grid }],
          ],
        },
      ],
      ...extra,
    })

  it('makes a read page whose Features name no conversations tools source-silent (#707)', async () => {
    const original = globalThis.fetch
    const small = 'https://docs.mistral.ai/models/mistral-small-4-0-26-03'
    const docs: Record<string, string> = {
      'https://docs.mistral.ai/inference/pricing': `<h2>Flagship models</h2>
<p>Prices /M Tokens</p>
<table>
<tr><td><a href="/models/mistral-small-4-0-26-03">Small</a></td><td>$0.15</td><td>—</td><td>$0.6</td></tr>
</table>`,
      'https://docs.mistral.ai/resources/changelogs': '',
      'https://docs.mistral.ai/models': '',
      [small]: page([feature('function-calling')], {}, ['mistral-small-2603']),
      [`${small}.md`]: '- Release date: 2026-03-16\n',
      [MISTRAL_WEBSEARCH_URL]: MISTRAL_WEBSEARCH_GUIDE,
    }
    globalThis.fetch = ((url: string) => {
      const body = docs[String(url)]
      return Promise.resolve(
        body === undefined
          ? new Response('missing', { status: 404 })
          : new Response(body),
      )
    }) as typeof fetch
    try {
      const lookup = await mistralModelPricing(undefined, [
        'mistral-small-2603',
      ])
      const row = lookup('mistral-small-2603')
      expect(row.serverTools).toBeUndefined()
      expect(row.factSources?.serverTools).toEqual({
        derivation: 'source-silent',
        sourceUrl: small,
      })
    } finally {
      globalThis.fetch = original
    }
  })

  it('reads feature ids, lazy rows followed', () => {
    const html = page([feature('function-calling'), '$Lf2'], {
      f2: feature('document-qna'),
    })
    expect(parseMistralPageFeatures(html)).toEqual([
      'function-calling',
      'document-qna',
    ])
  })

  it('throws on a grid it cannot fully read or grids that disagree', () => {
    expect(() =>
      parseMistralPageFeatures(page([feature('x'), '$Lmissing'])),
    ).toThrow('Features grid')
    expect(() => parseMistralPageFeatures(page([feature('x', true)]))).toThrow(
      'Features grid',
    )
    const twice = page([feature('x')], {
      ab: [
        '$',
        'div',
        null,
        {
          children: [
            [
              '$',
              '$L1c',
              null,
              { children: ['$', '$L1d', null, { children: 'Features' }] },
            ],
            ['$', 'div', null, { children: [feature('y')] }],
          ],
        },
      ],
    })
    expect(() => parseMistralPageFeatures(twice)).toThrow('Features grid')
  })

  it('reads nothing from a page with no Features grid', () => {
    expect(parseMistralPageFeatures('<h1>no payload</h1>')).toBeNull()
  })

  it('adds file input only for document-qna on stated modalities', () => {
    const text = { input: ['text', 'image'], output: ['text'] }
    expect(withDocumentInput(text, ['document-qna'])).toEqual({
      input: ['text', 'image', 'file'],
      output: ['text'],
    })
    expect(withDocumentInput(text, ['function-calling'])).toBe(text)
    expect(withDocumentInput(text, null)).toBe(text)
    expect(withDocumentInput(null, ['document-qna'])).toBeNull()
  })
})

describe('mistral web search tools', () => {
  it('reads the guide ids, or throws without its any-model statement', () => {
    expect(parseMistralWebSearchTools(MISTRAL_WEBSEARCH_GUIDE)).toEqual([
      'web_search',
      'web_search_premium',
    ])
    expect(() =>
      parseMistralWebSearchTools(
        MISTRAL_WEBSEARCH_GUIDE.replace('any of our models', 'some models'),
      ),
    ).toThrow('no any-model statement')
    expect(() =>
      parseMistralWebSearchTools(
        MISTRAL_WEBSEARCH_GUIDE.replace('There are two versions:', 'Versions'),
      ),
    ).toThrow('names no tool id')
  })

  it('reads the rendered guide and ignores later schema bullets', () => {
    const html = `<!DOCTYPE html><html><main>
<p>Our built-in <a href="/studio/agents/agent-tools#built-in-tools">tool</a> for websearch allows any of our models to access the web at any point.</p>
<p>There are two versions:</p>
<ul>
<li><code>web_search</code>: A simple web search tool.</li>
<li><code>web_search_premium</code>: A more complex web search tool.</li>
</ul>
<p><code>web_search</code> and <code>web_search_premium</code> work with the <a href="/studio/connectors/conversations">Conversations API</a> (<code>/v1/conversations</code>).</p>
<h2>Response</h2>
<ul>
<li><code>name</code>: The name of the tool.</li>
<li><code>type</code>: The type of entry.</li>
</ul>
</main></html>`
    expect(parseMistralWebSearchTools(html)).toEqual([
      'web_search',
      'web_search_premium',
    ])
  })

  it('gives them only to a page that lists agents-conversations', () => {
    const tools = ['web_search', 'web_search_premium']
    expect(mistralConversationTools(['agents-conversations'], tools)).toEqual(
      tools,
    )
    expect(mistralConversationTools(['chat-completions'], tools)).toEqual([])
    expect(mistralConversationTools(null, tools)).toEqual([])
  })
})

/** RSC payload holding catalog records, the shape of the live overview. */
function catalogHtml(models: Array<unknown>): string {
  const stream = `1:${JSON.stringify(models)}\n`
  return `<html><script>self.__next_f.push([1,${JSON.stringify(stream)}])</script></html>`
}

function catalogModel(
  overrides: Record<string, unknown> = {},
): MistralCatalogModel {
  return {
    slug: 'mistral-large-4-0',
    status: 'ga',
    modelIds: ['mistral-large-4', 'mistral-large-4-0'],
    family: false,
    shortDescription: 'Flagship.',
    deprecatedAt: null,
    retiredAt: null,
    replacedBy: null,
    replacementIds: null,
    inputs: ['text'],
    outputs: ['text'],
    features: ['function-calling'],
    maxOutputTokens: 128000,
    releasedAt: '2026-10-05T12:00:00.000Z',
    pricing: [
      { direction: 'input', label: 'Input', unit: '/M Tokens', priceUsd: 0.7 },
      {
        direction: 'input',
        label: 'Cached input',
        unit: '/M Tokens',
        priceUsd: 0.07,
      },
      {
        direction: 'output',
        label: 'Output',
        unit: '/M Tokens',
        priceUsd: 2.1,
      },
    ],
    isFree: false,
    tags: [],
    thirdParty: false,
    ...overrides,
  } as MistralCatalogModel
}

describe('mistral catalog records', () => {
  it('maps each API id to one slug and drops an id used twice', () => {
    const html = catalogHtml([
      catalogModel({ slug: 'left', modelIds: ['one', 'shared'] }),
      catalogModel({ slug: 'right', modelIds: ['shared', 'two'] }),
    ])
    const slugs = parseMistralApiSlugs(html)
    expect(slugs.get('one')).toBe('left')
    expect(slugs.get('two')).toBe('right')
    expect(slugs.has('shared')).toBe(false)
    expect(() =>
      parseMistralApiSlugs(catalogHtml([{ slug: 'not-a-record' }])),
    ).toThrow(/parsed 0 API slugs/)
    expect(() =>
      parseMistralCatalog(
        catalogHtml([
          catalogModel(),
          catalogModel({ shortDescription: 'A different copy.' }),
        ]),
      ),
    ).toThrow(/models disagree/)
  })

  it('throws on a status or date it cannot read', () => {
    expect(() =>
      parseMistralCatalog(catalogHtml([catalogModel({ status: 'gone' })])),
    ).toThrow(/status/)
    expect(() =>
      parseMistralCatalog(catalogHtml([catalogModel({ releasedAt: 'soon' })])),
    ).toThrow(/releasedAt/)
  })

  it('names a third-party maker and lists every API id', () => {
    const { makers, named } = parseMistralMakers(
      catalogHtml([
        catalogModel({
          slug: 'zai-glm-5-3',
          modelIds: ['zai-glm-5-3', 'zai-glm-latest'],
          shortDescription: 'A third-party model from Z.ai.',
        }),
        catalogModel(),
      ]),
    )
    expect(makers.get('zai-glm-5-3')).toBe('Z.ai')
    expect(makers.get('zai-glm-latest')).toBe('Z.ai')
    expect(named.has('mistral-large-4')).toBe(true)
    expect(makers.has('mistral-large-4')).toBe(false)
    expect(
      parseMistralCatalog(
        catalogHtml([catalogModel({ shortDescription: null })]),
      )[0]?.shortDescription,
    ).toBe('')
  })

  it('marks a third-party record whose Summary names no maker (GLM-5.4, 2026-12-04)', () => {
    const { makers, named, thirdParty } = parseMistralMakers(
      catalogHtml([
        catalogModel({
          slug: 'zai-glm-5-4',
          modelIds: ['zai-glm-5-4'],
          shortDescription: null,
          tags: ['third-party'],
        }),
        catalogModel({
          slug: 'zai-glm-5-3',
          modelIds: ['zai-glm-5-3'],
          shortDescription: 'A third-party model from Z.ai.',
          tags: ['third-party'],
        }),
        catalogModel({ tags: [] }),
      ]),
    )
    expect([...thirdParty]).toEqual(['zai-glm-5-4'])
    expect(named.has('zai-glm-5-4')).toBe(true)
    expect(makers.has('zai-glm-5-4')).toBe(false)
    expect(makers.get('zai-glm-5-3')).toBe('Z.ai')
    // No `tags`: the field moved. Not read as Mistral's own model.
    expect(() =>
      parseMistralMakers(catalogHtml([catalogModel({ tags: undefined })])),
    ).toThrow(/mistral-large-4-0: tags/)
  })

  it('reads the cached meter the payload names by direction (2026-12-01)', () => {
    const cached = (label: string, direction = 'inputCached') =>
      mistralCatalogPrice(
        parseMistralCatalog(
          catalogHtml([
            catalogModel({
              pricing: [
                {
                  direction: 'input',
                  label: 'Input',
                  unit: '/M Tokens',
                  priceUsd: 1.4,
                },
                { direction, label, unit: '/M Tokens', priceUsd: 0.14 },
                {
                  direction: 'output',
                  label: 'Output',
                  unit: '/M Tokens',
                  priceUsd: 4.4,
                },
              ],
            }),
          ]),
        )[0] as MistralCatalogModel,
      )
    const card = {
      kind: 'tokens',
      rates: {
        input_tokens: 1.4 / 1e6,
        cache_read_tokens: 0.14 / 1e6,
        output_tokens: 4.4 / 1e6,
      },
    }
    expect(cached('Cached input')).toEqual(card)
    expect(cached('Cached')).toEqual(card)
    expect(() => cached('Input')).toThrow(/disagrees with inputCached/)
    expect(() => cached('Cached', 'input')).toThrow(/unknown label/)
    expect(() => cached('Cached input', 'outputCached')).toThrow(/pricing row/)
  })

  it('reads modalities, a token card, and a unit written inside the label', () => {
    const ocr = catalogModel({
      slug: 'ocr-4-1',
      inputs: ['image', 'document'],
      outputs: ['reasoning', 'text'],
      features: ['ocr', 'document-qna'],
    })
    expect(mistralCatalogModalities(ocr)).toEqual({
      input: ['image', 'file'],
      output: ['text'],
    })
    expect(
      mistralCatalogModalities(
        catalogModel({ inputs: ['timeseries'], outputs: ['text'] }),
      ),
    ).toBeNull()
    expect(mistralCatalogPrice(ocr)).toEqual({
      kind: 'tokens',
      rates: {
        input_tokens: 0.7 / 1e6,
        cache_read_tokens: 0.07 / 1e6,
        output_tokens: 2.1 / 1e6,
      },
    })
    expect(
      mistralCatalogPrice(
        catalogModel({
          pricing: [
            {
              direction: 'input',
              label: 'Input',
              unit: '/M Tokens',
              priceUsd: 0.7,
            },
            {
              direction: 'inputCached',
              label: 'Cached',
              unit: '/M Tokens',
              priceUsd: 0.14,
            },
            {
              direction: 'output',
              label: 'Output',
              unit: '/M Tokens',
              priceUsd: 2,
            },
          ],
        }),
      ),
    ).toEqual({
      kind: 'tokens',
      rates: {
        input_tokens: 0.7 / 1e6,
        cache_read_tokens: 0.14 / 1e6,
        output_tokens: 2 / 1e6,
      },
    })
    expect(() =>
      mistralCatalogPrice(
        catalogModel({
          pricing: [
            {
              direction: 'inputCached',
              label: 'Input',
              unit: '/M Tokens',
              priceUsd: 0.14,
            },
          ],
        }),
      ),
    ).toThrow(/disagrees/)
    expect(
      mistralCatalogPrice(
        catalogModel({
          pricing: [
            {
              direction: 'input',
              label: 'Output (/M tokens)',
              unit: null,
              priceUsd: 3,
            },
          ],
        }),
      ),
    ).toEqual({ kind: 'tokens', rates: { output_tokens: 3 / 1e6 } })
    expect(
      mistralCatalogPrice(
        catalogModel({
          isFree: true,
          pricing: [
            {
              direction: 'input',
              label: 'Input',
              unit: '/M Tokens',
              priceUsd: 0,
            },
            {
              direction: 'output',
              label: 'Output',
              unit: '/M Tokens',
              priceUsd: 0,
            },
          ],
        }),
      ),
    ).toBeNull()
    expect(() =>
      mistralCatalogPrice(
        catalogModel({
          isFree: true,
          pricing: [
            {
              direction: 'input',
              label: 'Input',
              unit: '/M Tokens',
              priceUsd: 1,
            },
          ],
        }),
      ),
    ).toThrow(/positive price/)
  })

  it('reads the matching page and throws when the catalog names another slug', () => {
    const html = catalogHtml([catalogModel()])
    expect(parseMistralApiIds(html, 'mistral-large-4-0')).toEqual([
      'mistral-large-4',
      'mistral-large-4-0',
    ])
    expect(mistralPageCatalog(html, 'mistral-large-4-0')?.maxOutputTokens).toBe(
      128000,
    )
    expect(() => mistralPageCatalog(html, 'other-page')).toThrow(
      /catalog names 0 matching models/,
    )
    expect(parseMistralCatalog('<html>no payload</html>')).toEqual([])
  })

  it('reads a model page whose replacement is only a relation id', () => {
    const page = catalogHtml([
      catalogModel({
        slug: 'mistral-medium-3-5-26-04',
        modelIds: ['mistral-medium-3-5', 'mistral-medium-latest'],
        replacedBy: 100,
      }),
    ])
    const own = mistralPageCatalog(page, 'mistral-medium-3-5-26-04')
    expect(own?.modelIds).toEqual([
      'mistral-medium-3-5',
      'mistral-medium-latest',
    ])
    expect(own?.replacementIds).toBeNull()
    expect(() => parseMistralCatalog(page)).toThrow(/no API name/)
    const resolved = catalogHtml([
      catalogModel({
        slug: 'mistral-medium-3-5-26-04',
        modelIds: ['mistral-medium-3-5'],
        replacedBy: 100,
      }),
      catalogModel({
        id: 100,
        slug: 'mistral-large-4-0',
        modelIds: ['mistral-large-4', 'mistral-large-4-0'],
        replacedBy: null,
      }),
    ])
    expect(
      mistralPageCatalog(resolved, 'mistral-medium-3-5-26-04')?.replacementIds,
    ).toEqual(['mistral-large-4', 'mistral-large-4-0'])
  })

  it('prices a dropped row from the catalog and does not fetch the markdown twin', async () => {
    const medium = catalogModel({
      slug: 'mistral-medium-3-5-26-04',
      modelIds: ['mistral-medium-3-5', 'mistral-medium-latest'],
      inputs: ['text'],
      outputs: ['text'],
      features: ['document-qna'],
      maxOutputTokens: null,
      releasedAt: '2026-04-28T12:00:00.000Z',
      pricing: [
        {
          direction: 'input',
          label: 'Input',
          unit: '/M Tokens',
          priceUsd: 1.5,
        },
        {
          direction: 'output',
          label: 'Output',
          unit: '/M Tokens',
          priceUsd: 7.5,
        },
      ],
    })
    const original = globalThis.fetch
    const calls: Array<string> = []
    const docs: Record<string, string> = {
      'https://docs.mistral.ai/inference/pricing': `<h2>Flagship models</h2>
<p>Prices /M Tokens</p>
<table>
<tr><td><a href="/models/mistral-small-4-0-26-03">Small</a></td><td>$0.15</td><td>—</td><td>$0.6</td></tr>
</table>`,
      'https://docs.mistral.ai/resources/changelogs': '',
      'https://docs.mistral.ai/models': catalogHtml([medium]),
      'https://docs.mistral.ai/models/mistral-small-4-0-26-03':
        mistralModelPage(
          ['mistral-small-2603'],
          [[tip('Text input'), tip('Text output')]],
        ),
      'https://docs.mistral.ai/models/mistral-small-4-0-26-03.md':
        '- Release date: 2026-03-16\n',
      'https://docs.mistral.ai/models/mistral-medium-3-5-26-04': catalogHtml([
        medium,
      ]),
      [MISTRAL_WEBSEARCH_URL]: MISTRAL_WEBSEARCH_GUIDE,
    }
    globalThis.fetch = ((url: string) => {
      const href = String(url)
      calls.push(href)
      const body = docs[href]
      return Promise.resolve(
        body === undefined
          ? new Response('missing', { status: 404 })
          : new Response(body),
      )
    }) as typeof fetch
    try {
      const lookup = await mistralModelPricing(undefined, [
        'mistral-small-2603',
        'mistral-medium-3-5',
        'mistral-medium-latest',
      ])
      const row = lookup('mistral-medium-3-5')
      const card = row.pricing
      if (!card) throw new Error('expected a medium card')
      expect(
        price(
          card as RateCard,
          {},
          { input_tokens: 1_000_000, output_tokens: 1_000_000 },
        ),
      ).toBeCloseTo(9, 6)
      expect(row.factSources?.pricing).toMatchObject({
        sourceUrl: 'https://docs.mistral.ai/models/mistral-medium-3-5-26-04',
      })
      expect(row.releasedAt).toBe(Date.parse('2026-04-28T12:00:00.000Z') / 1000)
      expect(row.factSources?.releasedAt).toMatchObject({
        sourceUrl: 'https://docs.mistral.ai/models/mistral-medium-3-5-26-04',
        path: 'Release date',
      })
      expect(row.modalities).toEqual({
        input: ['text', 'file'],
        output: ['text'],
      })
      expect(lookup('mistral-medium-latest').pricing).toEqual(card)
      expect(lookup.seen.has('mistral-medium-3-5')).toBe(true)
      expect(
        calls.some((href) => href.endsWith('mistral-medium-3-5-26-04.md')),
      ).toBe(false)
    } finally {
      globalThis.fetch = original
    }
  })

  it('reads a priced family page as naming no API id (#820)', async () => {
    const version = catalogModel({
      slug: 'magistral-small-1-2-25-09',
      modelIds: ['magistral-small-2509', 'magistral-small-latest'],
      pricing: [
        { direction: 'input', label: 'Input', unit: '/M Tokens', priceUsd: 2 },
      ],
    })
    // The live family record, 2026-12-07: no summary, no ids, a price.
    const family = {
      slug: 'magistral-small',
      modelIds: [],
      shortDescription: null,
      inputs: [],
      outputs: [],
      features: [],
      maxOutputTokens: null,
      releasedAt: null,
      pricing: [
        {
          direction: 'input',
          label: 'Input (/M tokens)',
          unit: null,
          priceUsd: 0.5,
        },
      ],
    }
    const original = globalThis.fetch
    const docs: Record<string, string> = {
      'https://docs.mistral.ai/inference/pricing': `<h2>Flagship models</h2>
<p>Prices /M Tokens</p>
<table>
<tr><td><a href="/models/magistral-small">Magistral Small</a></td><td>$0.5</td><td>-</td><td>$1.5</td></tr>
<tr><td><a href="/models/mistral-large-4-0">Large</a></td><td>$0.7</td><td>-</td><td>$2.1</td></tr>
</table>`,
      'https://docs.mistral.ai/resources/changelogs': '',
      'https://docs.mistral.ai/models': catalogHtml([version]),
      'https://docs.mistral.ai/models/mistral-large-4-0': catalogHtml([
        catalogModel(),
      ]),
      'https://docs.mistral.ai/models/magistral-small': catalogHtml([
        catalogModel(family),
      ]),
      'https://docs.mistral.ai/models/magistral-small-1-2-25-09': catalogHtml([
        version,
      ]),
      [MISTRAL_WEBSEARCH_URL]: MISTRAL_WEBSEARCH_GUIDE,
    }
    globalThis.fetch = ((url: string) => {
      const body = docs[String(url)]
      return Promise.resolve(
        body === undefined
          ? new Response('missing', { status: 404 })
          : new Response(body),
      )
    }) as typeof fetch
    try {
      const lookup = await mistralModelPricing(undefined, [
        'magistral-small-latest',
      ])
      // The version's own page prices it, not the family's table row.
      const card = lookup('magistral-small-latest').pricing
      if (!card) throw new Error('expected a version card')
      expect(
        price(card as RateCard, {}, { input_tokens: 1_000_000 }),
      ).toBeCloseTo(2, 6)
      // A model record (it states a summary) with no ids is still refused.
      docs['https://docs.mistral.ai/models/magistral-small'] = catalogHtml([
        catalogModel({ ...family, shortDescription: 'A model.' }),
      ])
      await expect(
        mistralModelPricing(undefined, ['magistral-small-latest']),
      ).rejects.toThrow('mistral model page magistral-small: parsed 0 API ids')
    } finally {
      globalThis.fetch = original
    }
  })

  it('treats an HTML body at the markdown twin as a missing page', async () => {
    const original = globalThis.fetch
    const docs: Record<string, string> = {
      'https://docs.mistral.ai/inference/pricing': `<h2>Flagship models</h2>
<p>Prices /M Tokens</p>
<table>
<tr><td><a href="/models/mistral-small-4-0-26-03">Small</a></td><td>$0.15</td><td>—</td><td>$0.6</td></tr>
</table>`,
      'https://docs.mistral.ai/resources/changelogs': '',
      'https://docs.mistral.ai/models':
        '| [Twin](/models/html-twin) | `html-twin-id` | GA |',
      'https://docs.mistral.ai/models/mistral-small-4-0-26-03':
        mistralModelPage(
          ['mistral-small-2603'],
          [[tip('Text input'), tip('Text output')]],
        ),
      'https://docs.mistral.ai/models/mistral-small-4-0-26-03.md':
        '- Release date: 2026-03-16\n',
      'https://docs.mistral.ai/models/html-twin': mistralModelPage(
        ['html-twin-id'],
        [[tip('Text input'), tip('Text output')]],
      ),
      'https://docs.mistral.ai/models/html-twin.md':
        '<!DOCTYPE html><html><body>moved</body></html>',
      [MISTRAL_WEBSEARCH_URL]: MISTRAL_WEBSEARCH_GUIDE,
    }
    globalThis.fetch = ((url: string) => {
      const body = docs[String(url)]
      return Promise.resolve(
        body === undefined
          ? new Response('missing', { status: 404 })
          : new Response(body),
      )
    }) as typeof fetch
    try {
      const lookup = await mistralModelPricing(undefined, [
        'mistral-small-2603',
        'html-twin-id',
      ])
      expect(lookup.seen.has('html-twin-id')).toBe(false)
      expect(lookup('html-twin-id').pricing).toBeUndefined()
      expect(lookup('html-twin-id').absent).toEqual({
        pricing: 'unavailable',
        releasedAt: 'unavailable',
      })
      expect(lookup('html-twin-id').modalities).toEqual({
        input: ['text'],
        output: ['text'],
      })
    } finally {
      globalThis.fetch = original
    }
  })
})
