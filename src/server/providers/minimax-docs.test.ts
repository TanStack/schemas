import { afterEach, describe, expect, it } from 'vitest'

import {
  MINIMAX_CN_PRICING_OVERVIEW_PAGE,
  MINIMAX_CN_PRICING_PAGE,
  MINIMAX_CN_MATRIX_PAGE,
  MINIMAX_PRICING_OVERVIEW_PAGE,
  MINIMAX_PRICING_PAGE,
  MINIMAX_MATRIX_PAGE,
  MINIMAX_CN_PRICING_LLM_MDX,
  MINIMAX_PRICING_LLM_MDX,
  minimaxPricingHtml,
} from './fixtures/minimax-docs.ts'
import {
  fetchMinimaxPage,
  MINIMAX,
  MINIMAX_CN,
  minimaxModelFacts,
  parseMinimaxMatrix,
  parseMinimaxPricing,
} from './minimax-docs.ts'

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']
const MEDIA = ['text', 'image', 'video']
const M4 = {
  input: MEDIA,
  contextWindow: 1_000_000,
  maxOutput: 262_144,
  reasoning: { mode: 'adaptive', mandatory: true, efforts: LEVELS },
  thirdParty: false,
}

describe.each([
  {
    platform: MINIMAX,
    page: MINIMAX_MATRIX_PAGE,
    extra: [] as Array<string>,
    // [what, from, to]: each rewording must throw, never store or null.
    rewordings: [
      ['output', 'Max 256K', 'Up to 256K'],
      ['output', 'Max 256K', 'Max 0.25M'],
      ['context', '<td>1M</td>', '<td>1M (beta)</td>'],
      ['input', 'Text, Image, Video', 'Text, Image, Hologram'],
      ['thinking', 'Always on', 'Usually on'],
      ['effort', 'No depth tuning', 'Ignored'],
      ['model', '`MiniMax-M3.1-Flash`', '`MiniMax-M3.1-Flash` (batch)'],
      ['model', '`MiniMax-M3.1-Flash`', '`MiniMax-M3`'],
      ['model', 'US Hosting (by partners)', 'EU Hosting'],
      ['page', 'Output (Default / Max)', 'Output'],
    ],
  },
  {
    platform: MINIMAX_CN,
    page: MINIMAX_CN_MATRIX_PAGE,
    extra: ['MiniMax-Internal-Model'],
    rewordings: [
      ['output', '最大 256K', '最高 256K'],
      ['context', '上下文 1M', '上下文约 1M'],
      ['input', '文本、图片、视频', '文本、图片、全息'],
      ['thinking', '强制开启', '通常开启'],
      ['effort', '不支持深度调节', '忽略'],
      ['model', '`MiniMax-M3.1-Flash`', '`MiniMax-M3`'],
      ['page', '输入模态', '输入'],
    ],
  },
])(
  '$platform.label compare models',
  ({ platform, page, extra, rewordings }) => {
    it('reads every model on the live page', () => {
      const models = parseMinimaxMatrix(page, platform)
      expect(Object.fromEntries(models)).toEqual({
        'MiniMax-M4': M4,
        'MiniMax-M4-Highspeed': M4,
        ...Object.fromEntries(extra.map((id) => [id, M4])),
        'MiniMax-M3.1-Flash': { ...M4, maxOutput: 524_288 },
        'MiniMax-M3': {
          ...M4,
          maxOutput: 524_288,
          reasoning: { mode: 'adaptive', mandatory: false },
        },
        'DeepSeek-Flash': {
          input: ['text', 'image'],
          contextWindow: 1_000_000,
          maxOutput: 393_216,
          reasoning: {
            mode: 'adaptive',
            mandatory: false,
            efforts: ['none', ...LEVELS],
          },
          thirdParty: true,
        },
      })
    })

    it.each(rewordings)('throws on an unread %s: %s → %s', (what, from, to) => {
      const reworded = page.replaceAll(from, to)
      expect(reworded).not.toBe(page)
      expect(() => parseMinimaxMatrix(reworded, platform)).toThrow(
        new RegExp(`^${platform.label} compare models: unread .*${what}`),
      )
    })

    it('marks only the third-party row as another maker’s', async () => {
      const originalFetch = globalThis.fetch
      const pricing =
        platform === MINIMAX
          ? MINIMAX_PRICING_LLM_MDX
          : MINIMAX_CN_PRICING_LLM_MDX
      const pages: Record<string, string> = {
        [platform.matrixUrl]: page,
        [platform.pricingUrl]: minimaxPricingHtml(pricing),
      }
      globalThis.fetch = ((url: string) =>
        Promise.resolve(new Response(pages[url]))) as typeof fetch
      try {
        const of = await minimaxModelFacts(undefined, platform)
        expect(of('DeepSeek-Flash').factSources?.maker).toMatchObject({
          sourceUrl: platform.matrixUrl,
          path: 'third-party',
        })
        expect(of('MiniMax-M4').factSources?.maker).toBeUndefined()
        expect(of('MiniMax-M9')).toEqual({})
      } finally {
        globalThis.fetch = originalFetch
      }
    })
  },
)

describe('minimax pricing', () => {
  it('refuses a struck price whose badge is not permanent', () => {
    const promo = MINIMAX_PRICING_PAGE.replaceAll(
      'Permanent 50% off',
      '50% off until Dec 31',
    )
    expect(promo).not.toBe(MINIMAX_PRICING_PAGE)
    const prices = parseMinimaxPricing(promo)
    expect(prices.has('MiniMax-M3')).toBe(false)
    expect(prices.size).toBe(7)

    // One row losing its badge refuses the whole model, not just that tier.
    const half = MINIMAX_PRICING_PAGE.replace(
      'Permanent 50% off',
      'Limited offer',
    )
    expect(parseMinimaxPricing(half).has('MiniMax-M3')).toBe(false)
  })

  it('prices the standard tier at the billed amount, with the long-context tier', () => {
    const prices = parseMinimaxPricing(MINIMAX_PRICING_PAGE)
    // The Priority tab ($0.45) and the struck list price ($0.60) are not used.
    expect(prices.get('MiniMax-M3')).toEqual({
      base: {
        input_tokens: 0.3 / 1e6,
        output_tokens: 1.2 / 1e6,
        cache_read_tokens: 0.06 / 1e6,
      },
      tiers: [
        {
          minPromptTokens: 512_000,
          rates: {
            input_tokens: 0.6 / 1e6,
            output_tokens: 2.4 / 1e6,
            cache_read_tokens: 0.12 / 1e6,
          },
        },
      ],
    })
    expect(prices.get('MiniMax-M2.7-highspeed')).toEqual({
      base: {
        input_tokens: 0.6 / 1e6,
        output_tokens: 2.4 / 1e6,
        cache_read_tokens: 0.06 / 1e6,
        cache_write_tokens: 0.375 / 1e6,
      },
      tiers: [],
    })
    expect(prices.get('MiniMax-M2')?.base.cache_read_tokens).toBe(0.03 / 1e6)
    // No pay-as-you-go price is published for the M Plan preview model.
    expect(prices.has('MiniMax-M3.1-Flash-Preview')).toBe(false)
    expect(prices.size).toBe(8)
  })
})

describe('minimax-cn pricing', () => {
  const cn = (page: string) => parseMinimaxPricing(page, MINIMAX_CN)

  it('prices the 标准 tier in yuan at the billed amount, with the long-context tier', () => {
    const prices = cn(MINIMAX_CN_PRICING_PAGE)
    // The 优先 tab (3.15) and the struck list price (4.20) are not used.
    expect(prices.get('MiniMax-M3')).toEqual({
      base: {
        input_tokens: 2.1 / 1e6,
        output_tokens: 8.4 / 1e6,
        cache_read_tokens: 0.42 / 1e6,
      },
      tiers: [
        {
          minPromptTokens: 512_000,
          rates: {
            input_tokens: 4.2 / 1e6,
            output_tokens: 16.8 / 1e6,
            cache_read_tokens: 0.84 / 1e6,
          },
        },
      ],
    })
    expect(prices.get('MiniMax-M2.7-highspeed')).toEqual({
      base: {
        input_tokens: 4.2 / 1e6,
        output_tokens: 16.8 / 1e6,
        cache_read_tokens: 0.42 / 1e6,
        cache_write_tokens: 2.625 / 1e6,
      },
      tiers: [],
    })
    expect(prices.get('MiniMax-M2')?.base.cache_read_tokens).toBe(0.21 / 1e6)
    // No pay-as-you-go price is published for the M Plan preview model.
    expect(prices.has('MiniMax-M3.1-Flash-Preview')).toBe(false)
    expect(prices.size).toBe(8)
  })

  it('reads nothing across platforms', () => {
    expect(parseMinimaxPricing(MINIMAX_CN_PRICING_PAGE).size).toBe(0)
    expect(cn(MINIMAX_PRICING_PAGE).size).toBe(0)
  })

  it('refuses a struck price whose badge is not permanent', () => {
    const promo = MINIMAX_CN_PRICING_PAGE.replaceAll('永久五折', '限时五折')
    expect(promo).not.toBe(MINIMAX_CN_PRICING_PAGE)
    expect(cn(promo).has('MiniMax-M3')).toBe(false)
    expect(cn(promo).size).toBe(7)
    // One row losing its badge refuses the whole model, not just that tier.
    const half = MINIMAX_CN_PRICING_PAGE.replace('永久五折', '限时五折')
    expect(cn(half).has('MiniMax-M3')).toBe(false)
  })

  it.each([
    [
      'a unit in the cell',
      '| 2.1 | 8.4 | 0.42 | 2.625 |',
      '| 2.1 元 | 8.4 | 0.42 | 2.625 |',
    ],
    [
      'a 万 suffix',
      '| 2.1 | 8.4 | 0.42 | 2.625 |',
      '| 2.1万 | 8.4 | 0.42 | 2.625 |',
    ],
    [
      'a range',
      '| 2.1 | 8.4 | 0.42 | 2.625 |',
      '| 2.1 | 8.4-16.8 | 0.42 | 2.625 |',
    ],
    ['a reworded unit', '元/百万 tokens', '元/千 tokens'],
    ['a renamed section', '## 语言模型', '## 文本模型'],
  ])('stores no price for %s', (_name, from, to) => {
    const page = MINIMAX_CN_PRICING_PAGE.replaceAll(from, to)
    expect(page).not.toBe(MINIMAX_CN_PRICING_PAGE)
    expect(cn(page).has('MiniMax-M2.7')).toBe(false)
  })
})

describe.each([
  {
    platform: MINIMAX,
    page: MINIMAX_PRICING_PAGE,
    overview: MINIMAX_PRICING_OVERVIEW_PAGE,
    next: '## Audio',
    table: [
      '| **Model** | **Input**<br />$ / M tokens | **Output**<br />$ / M tokens |',
      '| :- | :- | :- |',
      '| **MiniMax-M4** | $0.1 | $0.5 |',
    ],
  },
  {
    platform: MINIMAX_CN,
    page: MINIMAX_CN_PRICING_PAGE,
    overview: MINIMAX_CN_PRICING_OVERVIEW_PAGE,
    next: '## 语音',
    table: [
      '| **模型** | **输入价格**<br /> 元/百万 tokens | **输出价格**<br /> 元/百万 tokens |',
      '| :- | :-: | :-: |',
      '| **MiniMax-M4** | 0.7 | 3.5 |',
    ],
  },
])(
  '$platform.label pricing overview page',
  ({ platform, page, overview, next, table }) => {
    it('reads the LLM section nested in an indented <section>', () => {
      const prices = parseMinimaxPricing(overview, platform)
      expect(prices.size).toBe(8)
      expect(prices).toEqual(parseMinimaxPricing(page, platform))
    })

    it('still refuses a sub-heading inside the nested section', () => {
      const headed = overview.replace(
        '    <Accordion title=',
        '    ### Batch\n\n    <Accordion title=',
      )
      expect(headed).not.toBe(overview)
      expect(parseMinimaxPricing(headed, platform).size).toBe(0)
    })

    it('refuses an HTML sub-heading inside the nested section', () => {
      const headed = overview.replace(
        '    <Accordion title=',
        '    <h3 id="batch">Batch</h3>\n\n    <Accordion title=',
      )
      expect(headed).not.toBe(overview)
      expect(parseMinimaxPricing(headed, platform).size).toBe(0)
    })

    it('stops at the closing </section> when the next heading is HTML', () => {
      const html = overview.replace(next, '<h2>Audio</h2>')
      expect(html).not.toBe(overview)
      const tail = [
        '<section id="models/text-batch">',
        ...table,
        '</section>',
      ].join('\n')
      const prices = parseMinimaxPricing(`${html}\n${tail}`, platform)
      expect(prices.has('MiniMax-M4')).toBe(false)
      expect(prices).toEqual(parseMinimaxPricing(page, platform))
    })
  },
)

/**
 * Page shapes that once stored a wrong number with no throw. Each must
 * leave the model unpriced (or the page empty) on both platforms.
 */
describe.each([
  {
    name: 'minimax',
    platform: MINIMAX,
    page: MINIMAX_PRICING_PAGE,
    tier: '> 512k input tokens',
    tierRewordings: [
      'over 512k input tokens',
      '512k+ input tokens',
      '＞ 512k input tokens',
      '> 51.2万 input tokens',
    ],
    priority: '<Tab title="Priority*">',
    row: '| **MiniMax-M2.7** | $0.3 | $1.2 | $0.06 | $0.375 |',
    batchRow: '| **MiniMax-M2.7** | $0.15 | $0.6 | $0.03 | $0.1875 |',
    header:
      '| **Model** | **Input**<br />$ / M tokens | **Output**<br />$ / M tokens | **Prompt caching Read**<br />$ / M tokens | **Prompt caching Write**<br />$ / M tokens |',
    cacheHeader: '**Prompt caching Read**<br />$ / M tokens',
    cacheCell: ['$0.06 | $0.375', 'free | $0.375'],
    base: { input_tokens: 0.3 / 1e6, output_tokens: 1.2 / 1e6 },
  },
  {
    name: 'minimax-cn',
    platform: MINIMAX_CN,
    page: MINIMAX_CN_PRICING_PAGE,
    tier: '> 512k 输入 tokens',
    tierRewordings: [
      '超过 512k 输入 tokens',
      '512k 以上',
      '＞ 512k 输入 tokens',
      '> 51.2万 输入 tokens',
    ],
    priority: '<Tab title="优先*">',
    row: '| **MiniMax-M2.7** | 2.1 | 8.4 | 0.42 | 2.625 |',
    batchRow: '| **MiniMax-M2.7** | 1.05 | 4.2 | 0.21 | 1.3125 |',
    header:
      '| **模型** | **输入价格**<br /> 元/百万 tokens | **输出价格**<br /> 元/百万 tokens | **缓存读取**<br /> 元/百万 tokens | **缓存写入**<br /> 元/百万 tokens |',
    cacheHeader: '**缓存读取**<br /> 元/百万 tokens',
    cacheCell: ['| 2.1 | 8.4 | 0.42 |', '| 2.1 | 8.4 | 免费 |'],
    base: { input_tokens: 2.1 / 1e6, output_tokens: 8.4 / 1e6 },
  },
])('$name pricing refuses what it cannot attribute', (c) => {
  const parse = (page: string) => parseMinimaxPricing(page, c.platform)
  /** A price table for a model the published page does not list. */
  const unlistedTable = [
    c.header,
    '| :- | :- | :- | :- | :- |',
    c.batchRow.replace('MiniMax-M2.7', 'MiniMax-B1'),
  ]
  const edit = (from: string, to: string, all = true) => {
    const page = all ? c.page.replaceAll(from, to) : c.page.replace(from, to)
    expect(page).not.toBe(c.page)
    return parse(page)
  }

  it('reads the page as published', () => {
    const prices = parse(c.page)
    expect(prices.size).toBe(8)
    expect(prices.get('MiniMax-M3')?.tiers).toHaveLength(1)
    expect(prices.get('MiniMax-M2.7')?.base).toMatchObject(c.base)
  })

  it.each(c.tierRewordings)(
    'a tier bound reworded to %j is never the base price',
    (reworded) => {
      const prices = edit(c.tier, reworded)
      expect(prices.has('MiniMax-M3')).toBe(false)
      expect(prices.size).toBe(7)
    },
  )

  it.each([
    ['an extra attribute', (tag: string) => tag.replace('>', ' icon="bolt">')],
    ['single quotes', (tag: string) => tag.replaceAll('"', "'")],
  ])('prices nothing when the priority tab tag has %s', (_name, mutate) => {
    expect(edit(c.priority, mutate(c.priority)).size).toBe(0)
  })

  it('refuses the model when tabs become labels and both tiers show', () => {
    const untabbed = (label: string) =>
      c.page.replace(/<Tab title="[^"]*">/g, label).replaceAll('</Tab>', '')
    const prices = parse(untabbed('tier'))
    expect(prices.has('MiniMax-M3')).toBe(false)
    expect(prices.size).toBe(7)
    expect(parse(untabbed('**tier**')).size).toBe(0)
  })

  it('prices nothing under a sub-heading it cannot attribute', () => {
    expect(edit(c.header, `### Batch\n\n${c.header}`, false).size).toBe(0)
  })

  it.each([
    ['a nested </section>', '<section>', '</section>'],
    ['an indented ## heading', '  ## Notes', ''],
  ])(
    'prices nothing when %s cuts a foreign accordion open',
    (_name, before, after) => {
      const legacy = `<Accordion title="${c.platform.legacyAccordion}">`
      const batch = [c.header, '| :- | :- | :- | :- | :- |', c.batchRow]
      const foreign = [
        '<Accordion title="Batch">',
        before,
        ...batch,
        after,
        '</Accordion>',
        '',
        legacy,
      ].join('\n')
      expect(edit(legacy, foreign, false).size).toBe(0)
    },
  )

  it('refuses a model a second table prices again', () => {
    const batch = [c.header, '| :- | :- | :- | :- | :- |', c.batchRow].join(
      '\n',
    )
    const prices = edit(c.row, `${c.row}\n\n${batch}`, false)
    expect(prices.has('MiniMax-M2.7')).toBe(false)
    expect(prices.size).toBe(7)
  })

  it.each(['**Batch API**', '  **Batch API**:'])(
    'prices nothing under a bold sub-heading %j',
    (bold) => {
      const batch = [bold, '', ...unlistedTable].join('\n')
      expect(edit(c.row, `${c.row}\n\n${batch}`, false).size).toBe(0)
    },
  )

  it('prices nothing when a standard tab nests in the priority tab', () => {
    const nested = [
      c.priority,
      `<Tab title="${c.platform.standardTab}">`,
      'Same as standard.',
      '</Tab>',
    ].join('\n')
    expect(edit(c.priority, nested, false).size).toBe(0)
  })

  it.each(['Note', 'Info', 'Callout'])(
    'prices nothing when a <%s> holds a price row',
    (tag) => {
      const batch = [`<${tag}>`, ...unlistedTable, `</${tag}>`].join('\n')
      expect(edit(c.row, `${c.row}\n\n${batch}`, false).size).toBe(0)
      expect(edit(c.row, `${c.row}\n\n<${tag}>`, false).size).toBe(0)
    },
  )

  it('refuses a model whose tier threshold repeats', () => {
    const tierRow = c.page.split('\n').find((line) => line.includes(c.tier))
    if (!tierRow) throw new Error('no tier row')
    const prices = edit(tierRow, `${tierRow}\n${tierRow}`, false)
    expect(prices.has('MiniMax-M3')).toBe(false)
  })

  it('refuses a row with a qualifier beside the id', () => {
    const prices = edit(
      '**MiniMax-M2.7** |',
      '**MiniMax-M2.7** (batch) |',
      false,
    )
    expect(prices.has('MiniMax-M2.7')).toBe(false)
  })

  it('refuses a row whose cache cell does not read, rather than drop the lever', () => {
    const prices = edit(c.cacheCell[0] ?? '', c.cacheCell[1] ?? '', false)
    expect(prices.has('MiniMax-M2.7')).toBe(false)
    expect(prices.size).toBe(7)
  })

  describe('accordions', () => {
    const legacy = `<Accordion title="${c.platform.legacyAccordion}">`
    const published = JSON.stringify([...parse(c.page)])
    const same = (page: string) => {
      expect(page).not.toBe(c.page)
      expect(JSON.stringify([...parse(page)])).toBe(published)
    }

    it('ignores a text-only accordion, whatever its title or attributes', () => {
      const faq =
        '<Accordion title="FAQ" icon="circle-question">\n  Prices exclude tax.\n\n  | Tier | Note |\n  | :- | :- |\n  | Standard | default |\n</Accordion>\n\n'
      same(c.page.replace(legacy, faq + legacy))
      same(c.page.replace('<Tabs>', `${faq}<Tabs>`))
    })

    it('still reads the legacy accordion when it gains an attribute', () => {
      same(c.page.replace(legacy, legacy.replace('>', ' defaultOpen>')))
      same(
        c.page.replace(
          legacy,
          legacy.replace('<Accordion ', '<Accordion icon="clock" '),
        ),
      )
    })

    it('prices nothing when an accordion nests in the legacy accordion', () => {
      const nested = [
        legacy,
        '<Accordion title="Batch">',
        ...unlistedTable,
        '</Accordion>',
      ].join('\n')
      expect(edit(legacy, nested).size).toBe(0)
    })

    it('prices nothing when an </Accordion> has no opening', () => {
      expect(edit(c.row, `${c.row}\n</Accordion>`, false).size).toBe(0)
    })

    it('prices nothing when the legacy accordion is retitled', () => {
      expect(edit(legacy, '<Accordion title="Batch">').size).toBe(0)
    })

    it('prices nothing when an unknown accordion holds a price table', () => {
      const batch = [
        '<Accordion title="Batch">',
        ...unlistedTable,
        '</Accordion>',
        '',
        legacy,
      ].join('\n')
      expect(edit(legacy, batch).size).toBe(0)
    })
  })

  it('refuses a base bound that does not meet the tier', () => {
    const prices = edit('≤ 512k', '≤ 256k')
    expect(prices.has('MiniMax-M3')).toBe(false)
    expect(prices.size).toBe(7)
    // A bounded base with no tier above it, and a tier over an open base.
    const tierRow = c.page.split('\n').find((line) => line.includes(c.tier))
    if (!tierRow) throw new Error('no tier row')
    expect(edit(`${tierRow}\n`, '', false).has('MiniMax-M3')).toBe(false)
    expect(edit(c.tier.replace('>', '≤'), '').has('MiniMax-M3')).toBe(false)
  })

  it('prices nothing under a header it does not know', () => {
    expect(edit(c.cacheHeader, `${c.cacheHeader} (peak)`).size).toBe(0)
  })
})

describe('fetchMinimaxPage', () => {
  const originalFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  function answerFrom(finalUrl: string): void {
    globalThis.fetch = () => {
      const response = new Response('{}')
      Object.defineProperty(response, 'url', { value: finalUrl })
      return Promise.resolve(response)
    }
  }

  it('follows the China redirect and refuses any other host', async () => {
    const url = MINIMAX_CN.chatSpecUrl
    answerFrom(url.replace('platform.minimaxi.com', 'platform.minimax.cn'))
    await expect(fetchMinimaxPage(url, MINIMAX_CN)).resolves.toBe('{}')
    answerFrom(url)
    await expect(fetchMinimaxPage(url, MINIMAX_CN)).resolves.toBe('{}')

    // The international platform publishes the same path.
    answerFrom(MINIMAX.chatSpecUrl)
    await expect(fetchMinimaxPage(url, MINIMAX_CN)).rejects.toThrow(
      'minimax-cn: https://platform.minimaxi.com/docs/api-reference/text/api/openapi-chat-openai.json was answered by platform.minimax.io',
    )
    answerFrom('https://platform.minimax.cn.example.com/docs/x.json')
    await expect(fetchMinimaxPage(url, MINIMAX_CN)).rejects.toThrow(
      'was answered by platform.minimax.cn.example.com',
    )
    answerFrom(url)
    await expect(
      fetchMinimaxPage(MINIMAX.chatSpecUrl, MINIMAX),
    ).rejects.toThrow('minimax: ')
  })
})
