/**
 * ElevenLabs API list prices (issues #120, #757), from
 * https://elevenlabs.io/pricing/api. Dollar prices are the same on every
 * plan. The FAQ states each product, and the product cards above it state
 * the same numbers. A card that disagrees with the FAQ, or a product this
 * parser prices that the page stops naming, throws. The poll then keeps
 * the stored card (`tryDocs`).
 *
 * Voice Design (`eleven_ttv_v3`, `eleven_multilingual_ttv_v2`) is not on
 * this page. The help centre bills it in credits for the preview text, and
 * credits convert at a plan-specific rate, so no dollar card is compiled.
 *
 * Levers `POST /v1/estimate` reads:
 * - Text to Speech: `usage.characters`, the length of the request `text`
 *   (or, for dialogue, the sum of `inputs[].text`). The same model is
 *   called on more than one route, and only one of those fields is on the
 *   bound schema, so the count is a usage lever.
 * - Music: `request.music_length_ms`. A compose that omits it lets the
 *   model pick a length, which this page does not price.
 * - Sound effects: `request.duration_seconds`.
 * - Speech to text, voice changer: `usage.seconds` of the audio. The
 *   request carries the file, not its duration.
 * - Voice Isolator: the same `usage.seconds`. The product card caps a file
 *   at one hour, and that cap is the estimate when the caller omits the
 *   duration (a hold, named `estimated`, not the billed price).
 *
 * Music's "$1.50 per finetune" is a separate call, not part of compose.
 * Speech-to-text add-ons (keyterms, transcript editing) are left off: the
 * base hourly rate is the model's price.
 */
import { compileUnitCard, price } from '@modelschemas/rate-card'
import type { RateCard } from '@modelschemas/rate-card'

import { tagDocsFacts } from './fact-sources.ts'
import type { cachedDocs } from './model-facts.ts'
import { fetchText, sha256Text } from './types.ts'
import type { ModelInfo } from './types.ts'

export const ELEVENLABS_PRICING_URL = 'https://elevenlabs.io/pricing/api'

/** Catalog id for Voice Isolator. The route has no `model_id`. */
export const ELEVENLABS_ISOLATOR_ID = 'audio_isolation'

const TTS_STANDARD = [
  'eleven_v4',
  'eleven_v3',
  'eleven_multilingual_v2',
] as const

const TTS_TURBO = [
  'eleven_v4_turbo',
  'eleven_v3_conversational',
  'eleven_flash_v2_5',
  'eleven_flash_v2',
  'eleven_turbo_v2_5',
  'eleven_turbo_v2',
] as const

const STT_BATCH = ['scribe_v3', 'scribe_v2', 'scribe_v2_medical'] as const

const STT_REALTIME = ['scribe_v3_live', 'scribe_v2_realtime'] as const

const MUSIC = ['music_v1', 'music_v2', 'music_v2_5'] as const

const SOUND = ['eleven_text_to_sound_v2', 'eleven_text_to_sound_v3'] as const

const VOICE_CHANGER = [
  'eleven_multilingual_sts_v2',
  'eleven_english_sts_v2',
] as const

interface ProductCard {
  usd: number
  unit: '1K characters' | 'hour' | 'minute'
}

interface ParsedPrices {
  ttsStandard: number
  ttsTurbo: number
  sttBatch: number
  sttRealtime: number
  musicPerMinute: number
  audioPerMinute: number
  /** Voice Isolator file cap, in seconds, when the product card states one. */
  isolatorCapSeconds: number | null
  quotes: {
    tts: string
    stt: string
    music: string
    audio: string
  }
}

function visibleText(page: string): string {
  return page
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

function must(text: string, re: RegExp, label: string): RegExpMatchArray {
  const all = [...text.matchAll(new RegExp(re.source, 'g'))]
  if (all.length !== 1) {
    throw new Error(
      `elevenlabs pricing: ${label} matched ${String(all.length)} times`,
    )
  }
  const match = all[0]
  if (!match) throw new Error(`elevenlabs pricing: ${label} missing`)
  return match
}

function money(raw: string, label: string): number {
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`elevenlabs pricing: ${label} is not a price (${raw})`)
  }
  return value
}

/** One product-card headline per name. Later names must not be prefixes. */
const CARD_NAMES = [
  'v4 Turbo',
  'v3 Conversational',
  'Flash / Turbo',
  'v2 Multilingual',
  'Scribe v3 Live',
  'Scribe v2 Medical',
  'Scribe v2 Realtime',
  'Scribe v3',
  'Scribe v2',
  'Voice Isolator',
  'Voice Changer',
  'Sound Effects',
  'v4',
  'v3',
  'Music',
] as const

function productCards(text: string): Map<string, ProductCard> {
  const names = CARD_NAMES.join('|')
  const re = new RegExp(
    `(${names}) [A-Za-z ]+?(?:New )?\\$(\\d+(?:\\.\\d+)?) Price per (1K characters|hour|minute) Get started`,
    'g',
  )
  const out = new Map<string, ProductCard>()
  for (const match of text.matchAll(re)) {
    const name = match[1]
    const usd = match[2]
    const unit = match[3]
    if (
      !name ||
      !usd ||
      (unit !== '1K characters' && unit !== 'hour' && unit !== 'minute')
    ) {
      continue
    }
    const stated = money(usd, name)
    const prior = out.get(name)
    if (prior && (prior.usd !== stated || prior.unit !== unit)) {
      throw new Error(
        `elevenlabs pricing: ${name} is stated as ${String(prior.usd)} ${prior.unit} and ${String(stated)} ${unit}`,
      )
    }
    out.set(name, { usd: stated, unit })
  }
  for (const name of CARD_NAMES) {
    if (!out.has(name)) {
      throw new Error(`elevenlabs pricing: no product card for ${name}`)
    }
  }
  return out
}

function same(
  card: ProductCard | undefined,
  usd: number,
  unit: ProductCard['unit'],
  label: string,
): void {
  if (!card || card.usd !== usd || card.unit !== unit) {
    throw new Error(
      `elevenlabs pricing: ${label} card ${JSON.stringify(card ?? null)} disagrees with the FAQ ($${String(usd)} per ${unit})`,
    )
  }
}

/**
 * The published list prices. Throws when a priced product is missing or
 * its card disagrees with the FAQ.
 */
export function parseElevenLabsPrices(page: string): ParsedPrices {
  const text = visibleText(page)
  const cards = productCards(text)
  const tts = must(
    text,
    /The Text to Speech API costs \$(\d+(?:\.\d+)?) per 1,000 characters on Eleven v4\s*,\s*v3, and Multilingual v2, and \$(\d+(?:\.\d+)?) on Eleven v4 Turbo, v3 Conversational, and Flash and Turbo models\./,
    'text to speech FAQ',
  )
  const stt = must(
    text,
    /Batch transcription with Scribe v3, Scribe v2 or Scribe v2 Medical costs \$(\d+(?:\.\d+)?) per hour\. Realtime with Scribe v3 Live or Scribe v2 Realtime costs \$(\d+(?:\.\d+)?) per hour\./,
    'speech to text FAQ',
  )
  const music = must(
    text,
    /Eleven Music is \$(\d+(?:\.\d+)?) per minute plus \$1\.50 per finetune\. Sound Effects, Voice Changer and Voice Isolator are each \$(\d+(?:\.\d+)?) per minute\./,
    'music and audio FAQ',
  )
  const ttsStandard = money(tts[1] ?? '', 'text to speech')
  const ttsTurbo = money(tts[2] ?? '', 'text to speech turbo')
  const sttBatch = money(stt[1] ?? '', 'speech to text')
  const sttRealtime = money(stt[2] ?? '', 'speech to text realtime')
  const musicPerMinute = money(music[1] ?? '', 'music')
  const audioPerMinute = money(music[2] ?? '', 'sound effects')
  same(cards.get('v4'), ttsStandard, '1K characters', 'v4')
  same(cards.get('v3'), ttsStandard, '1K characters', 'v3')
  same(
    cards.get('v2 Multilingual'),
    ttsStandard,
    '1K characters',
    'v2 Multilingual',
  )
  same(cards.get('v4 Turbo'), ttsTurbo, '1K characters', 'v4 Turbo')
  same(
    cards.get('v3 Conversational'),
    ttsTurbo,
    '1K characters',
    'v3 Conversational',
  )
  same(cards.get('Flash / Turbo'), ttsTurbo, '1K characters', 'Flash / Turbo')
  same(cards.get('Scribe v3'), sttBatch, 'hour', 'Scribe v3')
  same(cards.get('Scribe v2'), sttBatch, 'hour', 'Scribe v2')
  same(cards.get('Scribe v2 Medical'), sttBatch, 'hour', 'Scribe v2 Medical')
  same(cards.get('Scribe v3 Live'), sttRealtime, 'hour', 'Scribe v3 Live')
  same(
    cards.get('Scribe v2 Realtime'),
    sttRealtime,
    'hour',
    'Scribe v2 Realtime',
  )
  same(cards.get('Music'), musicPerMinute, 'minute', 'Music')
  same(cards.get('Sound Effects'), audioPerMinute, 'minute', 'Sound Effects')
  same(cards.get('Voice Changer'), audioPerMinute, 'minute', 'Voice Changer')
  same(cards.get('Voice Isolator'), audioPerMinute, 'minute', 'Voice Isolator')
  const cap = /Files up to 500MB\/(\d+) hours? long/.exec(text)
  const hours = cap?.[1] ? Number(cap[1]) : null
  if (cap && (hours === null || !Number.isInteger(hours) || hours <= 0)) {
    throw new Error('elevenlabs pricing: unreadable Voice Isolator file cap')
  }
  return {
    ttsStandard,
    ttsTurbo,
    sttBatch,
    sttRealtime,
    musicPerMinute,
    audioPerMinute,
    isolatorCapSeconds: hours === null ? null : hours * 3600,
    quotes: {
      tts: tts[0],
      stt: stt[0],
      music: music[0],
      audio: music[0],
    },
  }
}

/** USD per single unit, without binary noise (`0.15 / 60`). */
function usdPer(amount: number, units: number): number {
  return Number((amount / units).toPrecision(12))
}

function unitCard(
  param: string,
  bound: 'request' | 'usage',
  perUnit: number,
  example: { value: number; usd: number; quote: string },
  source: RateCard['source'],
): RateCard {
  const card = compileUnitCard(
    { quantity: { param, bound }, rates: perUnit },
    source,
  )
  if (!card) {
    throw new Error(`elevenlabs pricing: unusable rate for ${param}`)
  }
  card.examples = [
    {
      params: { [param]: example.value },
      usd: example.usd,
      quote: example.quote,
    },
  ]
  const checked = price(
    card,
    card.examples[0]?.params ?? {},
    card.examples[0]?.params ?? {},
  )
  if (Math.abs(checked - example.usd) > example.usd * 0.01) {
    throw new Error(
      `elevenlabs pricing: ${param} example priced ${String(checked)}, expected ${String(example.usd)}`,
    )
  }
  return card
}

/** One card per model id the page prices, including `audio_isolation`. */
export function compileElevenLabsCards(
  page: string,
  source: RateCard['source'],
): Record<string, RateCard> {
  const prices = parseElevenLabsPrices(page)
  const out: Record<string, RateCard> = {}
  const characters = (usdPerThousand: number) =>
    unitCard(
      'characters',
      'usage',
      usdPer(usdPerThousand, 1000),
      { value: 1000, usd: usdPerThousand, quote: prices.quotes.tts },
      source,
    )
  const standard = characters(prices.ttsStandard)
  const turbo = characters(prices.ttsTurbo)
  for (const id of TTS_STANDARD) out[id] = standard
  for (const id of TTS_TURBO) out[id] = turbo

  const seconds = (usdPerHour: number) =>
    unitCard(
      'seconds',
      'usage',
      usdPer(usdPerHour, 3600),
      { value: 3600, usd: usdPerHour, quote: prices.quotes.stt },
      source,
    )
  const batch = seconds(prices.sttBatch)
  const realtime = seconds(prices.sttRealtime)
  for (const id of STT_BATCH) out[id] = batch
  for (const id of STT_REALTIME) out[id] = realtime

  const musicCard = unitCard(
    'music_length_ms',
    'request',
    usdPer(prices.musicPerMinute, 60_000),
    { value: 60_000, usd: prices.musicPerMinute, quote: prices.quotes.music },
    source,
  )
  for (const id of MUSIC) out[id] = musicCard

  const perMinute = unitCard(
    'seconds',
    'usage',
    usdPer(prices.audioPerMinute, 60),
    { value: 60, usd: prices.audioPerMinute, quote: prices.quotes.audio },
    source,
  )
  const sound = unitCard(
    'duration_seconds',
    'request',
    usdPer(prices.audioPerMinute, 60),
    { value: 60, usd: prices.audioPerMinute, quote: prices.quotes.audio },
    source,
  )
  for (const id of SOUND) out[id] = sound
  for (const id of VOICE_CHANGER) out[id] = perMinute

  const isolator = unitCard(
    'seconds',
    'usage',
    usdPer(prices.audioPerMinute, 60),
    { value: 60, usd: prices.audioPerMinute, quote: prices.quotes.audio },
    source,
  )
  if (prices.isolatorCapSeconds !== null) {
    const input = isolator.inputs.seconds
    if (!input || input.kind !== 'number') {
      throw new Error('elevenlabs pricing: isolator card has no seconds lever')
    }
    input.estimate = {
      inputs: {},
      value: prices.isolatorCapSeconds,
      source: { url: source.url, hash: source.hash },
    }
  }
  out[ELEVENLABS_ISOLATOR_ID] = isolator
  return out
}

type PricedFacts = Pick<ModelInfo, 'pricing' | 'factSources'>

export async function elevenLabsModelPricing(
  kv: KVNamespace | undefined,
  cached: typeof cachedDocs,
): Promise<(rawId: string) => PricedFacts> {
  const doc = await cached(kv, ELEVENLABS_PRICING_URL, async () => {
    const page = await fetchText(ELEVENLABS_PRICING_URL)
    const extractedAt = new Date().toISOString()
    const source = {
      url: ELEVENLABS_PRICING_URL,
      hash: await sha256Text(page),
      extractedAt,
    }
    return {
      cards: compileElevenLabsCards(page, source),
      hash: source.hash,
    }
  })
  return (rawId) => {
    const pricing = doc.cards[rawId]
    if (!pricing) return {}
    return {
      pricing,
      factSources: tagDocsFacts({ pricing }, ELEVENLABS_PRICING_URL, doc.hash),
    }
  }
}
