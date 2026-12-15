import { describe, expect, it } from 'vitest'

import { parseMinimaxModels } from './adapters/minimax.ts'
import {
  MINIMAX_MODELS_PAGE_2026_12,
  MINIMAX_PRICING_IMAGE_MDX_2026_12,
  MINIMAX_PRICING_LLM_MDX_2026_12,
  MINIMAX_SDK_PAGE_2026_12,
} from './fixtures/minimax-docs-2026-12.ts'
import { minimaxPricingHtml } from './fixtures/minimax-docs.ts'
import {
  htmlTables,
  MINIMAX,
  MINIMAX_CN,
  parseMinimaxContextWindows,
  parseMinimaxInputModalities,
  parseMinimaxMaxOutput,
  parseMinimaxPricing,
  parseMinimaxReasoning,
} from './minimax-docs.ts'
import { minimaxPricingSection } from './minimax-pricing-mdx.ts'

const PAGE = MINIMAX_SDK_PAGE_2026_12
const IDS = [
  'MiniMax-M4',
  'MiniMax-M4-Highspeed',
  'MiniMax-M3.1-Flash',
  'MiniMax-M3',
  'DeepSeek-Flash',
]
const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']

const PRICING_HTML = minimaxPricingHtml(
  MINIMAX_PRICING_LLM_MDX_2026_12,
  MINIMAX_PRICING_IMAGE_MDX_2026_12,
)
const llmSection = (html: string) =>
  minimaxPricingSection(html, MINIMAX.priceSection, MINIMAX.label)

describe('minimax docs, 2026-12 page shapes', () => {
  it('classifies the `### LLM` table as chat', () => {
    const models = parseMinimaxModels(MINIMAX_MODELS_PAGE_2026_12)
    expect(
      models.filter((m) => m.activity === 'chat').map((m) => m.rawId),
    ).toEqual([
      'MiniMax-M4',
      'MiniMax-M4-Highspeed',
      'MiniMax-M3.1-Flash',
      'DeepSeek-Flash',
    ])
    expect(models.find((m) => m.rawId === 'MiniMax-H3')?.activity).toBe('video')
  })

  it('reads an HTML table as rows, a hard-broken cell as one line', () => {
    const rows = htmlTables(
      [
        '<table>',
        '<tr><th>A</th><th>B</th></tr>',
        '<tr><td>`x`\\',
        '',
        '`y`</td><td colSpan="2" /></tr>',
        '</table>',
      ].join('\n'),
    )
    expect(rows).toBe('| A | B |\n| `x` `y` |  |')
  })

  it('reads context windows from both HTML model tables', () => {
    const windows = parseMinimaxContextWindows(PAGE)
    expect([...windows.keys()]).toEqual(IDS)
    for (const id of IDS) expect(windows.get(id)).toBe(1_000_000)
  })

  it('reads a partial type as every model but the ones it names', () => {
    const inputs = parseMinimaxInputModalities(PAGE, IDS)
    for (const id of IDS.filter((rawId) => rawId !== 'DeepSeek-Flash')) {
      expect(inputs.get(id)).toEqual(['text', 'image', 'video'])
    }
    expect(inputs.get('DeepSeek-Flash')).toEqual(['text', 'image'])
  })

  it('refuses a partial type that names a model the page does not list', () => {
    const page = PAGE.replace(
      '(not supported on `DeepSeek-Flash`)',
      '(not supported on `MiniMax-M9`)',
    )
    expect(page).not.toBe(PAGE)
    expect(parseMinimaxInputModalities(page, IDS).size).toBe(0)
  })

  it('refuses a partial type with no list of the models that lack it', () => {
    const page = PAGE.replace(' (not supported on `DeepSeek-Flash`)', '')
    expect(page).not.toBe(PAGE)
    expect(parseMinimaxInputModalities(page, IDS).size).toBe(0)
  })

  it('does not read partial support on the China platform', () => {
    expect(parseMinimaxInputModalities(PAGE, IDS, MINIMAX_CN).size).toBe(0)
  })

  it('reads the HTML Thinking Control table and its effort defaults', () => {
    const reasoning = parseMinimaxReasoning(PAGE, IDS)
    for (const id of [
      'MiniMax-M4',
      'MiniMax-M4-Highspeed',
      'MiniMax-M3.1-Flash',
    ]) {
      expect(reasoning.get(id)).toEqual({
        mode: 'adaptive',
        mandatory: true,
        efforts: LEVELS,
      })
    }
    // `disabled` turns thinking off; no default effort, so no levels.
    expect(reasoning.get('MiniMax-M3')).toEqual({
      mode: 'adaptive',
      mandatory: false,
    })
    // The `plus `none` on `DeepSeek-Flash`` clause is that model's only.
    expect(reasoning.get('DeepSeek-Flash')).toEqual({
      mode: 'adaptive',
      mandatory: false,
      efforts: [...LEVELS, 'none'],
    })
  })

  it('stores no efforts when the level list reads otherwise', () => {
    const page = PAGE.replace(
      'plus `none` on `DeepSeek-Flash`',
      'plus `none` on some models',
    )
    expect(page).not.toBe(PAGE)
    const reasoning = parseMinimaxReasoning(page, IDS)
    expect(reasoning.get('MiniMax-M4')).toEqual({
      mode: 'adaptive',
      mandatory: true,
    })
    expect(reasoning.get('DeepSeek-Flash')?.efforts).toBeUndefined()
  })

  it('never gives `none` to a model whose thinking cannot be turned off', () => {
    const page = PAGE.replace(
      'plus `none` on `DeepSeek-Flash`',
      'plus `none` on `MiniMax-M4`',
    )
    expect(page).not.toBe(PAGE)
    expect(parseMinimaxReasoning(page, IDS).get('MiniMax-M4')).toEqual({
      mode: 'adaptive',
      mandatory: true,
    })
  })

  it('skips a thinking row whose disabled cell reads as neither', () => {
    const page = PAGE.replace('<td>Disables thinking</td>', '<td>Varies</td>')
    expect(page).not.toBe(PAGE)
    expect(parseMinimaxReasoning(page, IDS).has('MiniMax-M3')).toBe(false)
  })

  it('reads no output cap from a description that states none', () => {
    const description =
      'Maximum tokens to generate (thinking tokens count toward this cap). See [Compare Models](/guides/text-models-matrix) for per-model defaults and limits.'
    expect(MINIMAX.maximum.test(description)).toBe(false)
    expect(parseMinimaxMaxOutput(description, IDS).size).toBe(0)
  })
})

describe('minimax pricing, 2026-12 page shape', () => {
  it('reads a `_mintAsset` icon outside the price section', () => {
    expect(() => llmSection(PRICING_HTML)).not.toThrow()
  })

  it('prices the Official Models table and the legacy standard tab', () => {
    const prices = parseMinimaxPricing(llmSection(PRICING_HTML))
    expect([...prices.keys()]).toEqual([
      'MiniMax-M4',
      'MiniMax-M4-Highspeed',
      'MiniMax-M3.1-Flash',
      'MiniMax-M3',
    ])
    expect(prices.get('MiniMax-M4')).toEqual({
      base: {
        input_tokens: 0.8 / 1e6,
        output_tokens: 3.1 / 1e6,
        cache_read_tokens: 0.05 / 1e6,
      },
      tiers: [],
    })
    expect(prices.get('MiniMax-M3')?.base.input_tokens).toBe(0.3 / 1e6)
    // Peak and off-peak rows qualify the price: neither is a card.
    expect(prices.has('DeepSeek-Flash')).toBe(false)
  })

  it('refuses a sub-heading the platform does not list', () => {
    const html = minimaxPricingHtml(
      MINIMAX_PRICING_LLM_MDX_2026_12.replace(
        'children:`Third-Party Models`',
        'children:`Batch API`',
      ),
    )
    expect(parseMinimaxPricing(llmSection(html)).size).toBe(0)
  })

  it('refuses a `_mintAsset` icon inside the price section', () => {
    const icon = MINIMAX_PRICING_IMAGE_MDX_2026_12.slice(
      MINIMAX_PRICING_IMAGE_MDX_2026_12.indexOf('_jsx(Warning'),
      -3,
    )
    const html = minimaxPricingHtml(
      MINIMAX_PRICING_LLM_MDX_2026_12.replace(
        '_jsx(Heading,{level:`3`,id:`official-models`',
        `${icon},_jsx(Heading,{level:\`3\`,id:\`official-models\``,
      ),
    )
    expect(() => llmSection(html)).toThrow(/<Warning> icon/)
  })

  it('refuses a list style it does not know', () => {
    const html = minimaxPricingHtml(
      MINIMAX_PRICING_LLM_MDX_2026_12.replace(
        'paddingLeft:`1.15rem`',
        'paddingLeft:`1.15rem`,color:`transparent`',
      ),
    )
    expect(() => llmSection(html)).toThrow(/<ol> style/)
  })
})
