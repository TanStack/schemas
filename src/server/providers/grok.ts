/**
 * xAI Grok — first-party OpenAPI 3.1 spec at docs.x.ai/openapi.json
 * (public). Provider id `grok` matches the @tanstack/ai-grok adapter even
 * though xAI titles the spec "xAI's REST API".
 */
import { z } from 'zod'

import { compileTokenCard, compileUnitCard } from '@modelschemas/rate-card'
import type { Expr, RateCard, UnitCardSpec } from '@modelschemas/rate-card'

import type { Activity } from '#/db/schema.ts'
import { modelReasoningSchema } from '#/server/api-schemas.ts'
import { bearerConnect } from './connect.ts'
import {
  displayNameFromRawId,
  grokGenerationEndpointId,
  grokModelActivity,
} from './model-meta.ts'
import {
  NO_FACTS,
  assertParsed,
  cachedDocs,
  docsReport,
  docsRun,
  mapConcurrent,
  markdownSection,
  markdownTableRows,
  tokenCount,
  tryDocs,
  unavailable,
} from './model-facts.ts'
import type { DocsRun, ModelFacts } from './model-facts.ts'
import { fetchJson, fetchText, sha256Text, skippedResult } from './types.ts'
import type {
  ListModelsResult,
  ModelFact,
  ModelInfo,
  ModelReasoning,
  OpenApiDocument,
  ProviderConfig,
  ProviderSecrets,
  SpecFetchResult,
} from './types.ts'

const GROK_OPENAPI_URL = 'https://docs.x.ai/openapi.json'
const GROK_MODELS_URL = 'https://api.x.ai/v1/models'
/**
 * First-party extras: per-family model endpoints carry modalities (and
 * prices — a separate PR). Context windows are only in the docs, served
 * as markdown with a `| Model | Context | … |` table.
 */
const GROK_LANGUAGE_MODELS_URL = 'https://api.x.ai/v1/language-models'
const GROK_IMAGE_MODELS_URL = 'https://api.x.ai/v1/image-generation-models'
const GROK_VIDEO_MODELS_URL = 'https://api.x.ai/v1/video-generation-models'
export const GROK_DOCS_MODELS_URL = 'https://docs.x.ai/docs/models.md'
const GROK_MODEL_PAGE = (id: string) =>
  `https://docs.x.ai/developers/models/${id}.md`

/**
 * A model page's Capabilities bullets: `**Reasoning:** Yes` and
 * `**Reasoning efforts (supported):** `low`, …`. Reasoning is optional only
 * when `none` is listed; a reasoning model whose page names no efforts has
 * no documented knob and stays null. xAI documents no per-model tool list.
 */
export function parseGrokReasoning(markdown: string): ModelReasoning | null {
  const caps = markdownSection(markdown, 'Capabilities')
  if (!/\*\*Reasoning:\*\*\s*Yes/.test(caps)) return null
  const line = caps.match(/\*\*Reasoning efforts \(supported\):\*\*(.+)/)?.[1]
  const efforts = [...(line ?? '').matchAll(/`([a-z]+)`/g)].flatMap((m) =>
    m[1] ? [m[1]] : [],
  )
  if (efforts.length === 0) return null
  return { mode: 'effort', mandatory: !efforts.includes('none'), efforts }
}

/**
 * Reasoning is on, but the page names no effort list. The object stays
 * null; callers record `path: 'silent'` instead of guessing a mode.
 */
export function grokReasoningGap(markdown: string): 'silent' | null {
  if (parseGrokReasoning(markdown)) return null
  return grokReasons(markdown) ? 'silent' : null
}

/** `**Reasoning:** Yes` in the Capabilities bullets, efforts or not. */
export function grokReasons(markdown: string): boolean {
  return /\*\*Reasoning:\*\*\s*Yes/.test(
    markdownSection(markdown, 'Capabilities'),
  )
}

/**
 * A numeric generation cap from the model page. "No text output limit"
 * and price rows ("Output | $6.00") are not caps.
 */
export function parseGrokMaxOutput(markdown: string): number | null {
  const labeled = markdown.match(
    /\*\*(?:Max(?:imum)? output(?: tokens)?|Output limit):\*\*\s*([^\n]+)/i,
  )?.[1]
  if (labeled) return grokOutputLimit(labeled)
  for (const row of markdownTableRows(markdown)) {
    const label = row[0]?.trim() ?? ''
    const value = row[1]?.trim() ?? ''
    if (/^(?:max(?:imum)? output(?: tokens)?|output limit)$/i.test(label)) {
      return grokOutputLimit(value)
    }
  }
  return null
}

function grokOutputLimit(text: string): number | null {
  if (!/\d/.test(text) || /\bno\b/i.test(text) || text.includes('$')) {
    return null
  }
  return tokenCount(text)
}

/** Listing fields that state an output cap. Absent on the live table. */
function listingMaxOutput(m: GrokExtrasModel): number | null {
  for (const key of [
    'max_output_tokens',
    'max_completion_tokens',
    'max_output',
  ]) {
    const value = m[key]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return value
    }
  }
  return null
}

/**
 * The files page: attached files run the `attachment_search` server-side
 * tool, and its "Agentic models only" bullet names the models that can.
 * xAI's other server-side tools (web_search, x_search, code_execution, …)
 * are documented per provider, with no per-model list, so they are not
 * assigned from this page (#409). The bullet is "e.g.", so a model it
 * does not name stays null with no source (#707). The multi-agent guide
 * is the exception: its samples name tool types for the models its
 * Supported models list names.
 */
export const GROK_FILES_DOC_URL = 'https://docs.x.ai/developers/files.md'

/** docs.x.ai redirects here to docs.grok.com. Fetch follows it. */
export const GROK_MULTI_AGENT_URL =
  'https://docs.x.ai/developers/model-capabilities/text/multi-agent.md'

/** Model ids on a model card's `**Aliases:**` bullet. No bullet is none. */
export function parseGrokPageAliases(markdown: string): Array<string> {
  const line = /^[*-] \*\*Aliases:\*\*(.*)$/m.exec(markdown)?.[1] ?? ''
  return [...line.matchAll(/`([a-z0-9][a-z0-9.-]*)`/g)].map(
    (match) => match[1] ?? '',
  )
}

const GROK_FENCE_MODEL =
  /\b(?:model\b["']?\s*[:=]\s*["']|xai\(\s*["'])([a-z0-9][a-z0-9.-]+)["']/g
const GROK_FENCE_TOOL_TYPE = /"type"\s*:\s*"([a-z][a-z0-9_]*)"/g
const GROK_FENCE_SDK_TOOL = /\b([a-z][a-z0-9_]*)\s*:\s*xai\.tools\./g

/**
 * Tool types a multi-agent sample passes for a model the Supported models
 * list names. The "e.g." sentence is not a list: `code_execution` and
 * `collections_search` there are not bound unless a sample passes them.
 * A sample that names two models, a missing list, or no paired sample throws.
 */
export function parseGrokMultiAgentTools(
  markdown: string,
): Record<string, { tools: Array<string>; heading: string }> {
  const heading = markdown.match(/^### Supported models\s*$/m)
  if (!heading) {
    throw new Error('xai multi-agent page: no Supported models list')
  }
  const rest = markdown.slice((heading.index ?? 0) + heading[0].length)
  const next = /^#{2,4} /m.exec(rest)
  const section = next ? rest.slice(0, next.index) : rest
  const listed = [
    ...new Set(
      [...section.matchAll(/`([a-z0-9][a-z0-9.-]*)`/g)].map(
        (match) => match[1] ?? '',
      ),
    ),
  ].filter((id) => id.length > 0)
  if (listed.length === 0) {
    throw new Error('xai multi-agent page: no Supported models list')
  }
  const allowed = new Set(listed)
  const found = new Map<string, { tools: Set<string>; heading: string }>()
  let title = ''
  let fence: Array<string> | null = null
  const take = (block: string) => {
    const tools = [
      ...new Set([
        ...[...block.matchAll(GROK_FENCE_TOOL_TYPE)].map(
          (match) => match[1] ?? '',
        ),
        ...[...block.matchAll(GROK_FENCE_SDK_TOOL)].map(
          (match) => match[1] ?? '',
        ),
      ]),
    ].filter((id) => id.length > 0)
    if (tools.length === 0) return
    const models = [
      ...new Set(
        [...block.matchAll(GROK_FENCE_MODEL)].map((match) => match[1] ?? ''),
      ),
    ].filter((id) => id.length > 0)
    if (models.length > 1) {
      throw new Error(
        `xai multi-agent page: one sample names ${models.join(', ')}`,
      )
    }
    const model = models[0]
    if (!model || !allowed.has(model)) return
    if (!title) {
      throw new Error('xai multi-agent page: sample has no heading')
    }
    const row = found.get(model) ?? { tools: new Set<string>(), heading: title }
    for (const tool of tools) row.tools.add(tool)
    found.set(model, row)
  }
  for (const line of markdown.split('\n')) {
    if (fence) {
      if (!line.startsWith('```')) {
        fence.push(line)
        continue
      }
      take(fence.join('\n'))
      fence = null
      continue
    }
    if (line.startsWith('```')) {
      fence = []
      continue
    }
    const nextTitle = /^#{2,3} (.+)$/.exec(line)?.[1]?.trim()
    if (nextTitle) title = nextTitle
  }
  if (found.size === 0) {
    throw new Error(
      'xai multi-agent page: no sample pairs a listed model with a tool type',
    )
  }
  return Object.fromEntries(
    [...found].map(([model, row]) => [
      model,
      { tools: [...row.tools].sort(), heading: row.heading },
    ]),
  )
}

/**
 * The files page's statement: the tool id it says attachments activate,
 * and the models its "**Agentic models only**" bullet names. Either one
 * missing, or the page naming two different tool ids, throws.
 */
export function parseGrokFileTool(markdown: string): {
  tool: string
  models: Array<string>
} {
  const tools = new Set(
    [
      ...markdown.matchAll(
        /activates the `([a-z][a-z0-9_]*)` (?:\[?server-side tool|tool)/g,
      ),
    ].map((match) => match[1] ?? ''),
  )
  const line = /^\* \*\*Agentic models only\*\*:(.*)$/m.exec(markdown)?.[1]
  const models = [...(line ?? '').matchAll(/`([a-z0-9][a-z0-9.-]*)`/g)].map(
    (match) => match[1] ?? '',
  )
  const [tool] = tools
  if (!tool || tools.size !== 1) {
    throw new Error('xai files page: no single attachment tool id')
  }
  if (models.length === 0) {
    throw new Error('xai files page: no Agentic models only list')
  }
  return { tool, models }
}

/**
 * xAI tags every operation `v1`, so classify by path. The text-generation
 * surface spans the OpenAI-compatible endpoints (chat/completions,
 * completions, responses) and the Anthropic-compatible ones (messages,
 * complete). Files and document search are platform endpoints.
 */
function classify(path: string): Activity | null {
  if (
    path === '/v1/chat/completions' ||
    path === '/v1/completions' ||
    path === '/v1/complete' ||
    path === '/v1/messages' ||
    path === '/v1/responses' ||
    path === '/v1/tokenize-text'
  ) {
    return 'chat'
  }
  if (path.startsWith('/v1/images/')) return 'image'
  if (path.startsWith('/v1/videos/')) return 'video'
  if (path === '/v1/embeddings') return 'embeddings'
  return null
}

async function fetchSpec(_env: ProviderSecrets): Promise<SpecFetchResult> {
  const text = await fetchText(GROK_OPENAPI_URL)
  const spec = JSON.parse(text) as OpenApiDocument
  return {
    specs: [withGrokEditLimits(withGrokImageQuality(spec))],
    sources: [{ url: GROK_OPENAPI_URL, hash: await sha256Text(text) }],
    outputStrategy: 'post-200',
  }
}

interface GrokModelList {
  data?: Array<{ id: string; created?: number }>
}

interface GrokExtrasModel {
  id: string
  aliases?: Array<string>
  input_modalities?: Array<string>
  output_modalities?: Array<string>
  long_context_threshold?: number
  [price: string]: unknown
}

/**
 * xAI quotes every price as an integer in units of 1e-10 USD per token
 * (`prompt_text_token_price: 12500` is $1.25 / 1M tokens, the rate its
 * docs table publishes). `*_long_context` fields re-quote the whole
 * request once the prompt reaches `long_context_threshold`.
 */
const XAI_PRICE_UNIT = 1e-10

const GROK_PRICE_LEVERS: Record<string, string> = {
  prompt_text_token_price: 'input_tokens',
  cached_prompt_text_token_price: 'cache_read_tokens',
  prompt_image_token_price: 'image_tokens',
  completion_text_token_price: 'output_tokens',
  search_price: 'web_searches',
}

function grokRates(m: GrokExtrasModel, suffix = ''): Record<string, number> {
  const rates: Record<string, number> = {}
  for (const [field, lever] of Object.entries(GROK_PRICE_LEVERS)) {
    const value = m[`${field}${suffix}`]
    if (typeof value === 'number') rates[lever] = value * XAI_PRICE_UNIT
  }
  return rates
}

/**
 * `quality` is a documented `/v1/images/generations` field that
 * docs.x.ai/openapi.json omits: the image generation guide names `low`,
 * `medium`, and `auto`, and xai-sdk-ts adds it to `ImageGenerateParams`
 * by hand (src/types.ts `ImageRequestFields`). Add it so the bound schema
 * admits what the API accepts and the image card's lever is a request
 * field.
 */
const GROK_IMAGE_QUALITY = {
  type: ['string', 'null'],
  enum: ['low', 'medium', 'auto'],
  description:
    'Generation quality. Defaults to `auto`, which serves `low` for generation and `medium` for editing; images are billed at the quality served. Only supported by grok-imagine-image-2.0. Documented in the image generation guide and the official TypeScript SDK, absent from docs.x.ai/openapi.json.',
}

export function withGrokImageQuality(spec: OpenApiDocument): OpenApiDocument {
  for (const name of ['GenerateImageRequest', 'EditImageRequest']) {
    const schema = spec.components?.schemas?.[name] as
      | { properties?: Record<string, unknown> }
      | undefined
    const properties = schema?.properties
    if (properties && !('quality' in properties)) {
      properties.quality = GROK_IMAGE_QUALITY
    }
  }
  return spec
}

/**
 * The multi-image editing guide says one edit takes at most five source
 * images. docs.x.ai/openapi.json leaves `images` unbounded.
 * https://docs.x.ai/developers/model-capabilities/images/multi-image-editing
 */
const GROK_EDIT_MAX_IMAGES = 5

export function withGrokEditLimits(spec: OpenApiDocument): OpenApiDocument {
  const schema = spec.components?.schemas?.EditImageRequest as
    | {
        properties?: Record<string, { description?: string; maxItems?: number }>
      }
    | undefined
  const images = schema?.properties?.images
  if (images && images.maxItems === undefined) {
    images.maxItems = GROK_EDIT_MAX_IMAGES
    const note = 'At most 5 source images (multi-image editing guide).'
    images.description = images.description
      ? `${images.description}\n${note}`
      : note
  }
  return spec
}

/**
 * Image-card levers, outermost first, with the request default. `auto` is
 * the `quality` default; the guide says it serves `low` for generation,
 * and the pricing page's $0.04 for grok-imagine-image-2.0 is the low/1k
 * cell. Images are billed at the quality served.
 */
const GROK_IMAGE_KEYS = [
  { param: 'quality', default: 'auto' },
  { param: 'resolution', default: '1k' },
]

type GrokImageTier = { price_per_image: number } & Record<string, unknown>

/**
 * The listing's (quality, resolution) matrix. `undefined` when there is
 * none; `null` when a tier names a dimension the request cannot state, in
 * which case the flat `image_price` is one cell, not a rate.
 */
function grokImageTiers(
  m: GrokExtrasModel,
): Array<GrokImageTier> | null | undefined {
  const matrix: unknown = m.pricing
  if (!Array.isArray(matrix)) return undefined
  const tiers: Array<GrokImageTier> = []
  for (const tier of matrix) {
    if (typeof tier !== 'object' || tier === null || Array.isArray(tier)) {
      return null
    }
    const { price_per_image, ...dims } = tier as Record<string, unknown>
    if (typeof price_per_image !== 'number') return null
    for (const dim of Object.keys(dims)) {
      if (!GROK_IMAGE_KEYS.some((key) => key.param === dim)) return null
    }
    tiers.push({ price_per_image, ...dims })
  }
  return tiers
}

/**
 * `image` is one object and `images` is a list; the edit API takes one of
 * the two. Both absent is a generation.
 */
function grokInputImageCount(): Expr {
  return { '+': [{ var: 'image' }, { var: 'images' }] }
}

/**
 * `auto` serves `low` for generation and `medium` for editing (image
 * generation guide). The output rate is the quality served.
 */
function grokServedQuality(inputCount: Expr): Expr {
  return {
    if: [
      { '==': [{ var: 'quality' }, 'auto'] },
      { if: [{ '>': [inputCount, 0] }, 'medium', 'low'] },
      { var: 'quality' },
    ],
  }
}

/** `n × rate` as compileUnitCard writes it, or null for any other price. */
function grokUnitPrice(price: RateCard['price']): [Expr, Expr] | null {
  if (typeof price !== 'object' || !('*' in price)) return null
  const pair = price['*']
  if (!Array.isArray(pair) || pair.length !== 2) return null
  const quantity = pair[0]
  const rate = pair[1]
  if (quantity === undefined || rate === undefined) return null
  return [quantity, rate]
}

/**
 * Add the edits terms the unit card cannot say: `auto` follows the quality
 * served, and each input image adds `inputPerImage` when the models page
 * states one. `undefined` leaves the output card unchanged.
 */
function withGrokImageEdits(
  card: RateCard,
  inputPerImage: number | undefined,
): RateCard {
  const table = card.tables.rate
  const servesBoth =
    typeof table === 'object' && 'low' in table && 'medium' in table
  const fee = typeof inputPerImage === 'number' && inputPerImage > 0
  if (!servesBoth && !fee) return card
  const inputCount = grokInputImageCount()
  const unit = grokUnitPrice(card.price)
  if (!unit) throw new Error('grok image card: expected n × rate')
  let output: Expr = { '*': unit }
  if (servesBoth) {
    const rate = unit[1]
    if (
      typeof rate !== 'object' ||
      !('lookup' in rate) ||
      rate.lookup.table !== 'rate' ||
      rate.lookup.keys.length < 1
    ) {
      throw new Error('grok image card: expected a quality lookup')
    }
    output = {
      '*': [
        unit[0],
        {
          lookup: {
            table: 'rate',
            keys: [grokServedQuality(inputCount), ...rate.lookup.keys.slice(1)],
          },
        },
      ],
    }
  }
  return {
    ...card,
    inputs: {
      ...card.inputs,
      image: { param: 'image', kind: 'count' },
      images: { param: 'images', kind: 'count' },
    },
    price: fee
      ? { '+': [output, { '*': [inputCount, inputPerImage] }] }
      : output,
  }
}

/** The listing's output card, before edit terms. Null when it cannot price. */
async function grokListedImageCard(
  m: GrokExtrasModel,
  tiers: Array<GrokImageTier> | undefined,
  source: (payload: unknown) => Promise<RateCard['source']>,
): Promise<RateCard | null> {
  // `n` defaults to 1 on the request, as it does here.
  const quantity = { param: 'n', bound: 'request' as const, default: 1 }
  if (tiers === undefined) {
    const flat = m.image_price
    if (typeof flat !== 'number') return null
    return compileUnitCard(
      { quantity, rates: flat * XAI_PRICE_UNIT },
      await source({ image_price: flat }),
    )
  }
  const dims = GROK_IMAGE_KEYS.filter((key) =>
    tiers.some((tier) => key.param in tier),
  )
  const rates: Record<string, unknown> = {}
  for (const tier of tiers) {
    let node = rates
    for (const [i, dim] of dims.entries()) {
      const value = tier[dim.param]
      if (typeof value !== 'string') return null
      if (i === dims.length - 1) {
        node[value] = tier.price_per_image * XAI_PRICE_UNIT
      } else {
        node = (node[value] ??= {}) as Record<string, unknown>
      }
    }
  }
  if (dims[0]?.param === 'quality' && rates.low !== undefined) {
    rates.auto ??= rates.low
  }
  const keys = dims.map((dim) => {
    const values = [
      ...new Set(tiers.map((tier) => String(tier[dim.param]))),
      ...(dim.param === 'quality' && rates.auto !== undefined ? ['auto'] : []),
    ]
    return {
      param: dim.param,
      bound: 'request' as const,
      values,
      ...(values.includes(dim.default) && { default: dim.default }),
    }
  })
  return compileUnitCard(
    { quantity, keys, rates: rates as UnitCardSpec['rates'] },
    await source({ pricing: tiers }),
  )
}

/**
 * Per-image card from the model metadata: the (quality, resolution) matrix
 * when the listing publishes one, else the flat `image_price`.
 * `inputPerImage` is USD per source image from the models page (edits).
 */
export async function grokImageCard(
  m: GrokExtrasModel,
  inputPerImage?: number,
): Promise<RateCard | null> {
  const tiers = grokImageTiers(m)
  if (tiers === null) return null
  const listed = await grokListedImageCard(m, tiers, async (payload) => ({
    url: GROK_IMAGE_MODELS_URL,
    hash: await sha256Text(
      JSON.stringify(
        inputPerImage === undefined ? payload : { payload, inputPerImage },
      ),
    ),
    extractedAt: new Date().toISOString(),
  }))
  if (!listed) return null
  return withGrokImageEdits(listed, inputPerImage)
}

/**
 * The models page as HTML. Its `__XAI_PUBLIC_MODELS__` script states each
 * video model's rate per output resolution (the Markdown export and the
 * model metadata state only the 480p rate, #768) and each image model's
 * price per input image (#759).
 */
export const GROK_MODELS_PAGE_URL = 'https://docs.x.ai/developers/models'

interface GrokPublicModel {
  name?: unknown
  aliases?: unknown
  resolutionPricing?: unknown
  pricePerInputImage?: unknown
}

function grokPublicModels(html: string): {
  clusterConfigs?: Array<{
    imageGenerationModels?: Array<GrokPublicModel>
    videoGenerationModels?: Array<GrokPublicModel>
  }>
} {
  const json = html.match(
    /<script>globalThis\.__XAI_PUBLIC_MODELS__=(.*?);?<\/script>/s,
  )?.[1]
  if (json === undefined) {
    throw new Error('xai models page: no __XAI_PUBLIC_MODELS__ payload')
  }
  return JSON.parse(json) as {
    clusterConfigs?: Array<{
      imageGenerationModels?: Array<GrokPublicModel>
      videoGenerationModels?: Array<GrokPublicModel>
    }>
  }
}

/** USD from an xAI tick string. `3e8 * 1e-10` is 0.030000000000000002. */
function grokTicks(value: unknown): number | null {
  // Number('') and Number('  ') are 0. A blank price is unread, not free.
  if (typeof value === 'string' && value.trim() === '') return null
  const ticks =
    typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN
  if (!Number.isFinite(ticks) || ticks < 0) return null
  return ticks / 1e10
}

/**
 * Per-second video rates by `resolution` request value, from the models
 * page payload (`VIDEO_RESOLUTION_720P` at `pricePerSecond: "1400000000"`
 * is 720p at $0.14). Throws on a shape it cannot read, and when two
 * clusters price one model differently.
 */
export function parseGrokVideoPrices(
  html: string,
): Map<string, Record<string, number>> {
  const payload = grokPublicModels(html)
  const out = new Map<string, Record<string, number>>()
  for (const cluster of payload.clusterConfigs ?? []) {
    for (const m of cluster.videoGenerationModels ?? []) {
      const unread = () =>
        new Error(
          `xai models page: unreadable resolutionPricing for ${String(m.name)}`,
        )
      if (typeof m.name !== 'string' || !Array.isArray(m.resolutionPricing)) {
        throw unread()
      }
      const rates: Record<string, number> = {}
      for (const tier of m.resolutionPricing as Array<Record<
        string,
        unknown
      > | null>) {
        const resolution =
          typeof tier?.resolution === 'string'
            ? tier.resolution.match(/^VIDEO_RESOLUTION_(\d+P)$/)?.[1]
            : undefined
        const price = Number(tier?.pricePerSecond)
        if (resolution === undefined || !(price > 0)) throw unread()
        // Divide by 1 / XAI_PRICE_UNIT: `3e8 * 1e-10` is 0.030000000000000002.
        rates[resolution.toLowerCase()] = price / 1e10
      }
      if (Object.keys(rates).length === 0) throw unread()
      const seen = out.get(m.name)
      if (seen && JSON.stringify(seen) !== JSON.stringify(rates)) {
        throw new Error(`xai models page: clusters price ${m.name} differently`)
      }
      out.set(m.name, rates)
    }
  }
  return out
}

/**
 * USD per input image (`pricePerInputImage: "100000000"` is $0.01), keyed
 * by model id and each alias. Throws when a listed image model omits the
 * field or two clusters disagree. A model the page does not list is absent.
 */
export function parseGrokImageInputPrices(html: string): Map<string, number> {
  const payload = grokPublicModels(html)
  const out = new Map<string, number>()
  const put = (id: string, usd: number) => {
    const seen = out.get(id)
    if (seen !== undefined && seen !== usd) {
      throw new Error(
        `xai models page: clusters price ${id} input images differently`,
      )
    }
    out.set(id, usd)
  }
  for (const cluster of payload.clusterConfigs ?? []) {
    for (const m of cluster.imageGenerationModels ?? []) {
      const unread = () =>
        new Error(
          `xai models page: unreadable pricePerInputImage for ${String(m.name)}`,
        )
      const usd = grokTicks(m.pricePerInputImage)
      if (typeof m.name !== 'string' || usd === null) throw unread()
      put(m.name, usd)
      if (m.aliases === undefined) continue
      if (!Array.isArray(m.aliases)) throw unread()
      for (const alias of m.aliases) {
        if (typeof alias !== 'string' || alias.length === 0) throw unread()
        put(alias, usd)
      }
    }
  }
  return out
}

/**
 * Per-second card for a video model, keyed by the request's `resolution`.
 * `480p` is the request default (video generation guide).
 */
export async function grokVideoCard(
  perSecond: Record<string, number> | undefined,
): Promise<RateCard | null> {
  if (perSecond === undefined) return null
  const values = Object.keys(perSecond)
  return compileUnitCard(
    {
      quantity: { param: 'duration', bound: 'request' },
      keys: [
        {
          param: 'resolution',
          bound: 'request',
          values,
          ...(values.includes('480p') && { default: '480p' }),
        },
      ],
      rates: perSecond,
    },
    {
      url: GROK_MODELS_PAGE_URL,
      hash: await sha256Text(JSON.stringify({ perSecond })),
      extractedAt: new Date().toISOString(),
    },
  )
}

/** Per-model token card from the first-party model metadata. */
export async function grokRateCard(
  m: GrokExtrasModel,
): Promise<RateCard | null> {
  const base = grokRates(m)
  if (Object.keys(base).length === 0) return null
  const long = grokRates(m, '_long_context')
  const threshold = m.long_context_threshold
  const tiers =
    typeof threshold === 'number' && Object.keys(long).length > 0
      ? // xAI bills the long-context rate at or above the threshold; the
        // card's tiers are strictly-greater, and token counts are integers.
        [{ minPromptTokens: threshold - 1, rates: { ...base, ...long } }]
      : []
  return compileTokenCard(base, tiers, {
    url: GROK_LANGUAGE_MODELS_URL,
    // Hashing only the priced fields keeps the stored card (and its
    // `extractedAt`) stable across unrelated metadata edits.
    hash: await sha256Text(
      JSON.stringify({ base, long, threshold: threshold ?? null }),
    ),
    extractedAt: new Date().toISOString(),
  })
}

/** Context windows keyed by model id from the docs pricing table. */
export function parseGrokContextWindows(markdown: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const [model = '', context = ''] of markdownTableRows(markdown)) {
    const id = model.replace(/\s*\(.*$/, '').trim()
    if (!id.startsWith('grok-') || !/^[\d,.]+\s*[kKmM]?$/.test(context))
      continue
    const tokens = tokenCount(context)
    if (tokens !== null && !out.has(id)) out.set(id, tokens)
  }
  return out
}

interface GrokHostedTools {
  tools: Array<string>
  models: Array<string>
  hash: string
}

interface GrokMultiAgentTools {
  byModel: Record<string, { tools: Array<string>; heading: string }>
  hash: string
}

const GROK_HOSTED_TOOLS = z.object({
  tools: z.array(z.string()),
  models: z.array(z.string()),
  hash: z.string(),
})

const GROK_MULTI_AGENT_TOOLS = z.object({
  byModel: z.record(
    z.string(),
    z.object({ tools: z.array(z.string()), heading: z.string() }),
  ),
  hash: z.string(),
})

/** The multi-agent guide, or null (a failure is in `docsFailures`). */
function grokMultiAgentTools(
  kv: KVNamespace | undefined,
  run: DocsRun,
): Promise<GrokMultiAgentTools | null> {
  return tryDocs(run, GROK_MULTI_AGENT_URL, (cached) =>
    cached(
      kv,
      GROK_MULTI_AGENT_URL,
      async () => {
        const markdown = await fetchText(GROK_MULTI_AGENT_URL)
        return {
          byModel: parseGrokMultiAgentTools(markdown),
          hash: await sha256Text(markdown),
        }
      },
      GROK_MULTI_AGENT_TOOLS,
    ),
  )
}

/** The files page, or null (a failure is in `docsFailures`). */
function grokHostedTools(
  kv: KVNamespace | undefined,
  run: DocsRun,
): Promise<GrokHostedTools | null> {
  return tryDocs(run, GROK_FILES_DOC_URL, (cached) =>
    cached(
      kv,
      GROK_FILES_DOC_URL,
      async () => {
        const markdown = await fetchText(GROK_FILES_DOC_URL)
        const { tool, models } = parseGrokFileTool(markdown)
        return { tools: [tool], models, hash: await sha256Text(markdown) }
      },
      GROK_HOSTED_TOOLS,
    ),
  )
}

const GROK_CONTEXT_WINDOWS = z.object({
  contexts: z.record(z.string(), z.number()),
})

const GROK_PAGE_PRICES = z.object({
  video: z.record(z.string(), z.record(z.string(), z.number())),
  imageInput: z.record(z.string(), z.number()),
})

const GROK_MODEL_PAGE_FACTS = z.object({
  value: modelReasoningSchema.nullable(),
  reasons: z.boolean(),
  maxOutput: z.number().nullable(),
  aliases: z.array(z.string()),
  hash: z.string(),
})

async function grokModelFacts(
  headers: HeadersInit,
  kv: KVNamespace | undefined,
  run: DocsRun,
): Promise<(rawId: string) => ModelFacts & Pick<ModelInfo, 'absent'>> {
  const extras = (url: string) =>
    fetchJson(url, { headers }) as Promise<{ models?: Array<GrokExtrasModel> }>
  const [language, image, video, docs, hosted, pagePrices, multi] =
    await Promise.all([
      extras(GROK_LANGUAGE_MODELS_URL),
      extras(GROK_IMAGE_MODELS_URL),
      extras(GROK_VIDEO_MODELS_URL),
      cachedDocs(
        kv,
        GROK_DOCS_MODELS_URL,
        async () => {
          const markdown = await fetchText(GROK_DOCS_MODELS_URL)
          const parsed = parseGrokContextWindows(markdown)
          assertParsed(parsed, 'xai models docs')
          return { contexts: Object.fromEntries(parsed) }
        },
        GROK_CONTEXT_WINDOWS,
      ),
      grokHostedTools(kv, run),
      // Null when the page fails to load or parse: image and video rows
      // keep their stored card and the failure is in `docsFailures`.
      tryDocs(run, GROK_MODELS_PAGE_URL, (cached) =>
        cached(
          kv,
          GROK_MODELS_PAGE_URL,
          async () => {
            const html = await fetchText(GROK_MODELS_PAGE_URL)
            const parsedVideo = parseGrokVideoPrices(html)
            const imageInput = parseGrokImageInputPrices(html)
            assertParsed(parsedVideo, 'xai models page video prices')
            assertParsed(imageInput, 'xai models page image input prices')
            return {
              video: Object.fromEntries(parsedVideo),
              imageInput: Object.fromEntries(imageInput),
            }
          },
          GROK_PAGE_PRICES,
        ),
      ),
      grokMultiAgentTools(kv, run),
    ])
  const videoRates = pagePrices === null ? null : pagePrices.video
  const imageInput = pagePrices === null ? null : pagePrices.imageInput
  const byId = new Map<string, GrokExtrasModel>()
  const listedAt = new Map<string, string>()
  for (const [url, list] of [
    [GROK_LANGUAGE_MODELS_URL, language],
    [GROK_IMAGE_MODELS_URL, image],
    [GROK_VIDEO_MODELS_URL, video],
  ] as const) {
    for (const m of list.models ?? []) {
      for (const id of [m.id, ...(m.aliases ?? [])]) {
        byId.set(id, m)
        listedAt.set(id, url)
      }
    }
  }
  const pages = new Map<
    string,
    {
      value: ModelReasoning | null
      reasons?: boolean
      maxOutput: number | null
      aliases: Array<string>
      hash: string
    }
  >()
  await mapConcurrent(language.models ?? [], 8, async (m) => {
    try {
      const page = await cachedDocs(
        kv,
        GROK_MODEL_PAGE(m.id),
        async () => {
          const markdown = await fetchText(GROK_MODEL_PAGE(m.id))
          return {
            value: parseGrokReasoning(markdown),
            reasons: grokReasons(markdown),
            maxOutput: parseGrokMaxOutput(markdown),
            aliases: parseGrokPageAliases(markdown),
            hash: await sha256Text(markdown),
          }
        },
        GROK_MODEL_PAGE_FACTS,
      )
      if (
        !page.value &&
        !page.reasons &&
        page.maxOutput == null &&
        page.aliases.length === 0
      ) {
        return
      }
      for (const id of [m.id, ...(m.aliases ?? []), ...page.aliases]) {
        pages.set(id, page)
      }
    } catch {
      // A missing page leaves reasoning and maxOutput unknown, never a guess.
    }
  })
  const cards = new Map<string, RateCard | null>()
  const imageFeeMiss = new Set<string>()
  for (const m of language.models ?? []) {
    const card = await grokRateCard(m)
    for (const id of [m.id, ...(m.aliases ?? [])]) cards.set(id, card)
  }
  for (const m of image.models ?? []) {
    // A missed page, or a page that does not name this model, keeps the
    // stored card. An output-only card would drop a fee already stored.
    // An explicit 0 is a stated price and is written.
    const fee = imageInput === null ? undefined : imageInput[m.id]
    const rowMiss = imageInput !== null && fee === undefined
    const card =
      imageInput === null || rowMiss ? null : await grokImageCard(m, fee)
    for (const id of [m.id, ...(m.aliases ?? [])]) {
      cards.set(id, card)
      if (rowMiss) imageFeeMiss.add(id)
    }
  }
  for (const m of video.models ?? []) {
    const card = await grokVideoCard(videoRates?.[m.id])
    for (const id of [m.id, ...(m.aliases ?? [])]) cards.set(id, card)
  }
  return (rawId) => {
    const m = byId.get(rawId)
    if (!m) return NO_FACTS
    const contextWindow = docs.contexts[rawId] ?? null
    const modalities = m.input_modalities
      ? { input: m.input_modalities, output: m.output_modalities ?? [] }
      : null
    const page = pages.get(rawId)
    const reasons = page?.reasons === true
    const listedMax = listingMaxOutput(m)
    const facts: ModelFacts = {
      contextWindow,
      // The spec's 128k figure is a default, not a cap. Only a number the
      // listing or the model page states is an output limit.
      maxOutput: listedMax ?? page?.maxOutput ?? null,
      modalities,
      // Request-feature flags come from the bound schema; the per-model
      // docs page adds `reasoning`, which no request property names.
      capabilities: reasons ? ['reasoning'] : null,
      pricing: cards.get(rawId) ?? null,
      reasoning: page?.value ?? null,
    }
    const names = [
      m.id,
      ...(m.aliases ?? []),
      ...(pages.get(rawId)?.aliases ?? []),
    ]
    const toolSources: Record<
      string,
      {
        derivation: 'docs-derived'
        sourceUrl: string
        sourceHash: string
        path: string
      }
    > = {}
    if (
      hosted &&
      language.models?.includes(m) === true &&
      names.some((id) => hosted.models.includes(id))
    ) {
      for (const tool of hosted.tools) {
        toolSources[tool] = {
          derivation: 'docs-derived',
          sourceUrl: GROK_FILES_DOC_URL,
          sourceHash: hosted.hash,
          path: 'Limitations: Agentic models only',
        }
      }
    }
    if (multi && hosted !== null) {
      for (const id of names) {
        const stated = multi.byModel[id]
        if (!stated) continue
        for (const tool of stated.tools) {
          toolSources[tool] = {
            derivation: 'docs-derived',
            sourceUrl: GROK_MULTI_AGENT_URL,
            sourceHash: multi.hash,
            path: `${stated.heading} (sample)`,
          }
        }
      }
    }
    const serverTools = Object.keys(toolSources).sort()
    if (serverTools.length > 0) facts.serverTools = serverTools
    const sources: ModelFacts['factSources'] = {}
    if (modalities) {
      // No `file`: xAI reads attached files through the `attachment_search`
      // server-side tool, not as model input, and the listing names none.
      sources.modalities = {
        derivation: 'listing',
        sourceUrl: listedAt.get(rawId),
        path: 'input_modalities',
      }
    }
    if (contextWindow != null) {
      sources.contextWindow = {
        derivation: 'docs-derived',
        sourceUrl: GROK_DOCS_MODELS_URL,
        path: 'contextWindow',
      }
    }
    if (listedMax != null) {
      sources.maxOutput = { derivation: 'listing', path: 'maxOutput' }
    } else if (page?.maxOutput != null) {
      sources.maxOutput = {
        derivation: 'docs-derived',
        sourceUrl: GROK_MODEL_PAGE(m.id),
        sourceHash: page.hash,
        path: 'maxOutput',
      }
    }
    if (page?.value) {
      sources.reasoning = {
        derivation: 'docs-derived',
        sourceUrl: GROK_MODEL_PAGE(m.id),
        sourceHash: page.hash,
        path: 'Capabilities',
      }
    } else if (page?.reasons) {
      sources.reasoning = {
        derivation: 'docs-derived',
        sourceUrl: GROK_MODEL_PAGE(m.id),
        sourceHash: page.hash,
        path: 'silent',
      }
    }
    if (reasons) {
      sources.capabilities = {
        reasoning: {
          derivation: 'docs-derived',
          sourceUrl: GROK_MODEL_PAGE(m.id),
          sourceHash: page.hash,
          path: 'Capabilities.Reasoning',
        },
      }
    }
    if (serverTools.length > 0) sources.serverTools = toolSources
    if (Object.keys(sources).length > 0) facts.factSources = sources
    const failed: Array<ModelFact> = []
    // A files-page miss keeps every stored tool list. A multi-agent miss
    // does the same only for rows the files page did not name, so a stored
    // multi-agent list survives and a files-page list is still written.
    if (hosted === null || (multi === null && serverTools.length === 0)) {
      failed.push('serverTools')
    }
    if (
      (pagePrices === null &&
        (video.models?.includes(m) || image.models?.includes(m))) ||
      imageFeeMiss.has(rawId)
    ) {
      failed.push('pricing')
    }
    return failed.length > 0 ? { ...facts, ...unavailable(...failed) } : facts
  }
}

async function listModels(
  env: ProviderSecrets,
  kv?: KVNamespace,
): Promise<ListModelsResult> {
  const key = env.XAI_API_KEY
  if (!key) {
    return { models: [], ...skippedResult('grok', 'XAI_API_KEY') }
  }
  const headers = { Authorization: `Bearer ${key}` }
  const run = docsRun()
  const [body, facts] = await Promise.all([
    fetchJson(GROK_MODELS_URL, { headers }) as Promise<GrokModelList>,
    grokModelFacts(headers, kv, run),
  ])
  return {
    models: (body.data ?? []).map((m) => ({
      rawId: m.id,
      displayName: displayNameFromRawId(m.id),
      activity: grokModelActivity(m.id),
      releasedAt: m.created ?? null,
      ...facts(m.id),
    })),
    docsFailures: docsReport(run),
  }
}

export const grokProvider: ProviderConfig = {
  id: 'grok',
  makesOwnModels: true,
  // `xai` / `x-ai` are the usual gateway orgs. Vercel lists the same
  // models as `spacexai/grok-*` (#905).
  modelNamespaces: ['xai', 'x-ai', 'spacexai'],
  displayName: 'xAI Grok',
  authEnvVar: 'XAI_API_KEY',
  defaultDerivation: 'upstream-spec',
  specGrain: 'provider',
  connect: bearerConnect('https://api.x.ai'),
  fetchSpec,
  listModels,
  classify,
  generationEndpointId: ({ activity }) => grokGenerationEndpointId(activity),
}
