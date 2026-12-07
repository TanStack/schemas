/**
 * Seed Audio 1.5 prices from the ModelArk pricing page's "Audio generation
 * models" section. The Lark pricing document this repo already parses does
 * not have to name the row: this markdown page does, and a miss here keeps
 * the stored card (`unavailable`) rather than letting the Lark clearer call
 * the id unnamed.
 *
 * Five task rates, USD per minute of `usage.duration_ms`. The task is not a
 * request field. There is no default: a single rate would bill the wrong
 * task. Separation's `duration_ms` already sums output tracks (a composite
 * track counts as one, max 360s × 6), so the card does not multiply by a
 * track count again.
 */
import type { Expr, RateCard } from '@modelschemas/rate-card'
import { z } from 'zod'

import { tagDocsFacts } from './fact-sources.ts'
import { tryDocs, unavailable } from './model-facts.ts'
import type { DocsRun } from './model-facts.ts'
import { fetchText, sha256Text } from './types.ts'
import type { ModelInfo } from './types.ts'

export const BYTEPLUS_AUDIO_GENERATION_PRICING_URL =
  'https://ai.byteplus.com/ark/region:ap-southeast-1/docs/model-pricing.md'

export const SEED_AUDIO_15_ID = 'dola-seed-audio-1-5-261128'
/** The "Model name" cell, as the page writes it (not the API id). */
const PAGE_MODEL = 'Dola-Seed-Audio-1.5'

/** Card enum, in the order the pricing table states the tasks. */
export const SEED_AUDIO_15_TASKS = [
  'text-to-audio',
  'multimodal-reference-without-video',
  'multimodal-reference-with-video',
  'video-translation-and-dubbing',
  'audio-track-separation',
] as const

const TASK_BY_LABEL: Record<string, (typeof SEED_AUDIO_15_TASKS)[number]> = {
  'text-to-audio': 'text-to-audio',
  'multimodal reference-to-audio (input without video)':
    'multimodal-reference-without-video',
  'multimodal reference-to-audio (input with video)':
    'multimodal-reference-with-video',
  'video translation and dubbing': 'video-translation-and-dubbing',
  'audio track separation': 'audio-track-separation',
}

export interface SeedAudio15Rates {
  usdPerMinute: Record<(typeof SEED_AUDIO_15_TASKS)[number], number>
}

/** The audio section only. A section that does not state every task throws. */
export function parseSeedAudio15Rates(markdown: string): SeedAudio15Rates {
  const section = markdown
    .split(/\n(?=## )/)
    .find((part) => part.startsWith('## Audio generation models'))
  if (!section) {
    throw new Error(
      'byteplus audio generation pricing: no "Audio generation models" section',
    )
  }
  if (!section.includes('usage.duration_ms')) {
    throw new Error(
      'byteplus audio generation pricing: section does not bill usage.duration_ms',
    )
  }
  if (
    !section.includes(
      'Audio track separation is billed separately for each output track',
    ) ||
    !section.includes('composite track counts as one output track')
  ) {
    throw new Error(
      'byteplus audio generation pricing: separation billing rule is not the published one',
    )
  }
  const rates: Partial<SeedAudio15Rates['usdPerMinute']> = {}
  let model = ''
  for (const line of section.split('\n')) {
    if (!line.startsWith('|')) continue
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim())
    const [rawModel, rawTask, rawPrice] = cells
    if (!rawModel || !rawTask || /^:?-+:?$/.test(rawModel)) continue
    if (/^model name$/i.test(rawModel)) {
      // The card divides by 60000: a header in another unit must not price.
      if (!/per minute/i.test(rawPrice ?? '')) {
        throw new Error(
          `byteplus audio generation pricing: price column is not per minute "${line}"`,
        )
      }
      continue
    }
    model = rawModel === '^^' ? model : rawModel
    if (model !== PAGE_MODEL) continue
    const task = TASK_BY_LABEL[rawTask.toLowerCase()]
    const usd = /^\$(\d+(?:\.\d+)?)$/.exec(rawPrice ?? '')
    if (!task || !usd) {
      throw new Error(
        `byteplus audio generation pricing: unreadable row "${line}"`,
      )
    }
    if (rates[task] !== undefined) {
      throw new Error(
        `byteplus audio generation pricing: repeated task ${task}`,
      )
    }
    rates[task] = Number(usd[1])
  }
  const usdPerMinute = {} as SeedAudio15Rates['usdPerMinute']
  for (const task of SEED_AUDIO_15_TASKS) {
    const usd = rates[task]
    if (usd === undefined || usd <= 0) {
      throw new Error(
        `byteplus audio generation pricing: missing ${task} for ${PAGE_MODEL}`,
      )
    }
    usdPerMinute[task] = usd
  }
  return { usdPerMinute }
}

/** `duration_ms / 60000 ×` the task's per-minute rate. No default task. */
export function compileSeedAudio15Card(
  rates: SeedAudio15Rates,
  source: RateCard['source'],
): RateCard {
  const table: Record<string, number> = {}
  for (const task of SEED_AUDIO_15_TASKS) {
    table[task] = rates.usdPerMinute[task]
  }
  const perMinute: Expr = {
    lookup: { table: 'rate', keys: [{ var: 'task' }] },
  }
  return {
    inputs: {
      duration_ms: { param: 'duration_ms', bound: 'usage', kind: 'number' },
      task: {
        param: 'task',
        bound: 'usage',
        kind: 'enum',
        values: [...SEED_AUDIO_15_TASKS],
      },
    },
    tables: { rate: table },
    price: { '*': [{ '/': [{ var: 'duration_ms' }, 60000] }, perMinute] },
    examples: [],
    source,
  }
}

type AudioFacts = Pick<
  ModelInfo,
  'pricing' | 'factSources' | 'absent' | 'serverTools'
>

const AUDIO_PAGE = z.object({
  rates: z.object({
    usdPerMinute: z.object({
      'text-to-audio': z.number(),
      'multimodal-reference-without-video': z.number(),
      'multimodal-reference-with-video': z.number(),
      'video-translation-and-dubbing': z.number(),
      'audio-track-separation': z.number(),
    }),
  }),
  hash: z.string(),
  extractedAt: z.string(),
})

/** Card for Seed Audio 1.5; null for every other id. */
export async function byteplusAudioGenerationPricing(
  run: DocsRun,
  kv?: KVNamespace,
): Promise<(rawId: string) => AudioFacts | null> {
  const page = await tryDocs(
    run,
    BYTEPLUS_AUDIO_GENERATION_PRICING_URL,
    (cached) =>
      cached<{
        rates: SeedAudio15Rates
        hash: string
        extractedAt: string
      }>(
        kv,
        BYTEPLUS_AUDIO_GENERATION_PRICING_URL,
        async () => {
          const markdown = await fetchText(
            BYTEPLUS_AUDIO_GENERATION_PRICING_URL,
          )
          return {
            rates: parseSeedAudio15Rates(markdown),
            hash: await sha256Text(markdown),
            extractedAt: new Date().toISOString(),
          }
        },
        AUDIO_PAGE,
      ),
  )
  return (rawId) => {
    if (rawId !== SEED_AUDIO_15_ID) return null
    if (!page) return unavailable('pricing')
    const source = {
      url: BYTEPLUS_AUDIO_GENERATION_PRICING_URL,
      hash: page.hash,
      extractedAt: page.extractedAt,
    }
    const pricing = compileSeedAudio15Card(page.rates, source)
    return {
      pricing,
      factSources: tagDocsFacts(
        { pricing },
        BYTEPLUS_AUDIO_GENERATION_PRICING_URL,
        page.hash,
      ),
    }
  }
}
