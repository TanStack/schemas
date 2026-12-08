/**
 * Hugging Face Inference Providers — the public router model list.
 *
 * A router row is served by several hosts. The bare model id routes to
 * `:fastest`: the live provider with the highest `throughput` (tokens per
 * second). That entry's context, price, and flags are the row — the bill
 * and the window a caller gets with no suffix. `:cheapest`, `:preferred`,
 * and a named provider are other routes, not this row. A tie stores a fact
 * only when the tied entries agree. An entry with no throughput was not
 * probed, so it is not a candidate and does not veto the probed route.
 * When no live entry was probed, a fact is stored only when every live
 * entry states it and they agree. Nothing is averaged. Policy:
 * https://huggingface.co/docs/inference-providers/index
 * Field meanings and units:
 * https://huggingface.co/docs/inference-providers/hub-api
 *
 * A price the chosen route does not state (missing, zero, or an `is_free`
 * promo) is `absent: cleared`, not just null: the listing was read and
 * says so, so the poller drops a stored card instead of keeping it as a
 * parser miss. A price that could not be read is never `cleared`: one odd
 * entry makes its row's price `unavailable` (the stored card stays) and is
 * reported as a docs failure, and a listing-wide change throws
 * (`UNREAD_PRICE_SHARE`).
 *
 * A row's `reasoning` object is that model's own statement
 * (https://huggingface.co/docs/inference-providers/hub-api). An effort
 * list is effort mode. `supported_efforts: null` means every effort is
 * accepted and names none, so the shared chat schema's effort enum is not
 * copied on. `supports_max_tokens` is a budget only when the row lists no
 * efforts. `default_enabled` plus `mandatory`, with neither of those, is
 * a toggle. A bare `mandatory` names no request control and stores no
 * object. One unreadable
 * object is that row's alone: `tryDocs` reports it and the row keeps its
 * stored reasoning.
 *
 * The request schema is Hugging Face's own chat-completion JSON Schema
 * (huggingface.js `tasks`), wrapped into one OpenAPI path at sync time.
 * It is `generated`, so its fields are not walked onto rows: a shared
 * router schema does not show that every routed model accepts every field.
 */
import { z } from 'zod'

import {
  HF_REASONING_CACHE_SUFFIX,
  HF_REASONING_GUIDES,
  nativeReasoningCapability,
  parseHfHostedReasoning,
} from '../native-host-reasoning.ts'
import { docsReport, docsRun, tryDocs, unavailable } from '../model-facts.ts'
import type { Activity } from '#/db/schema.ts'

import { hyperbolicListingCard } from '../catalog-prices.ts'
import { bearerConnect } from '../connect.ts'
import { namespacedUpstreamIdentity } from '../upstream-model.ts'
import type { DocsRun } from '../model-facts.ts'
import {
  fetchJson,
  fetchText,
  reasoningViolation,
  sha256Text,
} from '../types.ts'
import type {
  FactSource,
  ListModelsResult,
  ModelFactSources,
  ModelInfo,
  ModelReasoning,
  OpenApiDocument,
  ProviderConfig,
  ProviderSecrets,
  SpecFetchResult,
} from '../types.ts'

export const HUGGINGFACE_MODELS_URL = 'https://router.huggingface.co/v1/models'
const SPEC_DIR = 'packages/tasks/src/tasks/chat-completion/spec'
/** The two files `fetchSpec` reads: `input.json` and `output.json`. */
export const HUGGINGFACE_SPEC_RAW_URL = `https://raw.githubusercontent.com/huggingface/huggingface.js/main/${SPEC_DIR}`
export const HUGGINGFACE_SPEC_URL = `https://github.com/huggingface/huggingface.js/tree/main/${SPEC_DIR}`

const SERVER_URL = 'https://router.huggingface.co'
const CHAT_PATH = '/v1/chat/completions'
const FETCH_TIMEOUT_MS = 30_000

type Row = Record<string, unknown>

function isRecord(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringList(value: unknown): Array<string> | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const out: Array<string> = []
  for (const item of value) {
    if (typeof item !== 'string') return null
    out.push(item)
  }
  return out
}

function activityFor(output: Array<string> | null): Activity | null {
  if (!output) return null
  if (output.includes('image') && !output.includes('text')) return 'image'
  if (output.includes('text')) return 'chat'
  if (output.includes('embedding') || output.includes('embeddings')) {
    return 'embeddings'
  }
  if (output.includes('audio')) return 'audio'
  return null
}

/**
 * Every provider entry. A list in another shape throws: read as "no
 * providers" it would say the price is gone and clear a stored card.
 */
function routes(providers: unknown): Array<Row> {
  if (Array.isArray(providers) && providers.every(isRecord)) return providers
  throw new Error('huggingface: a providers list is in an unread shape')
}

/** The one value every entry states, or null. */
function agreed<T>(route: Array<Row>, read: (p: Row) => T | null): T | null {
  const [first, ...rest] = route.map(read)
  if (first === undefined || first === null) return null
  const key = JSON.stringify(first)
  return rest.every((value) => JSON.stringify(value) === key) ? first : null
}

function providerId(p: Row): string {
  const id = p.provider
  if (typeof id !== 'string' || id.length === 0 || /[[\],\s]/.test(id)) {
    throw new Error('huggingface: a provider entry has no provider id')
  }
  return id
}

/** Probe throughput in tokens per second, or null when this entry has none. */
function throughput(p: Row): number | null {
  const n = p.throughput
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null
}

/**
 * The bare model id's route, and the `providers…` prefix for its fact path.
 * Live entries at the highest throughput, or every live entry when none
 * was probed. An `error` host is not a route.
 */
function defaultRoute(route: Array<Row>): {
  entries: Array<Row>
  path: string
} {
  for (const entry of route) {
    providerId(entry)
    if (entry.status !== 'live' && entry.status !== 'error') {
      throw new Error(
        `huggingface: provider ${JSON.stringify(entry.provider)} status is in an unread shape`,
      )
    }
  }
  const live = route.filter((entry) => entry.status === 'live')
  let best: number | null = null
  for (const entry of live) {
    const n = throughput(entry)
    if (n !== null && (best === null || n > best)) best = n
  }
  if (best === null) return { entries: live, path: 'providers[]' }
  const winners = live.filter((entry) => throughput(entry) === best)
  const names = [...new Set(winners.map(providerId))].sort()
  return { entries: winners, path: `providers[provider=${names.join(',')}]` }
}

function contextLength(p: Row): number | null {
  const n = p.context_length
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null
}

/** The listing carries float noise (`0.030000000000000002`). */
const exact = (n: number) => Number(n.toPrecision(12))

/**
 * USD per million tokens, or null when the entry states no price: its
 * `pricing` is missing or null, quotes zero, or is an `is_free` promo (not
 * the standard price). A `pricing` in any other shape throws. Null means
 * "unsettled" and clears a stored card, so it must never mean "could not
 * read".
 */
function price(p: Row): { input: number; output: number } | null {
  if (p.pricing == null) return null
  const { input, output } = isRecord(p.pricing) ? p.pricing : {}
  if (
    typeof input !== 'number' ||
    typeof output !== 'number' ||
    !(input >= 0 && output >= 0)
  ) {
    throw new Error(
      `huggingface: the price of provider entry ${JSON.stringify(p.provider)} is in an unread shape`,
    )
  }
  return p.is_free !== true && input > 0 && output > 0
    ? { input: exact(input), output: exact(output) }
    : null
}

const flag = (key: string) => (p: Row) => {
  const value = p[key]
  return typeof value === 'boolean' ? value : null
}

function listed(path: string): FactSource {
  return { derivation: 'listing', sourceUrl: HUGGINGFACE_MODELS_URL, path }
}

async function routeFacts(
  rawId: string,
  route: Array<Row>,
  run: DocsRun,
): Promise<
  Pick<
    ModelInfo,
    | 'contextWindow'
    | 'pricing'
    | 'capabilities'
    | 'unsupportedCapabilities'
    | 'factSources'
    | 'absent'
  >
> {
  const selected = defaultRoute(route)
  const contextWindow = agreed(selected.entries, contextLength)
  // One entry whose price cannot be read withholds this row's price only,
  // including a host that is not the default route.
  const read = await tryDocs(run, `${HUGGINGFACE_MODELS_URL}#${rawId}`, () =>
    Promise.resolve().then(() => {
      for (const entry of route) price(entry)
      return { quote: agreed(selected.entries, price) }
    }),
  )
  const quote = read?.quote ?? null
  const pricing = quote
    ? await hyperbolicListingCard(
        quote.input,
        quote.output,
        HUGGINGFACE_MODELS_URL,
      )
    : null
  // The flag list reads "absent = unsupported", so it is stored only when
  // both flags are settled on the chosen route.
  const tools = agreed(selected.entries, flag('supports_tools'))
  const structured = agreed(
    selected.entries,
    flag('supports_structured_output'),
  )
  const capabilities =
    tools === null || structured === null
      ? null
      : [
          ...(tools ? ['tools'] : []),
          ...(structured ? ['structured_outputs', 'response_format'] : []),
        ]

  // A no needs no second flag settled: every host on the chosen route
  // states it. An unset structured-output flag says nothing about plain
  // `response_format`.
  const unsupported = [
    ...(tools === false ? ['tools'] : []),
    ...(structured === false ? ['structured_outputs'] : []),
  ]

  const at = (name: string) => listed(`${selected.path}.${name}`)
  const factSources: ModelFactSources = {}
  if (contextWindow !== null) factSources.contextWindow = at('context_length')
  if (pricing !== null) factSources.pricing = at('pricing')
  const sourced = [...(capabilities ?? []), ...unsupported]
  if (sourced.length > 0) {
    factSources.capabilities = Object.fromEntries(
      sourced.map((name) => [
        name,
        at(name === 'tools' ? 'supports_tools' : 'supports_structured_output'),
      ]),
    )
  }
  return {
    contextWindow,
    pricing,
    capabilities,
    unsupportedCapabilities: unsupported.length > 0 ? unsupported : null,
    factSources,
    ...(pricing === null
      ? { absent: { pricing: read ? 'cleared' : 'unavailable' } }
      : {}),
  }
}

/**
 * When more than this share of the entries that carry a `pricing` value
 * cannot be read, the listing has changed shape: throw, so the poll fails
 * and no price moves. At or under it the odd entries are theirs alone.
 */
const UNREAD_PRICE_SHARE = 0.1

/** Fields the hub API documents on `data[].reasoning`. A new one is unread. */
const REASONING_FIELDS = new Set([
  'mandatory',
  'default_enabled',
  'supported_efforts',
  'default_effort',
  'supports_max_tokens',
])

/** An off value in this model's own effort list (`ModelReasoning`). */
const OFF_EFFORTS = new Set(['none', 'disabled', 'off', 'no_think'])

function unreadReasoning(field: string): Error {
  return new Error(`huggingface: reasoning.${field} is in an unread shape`)
}

function optionalBoolean(row: Row, field: string): boolean | undefined {
  if (!(field in row)) return undefined
  const value = row[field]
  if (typeof value !== 'boolean') throw unreadReasoning(field)
  return value
}

function optionalEffort(row: Row, field: string): string | null | undefined {
  if (!(field in row)) return undefined
  const value = row[field]
  if (value === null) return null
  if (typeof value !== 'string' || value.length === 0)
    throw unreadReasoning(field)
  return value
}

/** The model's own list, `'all'` when null, or absent. */
function effortList(row: Row): Array<string> | 'all' | undefined {
  if (!('supported_efforts' in row)) return undefined
  const value = row.supported_efforts
  if (value === null) return 'all'
  if (!Array.isArray(value) || value.length === 0) {
    throw unreadReasoning('supported_efforts')
  }
  const efforts: Array<string> = []
  for (const item of value) {
    if (
      typeof item !== 'string' ||
      item.length === 0 ||
      efforts.includes(item)
    ) {
      throw unreadReasoning('supported_efforts')
    }
    efforts.push(item)
  }
  return efforts
}

export interface HfRouterReasoning {
  /** The object says this model reasons, even when it names no control. */
  reasons: boolean
  reasoning: ModelReasoning | null
}

/**
 * One listing `reasoning` object. Absent and null state nothing. A shape
 * the hub API does not document throws; the caller reports that row only.
 */
export function parseHfRouterReasoning(value: unknown): HfRouterReasoning {
  if (value == null) return { reasons: false, reasoning: null }
  if (!isRecord(value)) {
    throw new Error('huggingface: reasoning is in an unread shape')
  }
  for (const key of Object.keys(value)) {
    if (!REASONING_FIELDS.has(key)) throw unreadReasoning(key)
  }
  const mandatory = optionalBoolean(value, 'mandatory')
  const defaultEnabled = optionalBoolean(value, 'default_enabled')
  const maxTokens = optionalBoolean(value, 'supports_max_tokens')
  const efforts = effortList(value)
  const defaultEffort = optionalEffort(value, 'default_effort')
  if (
    typeof defaultEffort === 'string' &&
    Array.isArray(efforts) &&
    !efforts.includes(defaultEffort)
  ) {
    throw unreadReasoning('default_effort')
  }
  if (typeof defaultEffort === 'string' && efforts === undefined) {
    throw unreadReasoning('default_effort')
  }
  if (
    defaultEnabled !== undefined &&
    mandatory === undefined &&
    efforts === undefined &&
    maxTokens !== true
  ) {
    throw unreadReasoning('default_enabled')
  }

  let reasoning: ModelReasoning | null = null
  if (Array.isArray(efforts)) {
    if (
      mandatory === true &&
      efforts.some((effort) => OFF_EFFORTS.has(effort))
    ) {
      throw new Error(
        'huggingface: reasoning is mandatory but efforts include an off value',
      )
    }
    // The list is this model's only control when it names no budget: no
    // off value means thinking cannot be turned off. A stated mandatory
    // wins, including `false` on a list that has no off value.
    const stated =
      mandatory ??
      (efforts.some((effort) => OFF_EFFORTS.has(effort))
        ? false
        : maxTokens === true
          ? null
          : true)
    reasoning = { mode: 'effort', mandatory: stated, efforts }
  } else if (efforts === 'all') {
    // Null accepts every effort and publishes no names. The shared schema
    // enum is not this model's list.
    reasoning = { mode: 'effort', mandatory: mandatory ?? null }
  } else if (maxTokens === true) {
    reasoning = { mode: 'budget', mandatory: mandatory ?? null }
  } else if (defaultEnabled !== undefined && mandatory !== undefined) {
    reasoning = { mode: 'toggle', mandatory }
  }
  if (reasoning) {
    const violation = reasoningViolation(reasoning)
    if (violation) {
      throw new Error(
        `huggingface: reasoning is in an unread shape: ${violation}`,
      )
    }
  }
  const reasons =
    reasoning !== null ||
    mandatory !== undefined ||
    defaultEnabled !== undefined ||
    maxTokens === true ||
    efforts !== undefined
  return { reasons, reasoning }
}

/** Append the flag. A non-list stays as routeFacts stored it. */
function reasoningCapabilities(caps: unknown): unknown {
  if (caps == null) return ['reasoning']
  if (!Array.isArray(caps)) return caps
  const flags: Array<string> = []
  for (const value of caps) {
    if (typeof value !== 'string') return caps
    flags.push(value)
  }
  return flags.includes('reasoning') ? flags : [...flags, 'reasoning']
}

function withRouterReasoning(
  model: ModelInfo,
  read: HfRouterReasoning | null,
): ModelInfo {
  if (!read) {
    return {
      ...model,
      absent: { ...model.absent, ...unavailable('reasoning').absent },
    }
  }
  if (!read.reasons) return model
  const capabilities = reasoningCapabilities(model.capabilities)
  const source = listed(read.reasoning ? 'reasoning' : 'silent')
  return {
    ...model,
    capabilities,
    ...(read.reasoning ? { reasoning: read.reasoning } : {}),
    factSources: {
      ...model.factSources,
      capabilities: {
        ...model.factSources?.capabilities,
        reasoning: listed('reasoning'),
      },
      reasoning: source,
    },
  }
}

export async function parseHuggingFaceModels(
  payload: unknown,
): Promise<Required<Pick<ListModelsResult, 'models' | 'docsFailures'>>> {
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw new Error('huggingface: models payload has no data array')
  }
  const models: Array<ModelInfo> = []
  const run = docsRun()
  let stated = 0
  let unread = 0
  let quotes = 0
  for (const row of payload.data) {
    if (!isRecord(row) || typeof row.id !== 'string' || row.id.length === 0) {
      continue
    }
    const route = routes(row.providers)
    for (const p of route) {
      if (p.pricing == null) continue
      stated++
      try {
        if (price(p) !== null) quotes++
      } catch {
        unread++
      }
    }
    const architecture = isRecord(row.architecture) ? row.architecture : null
    const input = architecture
      ? stringList(architecture.input_modalities)
      : null
    const output = architecture
      ? stringList(architecture.output_modalities)
      : null
    const facts = await routeFacts(row.id, route, run)
    // The listing itself is not wrapped. One row's object is: a throw
    // here would drop every other row's price with it.
    const reasoning =
      'reasoning' in row
        ? await tryDocs(
            run,
            `${HUGGINGFACE_MODELS_URL}#${row.id}#reasoning`,
            () => Promise.resolve(parseHfRouterReasoning(row.reasoning)),
          )
        : { reasons: false, reasoning: null }
    models.push(
      withRouterReasoning(
        {
          rawId: row.id,
          activity: activityFor(output),
          modalities: input && output ? { input, output } : null,
          ...facts,
          releasedAt:
            typeof row.created === 'number' && row.created > 0
              ? row.created
              : null,
        },
        reasoning,
      ),
    )
  }
  if (models.length === 0) {
    throw new Error('huggingface: models payload listed no ids')
  }
  // Most entries quote a price. None at all is a listing that moved its
  // prices, not a router where every host stopped charging.
  if (unread > stated * UNREAD_PRICE_SHARE) {
    throw new Error(
      `huggingface: ${String(unread)} of ${String(stated)} provider prices are in an unread shape`,
    )
  }
  if (quotes === 0) {
    throw new Error('huggingface: no provider entry states a price')
  }
  return { models, docsFailures: docsReport(run) }
}

const HOSTED_REASONING = z.object({
  ids: z.array(z.string()),
  hash: z.string(),
})

async function listModels(
  _env: ProviderSecrets,
  kv?: KVNamespace,
): Promise<ListModelsResult> {
  const payload = await fetchJson(HUGGINGFACE_MODELS_URL, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  const catalog = await parseHuggingFaceModels(payload)
  // The listing above is never wrapped. The two task pages used to name
  // which hosted models reason. They now publish Available models and name
  // none (#869); a page in any other shape still throws inside the parser
  // and `tryDocs` keeps that throw off the poll. A page that fails marks
  // reasoning unavailable on rows the pages that did load did not name, so
  // a stored value stays until both pages parse.
  const guide = docsRun()
  const named = new Map<string, { url: string; hash: string }>()
  let unread = false
  for (const url of HF_REASONING_GUIDES) {
    const doc = await tryDocs(guide, url, (cached) =>
      cached(
        kv,
        url + HF_REASONING_CACHE_SUFFIX,
        async () => {
          const html = await fetchText(url, {
            signal: AbortSignal.timeout(30_000),
          })
          return {
            ids: parseHfHostedReasoning(html),
            hash: await sha256Text(html),
          }
        },
        HOSTED_REASONING,
      ),
    )
    if (!doc) {
      unread = true
      continue
    }
    for (const id of doc.ids) {
      if (!named.has(id)) named.set(id, { url, hash: doc.hash })
    }
  }
  const reported = docsReport(guide)
  const docsFailures = {
    failed: catalog.docsFailures.failed + reported.failed,
    skipped: catalog.docsFailures.skipped + reported.skipped,
    first: [...catalog.docsFailures.first, ...reported.first].slice(0, 5),
  }
  return {
    ...catalog,
    docsFailures,
    models: catalog.models.map((model) => {
      const source = named.get(model.rawId)
      if (source) {
        return nativeReasoningCapability(model, {
          derivation: 'docs-derived',
          sourceUrl: source.url,
          sourceHash: source.hash,
          path: 'Recommended models; explicit reasoning description',
        })
      }
      // A page that failed to load must not cover a reasoning object this
      // listing already read. Rows the listing does not mention keep a
      // stored object until both pages parse.
      if (!unread || model.factSources?.reasoning) return model
      return {
        ...model,
        absent: { ...model.absent, ...unavailable('reasoning').absent },
      }
    }),
  }
}

/**
 * One published schema file as OpenAPI components: the root under `title`,
 * its `$defs` beside it. Throws on anything that is not that file.
 */
function components(
  text: string,
  title: string,
  property: string,
): Record<string, unknown> {
  let schema: unknown
  try {
    schema = JSON.parse(text.replaceAll('"#/$defs/', '"#/components/schemas/'))
  } catch {
    throw new Error(`huggingface: ${title} schema is not JSON`)
  }
  if (
    !isRecord(schema) ||
    schema.title !== title ||
    !isRecord(schema.properties) ||
    !isRecord(schema.properties[property]) ||
    !isRecord(schema.$defs) ||
    title in schema.$defs
  ) {
    throw new Error(`huggingface: ${title} schema has an unexpected shape`)
  }
  const { $id: _id, $schema: _draft, $defs: defs, ...root } = schema
  return { ...defs, [title]: root }
}

export function buildHuggingFaceSpec(
  inputText: string,
  outputText: string,
): OpenApiDocument {
  const input = components(inputText, 'ChatCompletionInput', 'messages')
  const output = components(outputText, 'ChatCompletionOutput', 'choices')
  const clash = Object.keys(input).filter((name) => name in output)
  if (clash.length > 0) {
    throw new Error(`huggingface: schema name clash: ${clash.join(', ')}`)
  }
  const json = (name: string) => ({
    'application/json': { schema: { $ref: `#/components/schemas/${name}` } },
  })
  return {
    openapi: '3.1.0',
    info: { title: 'Hugging Face Inference Providers', version: '1' },
    servers: [{ url: SERVER_URL }],
    paths: {
      [CHAT_PATH]: {
        post: {
          operationId: 'chatCompletion',
          summary: 'Chat Completion',
          requestBody: { required: true, content: json('ChatCompletionInput') },
          responses: {
            '200': {
              description: 'Chat Completion Output',
              content: json('ChatCompletionOutput'),
            },
          },
        },
      },
    },
    components: { schemas: { ...input, ...output } },
  }
}

async function fetchSpec(_env: ProviderSecrets): Promise<SpecFetchResult> {
  const file = (name: string) =>
    fetchText(`${HUGGINGFACE_SPEC_RAW_URL}/${name}`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
  const [input, output] = await Promise.all([
    file('input.json'),
    file('output.json'),
  ])
  // One document from two files: the hash is of their concatenation.
  const hash = await sha256Text(`${input}${output}`)
  return {
    specs: [buildHuggingFaceSpec(input, output)],
    sources: [{ url: HUGGINGFACE_SPEC_URL, hash }],
    outputStrategy: 'post-200',
    specRevision: hash,
  }
}

export const provider: ProviderConfig = {
  id: 'huggingface',
  displayName: 'Hugging Face',
  specSourceUrl: HUGGINGFACE_SPEC_URL,
  modelsEndpoint: HUGGINGFACE_MODELS_URL,
  defaultDerivation: 'generated',
  // A router id is the Hub repo, `owner/name`, and `owned_by` repeats the
  // owner on every row. The owner is the repo's publisher: a quantised
  // re-upload names its uploader, which no provider claims.
  upstreamModelIdentity: (rawId) =>
    namespacedUpstreamIdentity(rawId, {
      derivation: 'listing',
      sourceUrl: HUGGINGFACE_MODELS_URL,
      path: 'data[].id',
    }),
  connect: bearerConnect(SERVER_URL),
  fetchSpec,
  listModels,
  classify: (path) => (path === CHAT_PATH ? 'chat' : null),
  generationEndpointId: ({ activity }) =>
    activity === 'chat' ? CHAT_PATH.slice(1) : null,
}
