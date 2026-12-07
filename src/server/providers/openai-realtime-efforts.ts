import { z } from 'zod'

import { cachedDocs, markdownTableRows } from './model-facts.ts'
import { fetchText, sha256Text } from './types.ts'
import type { Fetcher } from './us-egress.ts'

export const OPENAI_REALTIME_EFFORT_URL =
  'https://developers.openai.com/api/docs/guides/voice-prompting.md'
export function parseOpenAiRealtimeEfforts(markdown: string): {
  rawId: string
  efforts: string[]
} {
  const prose = markdown.replace(/```[\s\S]*?```/g, '')
  const section = prose.match(
    /^## Set reasoning effort\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/m,
  )?.[1]
  const rawId = section?.match(
    /^`([a-z0-9.-]+)` can trade latency for deeper reasoning\./m,
  )?.[1]
  const rows = markdownTableRows(section ?? '')
  const header = rows.shift()
  if (!rawId || header?.length !== 3 || header[0] !== 'Effort' || !rows.length)
    throw new Error('openai realtime effort guide: model/table unreadable')
  const efforts = rows.map((row) => {
    const level = row[0]?.match(/^`([a-z]+)`$/)?.[1]
    if (row.length !== 3 || !level || !row[1] || !row[2])
      throw new Error('openai realtime effort guide: malformed effort row')
    return level
  })
  if (new Set(efforts).size !== efforts.length)
    throw new Error('openai realtime effort guide: duplicate efforts')
  return { rawId, efforts }
}
/** Ids whose listing loads the realtime effort guide. */
export function openaiRealtimeSelects(rawId: string): boolean {
  return rawId.includes('realtime')
}

const REALTIME_EFFORTS = z.object({
  rawId: z.string(),
  efforts: z.array(z.string()),
  hash: z.string(),
})

export async function openaiRealtimeEfforts(
  rawIds: ReadonlyArray<string>,
  kv?: KVNamespace,
  cached: typeof cachedDocs = cachedDocs,
  fetcher: Fetcher = fetch,
) {
  // Model names select an own guide; its literal model ID alone binds the result.
  if (!rawIds.some(openaiRealtimeSelects)) return null
  return cached(
    kv,
    OPENAI_REALTIME_EFFORT_URL,
    async () => {
      const markdown = await fetchText(
        OPENAI_REALTIME_EFFORT_URL,
        { signal: AbortSignal.timeout(20_000) },
        fetcher,
      )
      return {
        ...parseOpenAiRealtimeEfforts(markdown),
        hash: await sha256Text(markdown),
      }
    },
    REALTIME_EFFORTS,
  )
}
