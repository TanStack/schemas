/**
 * Catalog-fact merge for issue #53: listing/docs first, then capability
 * flags walked from the bound generation request schema. Each stored
 * value keeps the winning rung. `generated` OpenAI-borrowed specs are
 * skipped — walking them would stamp OpenAI's tools onto DeepSeek etc.
 *
 * Modalities are never walked. A request schema names the media parts a
 * route accepts (`image_url`, `input_audio`), not what one model takes; it
 * has no key for text and none for output. Walked, it gave every model on
 * a route the same `{ input: ['image', 'audio'], output: [] }`.
 */
import { isCapabilityMap, supportedFlags } from '#/lib/capabilities.ts'

import { undatedId } from './model-facts.ts'
import type {
  Derivation,
  FactDerivation,
  FactSource,
  ModelFactSources,
  ModelInfo,
  SourceSilentEvidence,
} from './types.ts'

/** OpenRouter `supported_parameters` names plus native extras we already store. */
const PROPERTY_TO_FLAG: Record<string, string> = {
  tools: 'tools',
  tool_choice: 'tool_choice',
  toolConfig: 'tool_choice',
  max_tokens: 'max_tokens',
  max_completion_tokens: 'max_tokens',
  max_output_tokens: 'max_tokens',
  maxOutputTokens: 'max_tokens',
  temperature: 'temperature',
  top_p: 'top_p',
  topP: 'top_p',
  top_k: 'top_k',
  topK: 'top_k',
  stop: 'stop',
  seed: 'seed',
  frequency_penalty: 'frequency_penalty',
  presence_penalty: 'presence_penalty',
  response_format: 'response_format',
  reasoning: 'reasoning',
  thinking: 'reasoning',
  include_reasoning: 'include_reasoning',
  reasoning_effort: 'reasoning_effort',
  effort: 'reasoning_effort',
  structured_outputs: 'structured_outputs',
  responseSchema: 'structured_outputs',
  responseMimeType: 'response_format',
}

const NESTED_CONTAINERS = new Set([
  'generationConfig',
  'generation_config',
  'output_config',
  'thinking',
  'reasoning',
])

/**
 * `factSources.modalities.path` for a row whose own docs were read and state
 * no modalities: the field is null because the source is silent.
 */
export const MODALITIES_SOURCE_SILENT = 'silent'

/**
 * `factSources.serverTools` for a row whose `serverTools` stays null because
 * the model's own tool statement at `sourceUrl` was read and names no
 * built-in tool for it (#707). Only for a source that loaded: a failed one
 * is `absent: unavailable`.
 */
export function serverToolsSilent(sourceUrl: string): SourceSilentEvidence {
  return { derivation: 'source-silent', sourceUrl }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is Array<string> {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

/** True when no key holds a source: every value is absent or an empty map. */
export function emptySources(sources: ModelFactSources): boolean {
  return Object.values(
    sources as Record<string, object | null | undefined>,
  ).every((source) => source == null || Object.keys(source).length === 0)
}

function listingSource(): FactSource {
  return { derivation: 'listing' }
}

export function listingSources(info: ModelInfo): ModelFactSources {
  const out: ModelFactSources = {}
  if (info.contextWindow != null) out.contextWindow = listingSource()
  if (info.maxOutput != null) out.maxOutput = listingSource()
  if (info.modalities != null) out.modalities = listingSource()
  if (info.pricing != null) out.pricing = listingSource()
  if (info.reasoning != null) out.reasoning = listingSource()
  if (info.knowledgeCutoff != null) out.knowledgeCutoff = listingSource()
  if (info.openWeights != null) out.openWeights = listingSource()
  // A stated no is sourced like a stated yes, under the same record.
  const flags = [
    ...(isStringArray(info.capabilities) ? info.capabilities : []),
    ...(info.unsupportedCapabilities ?? []),
  ]
  if (flags.length > 0) {
    out.capabilities = Object.fromEntries(
      flags.map((flag) => [flag, listingSource()]),
    )
  }
  if (info.serverTools != null && info.serverTools.length > 0) {
    out.serverTools = Object.fromEntries(
      info.serverTools.map((tool) => [tool, listingSource()]),
    )
  }
  if (!info.factSources) return out
  const capabilities =
    out.capabilities || info.factSources.capabilities
      ? { ...out.capabilities, ...info.factSources.capabilities }
      : undefined
  const serverTools =
    out.serverTools || info.factSources.serverTools
      ? { ...out.serverTools, ...info.factSources.serverTools }
      : undefined
  return {
    ...out,
    ...info.factSources,
    ...(capabilities ? { capabilities } : {}),
    ...(serverTools ? { serverTools } : {}),
  }
}

/** Attach `docs-derived` provenance to every stated fact on a docs page. */
export function tagDocsFacts(
  facts: Pick<
    ModelInfo,
    | 'contextWindow'
    | 'maxOutput'
    | 'modalities'
    | 'capabilities'
    | 'pricing'
    | 'reasoning'
    | 'serverTools'
    | 'knowledgeCutoff'
  >,
  sourceUrl: string,
  sourceHash?: string,
): ModelFactSources {
  const src = (path: string): FactSource => ({
    derivation: 'docs-derived',
    sourceUrl,
    ...(sourceHash ? { sourceHash } : {}),
    path,
  })
  const out: ModelFactSources = {}
  if (facts.pricing != null) out.pricing = src('Pricing')
  if (facts.knowledgeCutoff != null) {
    out.knowledgeCutoff = src('Knowledge Cutoff')
  }
  if (facts.contextWindow != null) out.contextWindow = src('contextWindow')
  if (facts.maxOutput != null) out.maxOutput = src('maxOutput')
  if (facts.modalities != null) out.modalities = src('modalities')
  if (isStringArray(facts.capabilities) && facts.capabilities.length > 0) {
    out.capabilities = Object.fromEntries(
      facts.capabilities.map((flag) => [flag, src(`capabilities.${flag}`)]),
    )
  }
  if (facts.reasoning != null) out.reasoning = src('reasoning')
  if (facts.serverTools != null && facts.serverTools.length > 0) {
    out.serverTools = Object.fromEntries(
      facts.serverTools.map((tool) => [tool, src(`serverTools.${tool}`)]),
    )
  }
  return out
}

function resolveRef(
  root: Record<string, unknown>,
  node: unknown,
  depth = 0,
): unknown {
  if (depth > 8 || !isRecord(node) || typeof node.$ref !== 'string') return node
  const ref = node.$ref
  if (!ref.startsWith('#/$defs/')) return node
  const defs = isRecord(root.$defs) ? root.$defs : {}
  const name = ref.slice('#/$defs/'.length)
  const target = defs[name]
  return target === undefined ? node : resolveRef(root, target, depth + 1)
}

function propertiesOf(
  root: Record<string, unknown>,
  node: unknown,
): Record<string, unknown> {
  const resolved = resolveRef(root, node)
  if (!isRecord(resolved)) return {}
  const own = isRecord(resolved.properties) ? resolved.properties : {}
  const out: Record<string, unknown> = { ...own }
  const combiners = [resolved.allOf, resolved.anyOf, resolved.oneOf]
  for (const list of combiners) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      Object.assign(out, propertiesOf(root, item))
    }
  }
  return out
}

/**
 * Top-level request-body property names, including allOf/anyOf/oneOf.
 * `duration` and `resolution` are also included when they sit under
 * `response_format` (Gemini video, #765): the estimate binds those names
 * flat, which is how the request names them. No other nested name is
 * promoted, so a field buried elsewhere is still an invented param.
 */
export function requestSchemaPropertyNames(schema: unknown): Set<string> {
  const properties = requestSchemaProperties(schema)
  const names = new Set(Object.keys(properties))
  if (!isRecord(schema)) return names
  const format = properties.response_format
  if (format === undefined) return names
  const nested = propertiesOf(schema, format)
  if ('duration' in nested) names.add('duration')
  if ('resolution' in nested) names.add('resolution')
  return names
}

/** Top-level request-body properties, including allOf/anyOf/oneOf. */
export function requestSchemaProperties(
  schema: unknown,
): Record<string, unknown> {
  return isRecord(schema) ? propertiesOf(schema, schema) : {}
}

/**
 * Positive numeric defaults of top-level request properties. A string
 * default that parses as a number (`"60"`) counts; zero and non-numeric
 * defaults do not, because an estimate cannot price them.
 */
export function requestSchemaNumberDefaults(
  schema: unknown,
): Map<string, number> {
  const defaults = new Map<string, number>()
  if (!isRecord(schema)) return defaults
  for (const [name, node] of Object.entries(propertiesOf(schema, schema))) {
    if (!isRecord(node)) continue
    const raw = node.default
    const value =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim() !== ''
          ? Number(raw)
          : Number.NaN
    if (Number.isFinite(value) && value > 0) defaults.set(name, value)
  }
  return defaults
}

/**
 * One `[model id, request schema]` per entry of a `model` discriminator.
 * A union walked whole would give every model its siblings' fields.
 */
export function modelBranchSchemas(schema: unknown): Array<[string, unknown]> {
  if (!isRecord(schema) || !isRecord(schema.discriminator)) return []
  const { propertyName, mapping } = schema.discriminator
  if (propertyName !== 'model' || !isRecord(mapping)) return []
  const { oneOf: _oneOf, anyOf: _anyOf, discriminator: _d, ...rest } = schema
  // The branch joins `allOf`: a `$ref` beside the union's shared `properties`
  // would replace them when resolved.
  const shared: Array<unknown> = Array.isArray(rest.allOf) ? rest.allOf : []
  return Object.entries(mapping).flatMap(([rawId, ref]) =>
    typeof ref === 'string'
      ? [
          [
            rawId,
            {
              ...rest,
              allOf: [
                ...shared,
                { $ref: `#/$defs/${ref.slice(ref.lastIndexOf('/') + 1)}` },
              ],
            },
          ] satisfies [string, unknown],
        ]
      : [],
  )
}

export interface SchemaWalk {
  flags: Array<string>
  sources: ModelFactSources
}

/**
 * Walk a bundled request schema for OpenRouter parameter names.
 * `generated` schemas are skipped by the caller.
 */
export function walkRequestSchema(
  schema: unknown,
  meta: {
    derivation: FactDerivation
    endpointId: string
    sourceUrl?: string | null
    sourceHash?: string | null
    fetchedAt?: number
  },
): SchemaWalk | null {
  if (!isRecord(schema)) return null
  const props = propertiesOf(schema, schema)
  const flags = new Map<string, string>()
  const note = (name: string, pointer: string) => {
    const flag = PROPERTY_TO_FLAG[name]
    if (flag && !flags.has(flag)) flags.set(flag, pointer)
  }
  for (const [name, node] of Object.entries(props)) {
    note(name, `/properties/${name}`)
    if (!NESTED_CONTAINERS.has(name)) continue
    const nested = propertiesOf(schema, node)
    for (const nestedName of Object.keys(nested)) {
      note(nestedName, `/properties/${name}/properties/${nestedName}`)
    }
  }
  if (flags.has('response_format')) {
    const rf = resolveRef(schema, props.response_format)
    const rfProps = propertiesOf(schema, rf)
    if ('json_schema' in rfProps || 'schema' in rfProps) {
      flags.set('structured_outputs', '/properties/response_format')
    }
  }
  if (flags.has('structured_outputs') && !flags.has('response_format')) {
    flags.set('response_format', '/properties/responseSchema')
  }

  const source = (path: string): FactSource => ({
    derivation: meta.derivation,
    endpointId: meta.endpointId,
    path,
    ...(meta.sourceUrl ? { sourceUrl: meta.sourceUrl } : {}),
    ...(meta.sourceHash ? { sourceHash: meta.sourceHash } : {}),
    ...(meta.fetchedAt !== undefined ? { fetchedAt: meta.fetchedAt } : {}),
  })

  if (flags.size === 0) return null
  return {
    flags: [...flags.keys()],
    sources: {
      capabilities: Object.fromEntries(
        [...flags].map(([flag, path]) => [flag, source(path)]),
      ),
    },
  }
}

export interface MergedFacts {
  contextWindow: number | null
  maxOutput: number | null
  modalities: unknown
  pricing: unknown
  capabilities: unknown
  factSources: ModelFactSources | null
}

/**
 * Listing/docs win on a field they stated. Schema fills remaining
 * capability flags, and nothing else: modalities the listing does not
 * state stay null. Host-native capability objects and `exactCapabilities`
 * listings are left alone, and so is a flag the listing says the model
 * does not support: a shared schema that carries the field does not
 * outrank the provider's own no.
 */
export function mergeListingAndSchema(
  listing: ModelInfo,
  walk: SchemaWalk | null,
): MergedFacts {
  const listed = listingSources(listing)
  const capabilitiesIsObject = isRecord(listing.capabilities)
  const closed = capabilitiesIsObject || listing.exactCapabilities === true

  let capabilities: unknown = listing.capabilities ?? null
  const capSources: Record<string, FactSource> = {
    ...listed.capabilities,
  }
  if (!closed && walk && walk.flags.length > 0) {
    const have = new Set(isStringArray(capabilities) ? capabilities : [])
    const refused = new Set(listing.unsupportedCapabilities)
    for (const flag of walk.flags) {
      if (have.has(flag) || refused.has(flag)) continue
      have.add(flag)
      const src = walk.sources.capabilities?.[flag]
      if (src) capSources[flag] = src
    }
    capabilities = have.size > 0 ? [...have] : null
  }

  const sources: ModelFactSources = { ...listed }
  if (Object.keys(capSources).length > 0 && !capabilitiesIsObject) {
    sources.capabilities = capSources
  }

  return {
    contextWindow: listing.contextWindow ?? null,
    maxOutput: listing.maxOutput ?? null,
    modalities: listing.modalities ?? null,
    pricing: listing.pricing ?? null,
    capabilities,
    factSources: emptySources(sources) ? null : sources,
  }
}

export function schemaRung(
  derivation: Derivation | null,
): FactDerivation | null {
  if (derivation === null || derivation === 'generated') return null
  return derivation
}

export interface FactDiscrepancy {
  field: string
  ours: unknown
  openrouter: unknown
  oursDerivation: FactDerivation | null
  openrouterId: string
}

const OPENROUTER_AUTHOR: Record<string, string> = {
  openai: 'openai',
  anthropic: 'anthropic',
  gemini: 'google',
  grok: 'x-ai',
  mistral: 'mistralai',
  groq: 'groq',
  cohere: 'cohere',
  together: 'together',
  deepseek: 'deepseek',
  perplexity: 'perplexity',
  moonshot: 'moonshotai',
  fireworks: 'fireworks',
  cerebras: 'cerebras',
  novita: 'novita',
  jina: 'jina',
  sambanova: 'sambanova',
  hyperbolic: 'hyperbolic',
}

export function openRouterJoinIds(
  providerId: string,
  rawId: string,
): Array<string> {
  const author = OPENROUTER_AUTHOR[providerId]
  if (!author) return []
  const ids = [`${author}/${rawId}`]
  const undated = undatedId(rawId)
  if (undated !== rawId) ids.push(`${author}/${undated}`)
  const dotted = undated.replace(/(\d+)-(\d+)$/, '$1.$2')
  if (dotted !== undated) ids.push(`${author}/${dotted}`)
  if (providerId === 'grok') {
    // xAI pins `-MMDD` snapshots and splits reasoning modes into ids;
    // OpenRouter lists one `x-ai/grok-4.20` for both.
    const family = undated
      .replace(/-\d{4}(?=-|$)/, '')
      .replace(/-(non-)?reasoning$/, '')
    if (family !== undated) ids.push(`${author}/${family}`)
  }
  return ids
}

function sortedStrings(value: unknown): Array<string> | null {
  if (!isStringArray(value)) return null
  return [...value].sort()
}

function modalitiesOf(
  value: unknown,
): { input: Array<string>; output: Array<string> } | null {
  if (!isRecord(value)) return null
  const hasInput = isStringArray(value.input)
  const hasOutput = isStringArray(value.output)
  if (!hasInput && !hasOutput) return null
  return {
    input: sortedStrings(value.input) ?? [],
    output: sortedStrings(value.output) ?? [],
  }
}

function capDerivation(
  sources: ModelFactSources | null,
  flag: string,
): FactDerivation | null {
  return sources?.capabilities?.[flag]?.derivation ?? null
}

/** First-party vs OpenRouter. Objects (FAL/etc) are not compared as flags. */
export function factDiscrepancies(
  ours: {
    contextWindow: unknown
    maxOutput: unknown
    modalities: unknown
    capabilities: unknown
    factSources: ModelFactSources | null
  },
  openrouter: {
    rawId: string
    contextWindow: unknown
    maxOutput: unknown
    modalities: unknown
    capabilities: unknown
  },
): Array<FactDiscrepancy> {
  const out: Array<FactDiscrepancy> = []
  const push = (
    field: string,
    oursValue: unknown,
    theirs: unknown,
    oursDerivation: FactDerivation | null,
  ) => {
    out.push({
      field,
      ours: oursValue,
      openrouter: theirs,
      oursDerivation,
      openrouterId: openrouter.rawId,
    })
  }
  if (ours.contextWindow !== openrouter.contextWindow) {
    push(
      'contextWindow',
      ours.contextWindow,
      openrouter.contextWindow,
      ours.factSources?.contextWindow?.derivation ?? null,
    )
  }
  if (ours.maxOutput !== openrouter.maxOutput) {
    push(
      'maxOutput',
      ours.maxOutput,
      openrouter.maxOutput,
      ours.factSources?.maxOutput?.derivation ?? null,
    )
  }
  const oursMod = modalitiesOf(ours.modalities)
  const theirMod = modalitiesOf(openrouter.modalities)
  if (oursMod !== null || theirMod !== null) {
    if (
      oursMod === null ||
      theirMod === null ||
      JSON.stringify(oursMod) !== JSON.stringify(theirMod)
    ) {
      push(
        'modalities',
        ours.modalities,
        openrouter.modalities,
        ours.factSources?.modalities?.derivation ?? null,
      )
    }
  }
  // Stored maps: what each side says yes to. A `false` and a missing key
  // both read as "not listed" here, as a missing list entry did.
  const oursCaps = isCapabilityMap(ours.capabilities)
    ? supportedFlags(ours.capabilities).sort()
    : null
  const theirCaps = isCapabilityMap(openrouter.capabilities)
    ? supportedFlags(openrouter.capabilities).sort()
    : null
  if (oursCaps !== null && theirCaps !== null) {
    const theirSet = new Set(theirCaps)
    const oursSet = new Set(oursCaps)
    for (const flag of oursCaps) {
      if (!theirSet.has(flag)) {
        push(
          `capabilities.${flag}`,
          true,
          false,
          capDerivation(ours.factSources, flag),
        )
      }
    }
    for (const flag of theirCaps) {
      if (!oursSet.has(flag)) {
        push(`capabilities.${flag}`, false, true, null)
      }
    }
  }
  return out
}
