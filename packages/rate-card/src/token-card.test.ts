import { describe, expect, it } from 'vitest'
import { cardCurrency, price } from './evaluate.ts'
import { GPT_4O } from './fixtures/gpt-4o.ts'
import { rateCardSchema } from './rate-card.schema.ts'
import { compileTokenCard } from './token-card.ts'

const source = GPT_4O.source

const compile = (
  base: Record<string, number>,
  tiers: Parameters<typeof compileTokenCard>[1] = [],
) => {
  const card = compileTokenCard(base, tiers, source)
  if (!card) throw new Error('did not compile')
  expect(rateCardSchema.safeParse(card).success).toBe(true)
  return card
}

describe('compileTokenCard', () => {
  it('prices each lever at its own rate', () => {
    const card = compile({
      input_tokens: 1.25 / 1e6,
      cache_read_tokens: 0.125 / 1e6,
      output_tokens: 10 / 1e6,
    })
    expect(
      price(card, {}, { input_tokens: 1e6, output_tokens: 0 }),
    ).toBeCloseTo(1.25, 9)
    expect(
      price(
        card,
        {},
        { input_tokens: 0, cache_read_tokens: 2e6, output_tokens: 1e6 },
      ),
    ).toBeCloseTo(10.25, 9)
  })

  it('re-quotes above a prompt-token threshold, cache reads included', () => {
    const card = compile({ input_tokens: 1.25e-6, output_tokens: 10e-6 }, [
      { minPromptTokens: 200_000, rates: { input_tokens: 2.5e-6 } },
    ])
    // At the threshold the base rate still applies (strictly greater wins).
    expect(price(card, {}, { input_tokens: 200_000, output_tokens: 0 })).toBe(
      0.25,
    )
    expect(price(card, {}, { input_tokens: 200_001, output_tokens: 0 })).toBe(
      0.5000025,
    )
    // A tier that re-quotes only the input keeps the base output rate.
    expect(price(card, {}, { input_tokens: 300_000, output_tokens: 1e6 })).toBe(
      10.75,
    )
  })

  it('counts extra prompt levers toward the tier', () => {
    const base = {
      input_tokens: 1e-6,
      audio_tokens: 2e-6,
      output_tokens: 1e-6,
    }
    const tiers = [
      {
        minPromptTokens: 128_000,
        rates: {
          input_tokens: 2e-6,
          audio_tokens: 4e-6,
          output_tokens: 2e-6,
        },
      },
    ]
    const withAudio = compileTokenCard(base, tiers, source, {
      extraPromptLevers: ['audio_tokens', 'audio_cache_tokens'],
    })
    const textOnly = compileTokenCard(base, tiers, source)
    if (!withAudio || !textOnly) throw new Error('did not compile')
    const usage = { input_tokens: 0, audio_tokens: 200_000, output_tokens: 0 }
    expect(price(withAudio, {}, usage)).toBeCloseTo(0.8, 9)
    expect(price(textOnly, {}, usage)).toBeCloseTo(0.4, 9)
  })

  it('requires token counts but defaults every other lever', () => {
    const card = compile({ input_tokens: 1e-6, output_tokens: 2e-6 })
    expect(() => price(card, {}, { input_tokens: 1 })).toThrow(
      expect.objectContaining({ code: 'bad-input' }),
    )
  })

  it('prices an output-less card (embeddings)', () => {
    const card = compile({ input_tokens: 0.02 / 1e6 })
    expect(price(card, {}, { input_tokens: 1e6 })).toBeCloseTo(0.02, 9)
  })

  it('labels a card with the currency its rates are in, USD unlabelled', () => {
    const yuan = compileTokenCard({ input_tokens: 20 / 1e6 }, [], source, {
      currency: 'CNY',
    })
    if (!yuan) throw new Error('did not compile')
    const usd = compile({ input_tokens: 20 / 1e6 })
    // One representation: the price wrapper. A USD card has none, and
    // naming USD adds none, so it stays what 0.1.0 already reads.
    expect(yuan).toEqual({ ...usd, price: { currency: ['CNY', usd.price] } })
    expect(
      compileTokenCard({ input_tokens: 20 / 1e6 }, [], source, {
        currency: 'USD',
      }),
    ).toEqual(usd)
    expect(rateCardSchema.safeParse(yuan).success).toBe(true)
    expect(cardCurrency(yuan)).toBe('CNY')
    expect(price(yuan, {}, { input_tokens: 1e6 })).toBe(
      price(usd, {}, { input_tokens: 1e6 }),
    )
  })

  it('prices priority and flex from their own sheets and refuses a tier the card does not publish', () => {
    const card = compileTokenCard(
      { input_tokens: 2e-6, output_tokens: 8e-6 },
      [{ minPromptTokens: 272_000, rates: { input_tokens: 4e-6 } }],
      source,
      {
        serviceTiers: {
          priority: {
            rates: { input_tokens: 4e-6, output_tokens: 16e-6 },
            tiers: [
              { minPromptTokens: 272_000, rates: { input_tokens: 8e-6 } },
            ],
          },
          flex: { rates: { input_tokens: 1e-6, output_tokens: 4e-6 } },
        },
      },
    )
    if (!card) throw new Error('did not compile')
    expect(card.inputs.service_tier).toMatchObject({
      bound: 'request',
      kind: 'enum',
      values: ['standard', 'priority', 'flex'],
      default: 'standard',
    })
    const at = (service_tier: string, input_tokens: number) =>
      price(card, { service_tier }, { input_tokens, output_tokens: 0 })
    // 272k is the threshold; a million tokens is already the long sheet.
    expect(at('standard', 1_000)).toBeCloseTo(1_000 * 2e-6, 9)
    expect(at('standard', 272_001)).toBeCloseTo(272_001 * 4e-6, 9)
    // Flex publishes no long-context re-quote, so the short rate holds.
    expect(at('flex', 272_001)).toBeCloseTo(272_001 * 1e-6, 9)
    expect(at('priority', 1_000)).toBeCloseTo(1_000 * 4e-6, 9)
    expect(at('priority', 272_001)).toBeCloseTo(272_001 * 8e-6, 9)
    // Omitted tier is the default, standard.
    expect(
      price(card, {}, { input_tokens: 1_000, output_tokens: 0 }),
    ).toBeCloseTo(0.002)
    const standardOnly = compile({ input_tokens: 2e-6, output_tokens: 8e-6 })
    expect(() =>
      price(
        standardOnly,
        { service_tier: 'priority' },
        { input_tokens: 1, output_tokens: 0 },
      ),
    ).toThrow(expect.objectContaining({ code: 'missing-key' }))
    expect(() =>
      price(
        standardOnly,
        { service_tier: 'batch' },
        { input_tokens: 1, output_tokens: 0 },
      ),
    ).toThrow(expect.objectContaining({ code: 'bad-input' }))
  })

  it('is null when nothing is priced', () => {
    expect(compileTokenCard({}, [], source)).toBeNull()
    expect(
      compileTokenCard({ input_tokens: 0, output_tokens: 0 }, [], source),
    ).toBeNull()
    expect(compileTokenCard({ input_tokens: -1e-6 }, [], source)).toBeNull()
    expect(
      compileTokenCard({ input_tokens: Number.NaN }, [], source),
    ).toBeNull()
  })
})
