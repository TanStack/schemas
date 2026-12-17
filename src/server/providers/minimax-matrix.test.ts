import { afterEach, describe, expect, it } from 'vitest'

import {
  MINIMAX_MATRIX_PAGE,
  MINIMAX_PRICING_IMAGE_MDX_2026_12,
  MINIMAX_PRICING_LLM_MDX_2026_12,
  minimaxPricingHtml,
} from './fixtures/minimax-docs.ts'
import {
  MINIMAX,
  MINIMAX_MATRIX_URL,
  MINIMAX_PRICING_URL,
  minimaxModelFacts,
  parseMinimaxMatrix,
  parseMinimaxPricing,
} from './minimax-docs.ts'
import { minimaxPricingSection } from './minimax-pricing-mdx.ts'

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

describe('parseMinimaxMatrix', () => {
  it('reads both tables of the page as published', () => {
    const rows = parseMinimaxMatrix(MINIMAX_MATRIX_PAGE)
    expect([...rows.keys()]).toEqual([
      'MiniMax-M4',
      'MiniMax-M4-Highspeed',
      'MiniMax-M3.1-Flash',
      'MiniMax-M3',
      'DeepSeek-Flash',
    ])
    const always = { mode: 'adaptive', mandatory: true, efforts: EFFORTS }
    expect(rows.get('MiniMax-M4')).toEqual({
      contextWindow: 1_000_000,
      maxOutput: 262_144,
      input: ['text', 'image', 'video'],
      reasoning: always,
      thirdParty: false,
    })
    // The combined M4 / M4-Highspeed cell gives both ids the same row.
    expect(rows.get('MiniMax-M4-Highspeed')).toEqual(rows.get('MiniMax-M4'))
    expect(rows.get('MiniMax-M3.1-Flash')).toMatchObject({
      maxOutput: 524_288,
      reasoning: always,
    })
    // `No depth tuning`: thinking turns off, and there is no level list.
    expect(rows.get('MiniMax-M3')?.reasoning).toEqual({
      mode: 'adaptive',
      mandatory: false,
    })
    expect(rows.get('DeepSeek-Flash')).toEqual({
      contextWindow: 1_000_000,
      maxOutput: 393_216,
      input: ['text', 'image'],
      reasoning: {
        mode: 'adaptive',
        mandatory: false,
        efforts: [...EFFORTS, 'none'],
      },
      thirdParty: true,
    })
  })

  it('reads no output cap from a cell without exactly one `Max N K`', () => {
    const two = MINIMAX_MATRIX_PAGE.replace(
      'Default 128K / Max 256K',
      'Max 128K / Max 256K',
    )
    const unit = MINIMAX_MATRIX_PAGE.replace(
      'Default 128K / Max 256K',
      'Default 128K / Max 0.25M',
    )
    for (const page of [two, unit]) {
      expect(page).not.toBe(MINIMAX_MATRIX_PAGE)
      expect(parseMinimaxMatrix(page).get('MiniMax-M4')?.maxOutput).toBeNull()
    }
  })

  it('reads no input from a type it does not know', () => {
    const page = MINIMAX_MATRIX_PAGE.replace(
      '<td>Text, Image</td>',
      '<td>Text, Image, PDF</td>',
    )
    expect(page).not.toBe(MINIMAX_MATRIX_PAGE)
    expect(parseMinimaxMatrix(page).get('DeepSeek-Flash')?.input).toBeNull()
  })

  it('reads no reasoning when a model that cannot stop thinking lists none', () => {
    const page = MINIMAX_MATRIX_PAGE.replace(
      /(<td>`MiniMax-M3.1-Flash`<\/td>\s*<td>`adaptive` only\\\s*Default on<\/td>\s*<td>[^<]*)<\/td>/,
      '$1\\\n      `none`: disables thinking</td>',
    )
    expect(page).not.toBe(MINIMAX_MATRIX_PAGE)
    const rows = parseMinimaxMatrix(page)
    expect(rows.get('MiniMax-M3.1-Flash')?.reasoning).toBeNull()
    expect(rows.get('MiniMax-M4')?.reasoning?.mandatory).toBe(true)
  })

  it('states nothing about thinking from a cell in another shape', () => {
    const page = MINIMAX_MATRIX_PAGE.replace(
      '<td>`enabled` / `adaptive` / `disabled`\\',
      '<td>Toggleable (`enabled` / `adaptive` / `disabled`)\\',
    )
    expect(page).not.toBe(MINIMAX_MATRIX_PAGE)
    expect(parseMinimaxMatrix(page).get('DeepSeek-Flash')?.reasoning).toBeNull()
  })

  it('gives an id named in two rows of a table nothing from that table', () => {
    const page = MINIMAX_MATRIX_PAGE.replace(
      '<td>`MiniMax-M3`</td>\n      <td>Text, Image, Video</td>',
      '<td>`MiniMax-M4`</td>\n      <td>Text, Image, Video</td>',
    )
    expect(page).not.toBe(MINIMAX_MATRIX_PAGE)
    expect(parseMinimaxMatrix(page).get('MiniMax-M4')).toMatchObject({
      contextWindow: null,
      maxOutput: null,
      input: null,
      reasoning: { mode: 'adaptive', mandatory: true },
    })
  })

  it('reads nothing from a page with no matrix tables', () => {
    expect(parseMinimaxMatrix('# Compare Models\n\nMoved.').size).toBe(0)
  })
})

describe('minimax pricing page as served 2026-12', () => {
  const html = minimaxPricingHtml(
    MINIMAX_PRICING_LLM_MDX_2026_12,
    MINIMAX_PRICING_IMAGE_MDX_2026_12,
  )
  const section = () =>
    minimaxPricingSection(html, MINIMAX.priceSection, MINIMAX.label)

  it('reads past a `_mintAsset` icon and renders the styled note lists', () => {
    expect(section()).toContain('### Official Models')
    expect(section()).toContain(
      '- Token to English word ratio (estimate): approximately 750 English words consume 1000 tokens',
    )
  })

  it('prices the official models and M3, and not the peak-rated third party', () => {
    const prices = parseMinimaxPricing(section(), MINIMAX)
    expect([...prices.keys()]).toEqual([
      'MiniMax-M4',
      'MiniMax-M4-Highspeed',
      'MiniMax-M3.1-Flash',
      'MiniMax-M3',
    ])
    expect(prices.get('MiniMax-M4-Highspeed')?.base).toEqual({
      input_tokens: 1.6 / 1e6,
      output_tokens: 6.2 / 1e6,
      cache_read_tokens: 0.1 / 1e6,
    })
    expect(prices.get('MiniMax-M3')?.base.input_tokens).toBe(0.3 / 1e6)
    expect(prices.get('MiniMax-M3')?.tiers[0]?.minPromptTokens).toBe(512_000)
  })

  it('still refuses a sub-heading it does not know', () => {
    const batch = section().replace('### Third-Party Models', '### Batch')
    expect(parseMinimaxPricing(batch, MINIMAX).size).toBe(0)
  })

  it('throws on any other expression where a value goes', () => {
    const other = minimaxPricingHtml(
      MINIMAX_PRICING_LLM_MDX_2026_12,
      MINIMAX_PRICING_IMAGE_MDX_2026_12.replace(
        '(typeof _mintAsset===`function`?_mintAsset:value=>value)(',
        '(hide)(',
      ),
    )
    expect(() =>
      minimaxPricingSection(other, MINIMAX.priceSection, MINIMAX.label),
    ).toThrow('an unreadable value')
  })

  it('throws on a note list with a class that could hide it', () => {
    const hidden = minimaxPricingHtml(
      MINIMAX_PRICING_LLM_MDX_2026_12.replace(
        'className:`mint-list-decimal`',
        'className:`hidden`',
      ),
    )
    expect(() =>
      minimaxPricingSection(hidden, MINIMAX.priceSection, MINIMAX.label),
    ).toThrow('<ol> className')
  })
})

describe('minimaxModelFacts from the Compare Models page', () => {
  const originalFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  const facts = (matrix: string) => {
    const pages: Record<string, string> = {
      [MINIMAX_MATRIX_URL]: matrix,
      [MINIMAX_PRICING_URL]: minimaxPricingHtml(
        MINIMAX_PRICING_LLM_MDX_2026_12,
      ),
    }
    globalThis.fetch = ((url: string) => {
      const page = pages[String(url)]
      return page === undefined
        ? Promise.reject(new Error(`unexpected fetch: ${String(url)}`))
        : Promise.resolve(new Response(page))
    }) as typeof fetch
    return minimaxModelFacts(undefined, MINIMAX)
  }

  it('sources every fact but the price to the matrix page', async () => {
    const of = await facts(MINIMAX_MATRIX_PAGE)
    const m4 = of('MiniMax-M4')
    for (const key of [
      'contextWindow',
      'maxOutput',
      'modalities',
      'reasoning',
    ] as const) {
      expect(m4.factSources?.[key]?.sourceUrl).toBe(MINIMAX_MATRIX_URL)
    }
    expect(m4.factSources?.pricing?.sourceUrl).toBe(MINIMAX_PRICING_URL)
    expect(m4.factSources?.maker).toBeUndefined()
    expect(of('DeepSeek-Flash').factSources?.maker?.path).toBe('third-party')
    expect(of('MiniMax-H3')).toEqual({})
  })

  it('stores no cap when the maximum is the whole context', async () => {
    const of = await facts(
      MINIMAX_MATRIX_PAGE.replaceAll('Max 256K', 'Max 1000K'),
    )
    expect(of('MiniMax-M4').maxOutput).toBeNull()
    expect(of('MiniMax-M4').factSources?.maxOutput).toBeUndefined()
    expect(of('MiniMax-M3.1-Flash').maxOutput).toBe(524_288)
  })

  it('throws when the matrix parses nothing', async () => {
    await expect(facts('# Compare Models')).rejects.toThrow(
      'minimax matrix context: parsed 0 model rows',
    )
  })
})
