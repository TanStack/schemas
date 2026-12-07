import { describe, expect, it } from 'vitest'

import {
  factDiscrepancies,
  listingSources,
  mergeListingAndSchema,
  openRouterJoinIds,
  requestSchemaNumberDefaults,
  schemaRung,
  tagDocsFacts,
  walkRequestSchema,
} from './fact-sources.ts'

const chatSchema = {
  properties: {
    tools: { type: 'array' },
    tool_choice: { type: 'string' },
    temperature: { type: 'number' },
    top_p: { type: 'number' },
    max_tokens: { type: 'integer' },
    thinking: { type: 'object' },
    messages: {
      type: 'array',
      items: {
        properties: {
          content: {
            anyOf: [
              { type: 'string' },
              {
                type: 'array',
                items: {
                  properties: {
                    type: { enum: ['text', 'image'] },
                    image_url: { type: 'object' },
                  },
                },
              },
            ],
          },
        },
      },
    },
  },
}

describe('requestSchemaNumberDefaults', () => {
  it('keeps positive numeric defaults, including numeric strings', () => {
    expect(
      requestSchemaNumberDefaults({
        properties: {
          duration: { type: 'number', default: 60 },
          steps: { type: 'string', default: '27' },
          prompt: { type: 'string' },
          off: { type: 'boolean', default: false },
          zero: { type: 'number', default: 0 },
        },
      }),
    ).toEqual(
      new Map([
        ['duration', 60],
        ['steps', 27],
      ]),
    )
  })
})

describe('walkRequestSchema', () => {
  it('maps request properties to OpenRouter parameter names', () => {
    const walk = walkRequestSchema(chatSchema, {
      derivation: 'upstream-spec',
      endpointId: 'v1/messages',
      sourceUrl: 'https://api.anthropic.com/openapi.json',
    })
    expect(walk?.flags.sort()).toEqual(
      [
        'max_tokens',
        'reasoning',
        'temperature',
        'tool_choice',
        'tools',
        'top_p',
      ].sort(),
    )
    expect(walk?.sources.capabilities?.tools).toMatchObject({
      derivation: 'upstream-spec',
      endpointId: 'v1/messages',
      path: '/properties/tools',
    })
  })

  it('walks Gemini generationConfig and responseSchema', () => {
    const walk = walkRequestSchema(
      {
        properties: {
          generationConfig: {
            properties: {
              temperature: { type: 'number' },
              topP: { type: 'number' },
              topK: { type: 'integer' },
              maxOutputTokens: { type: 'integer' },
              responseSchema: { type: 'object' },
            },
          },
          tools: { type: 'array' },
        },
      },
      {
        derivation: 'upstream-spec',
        endpointId: 'v1beta/models/{modelsId}:generateContent',
      },
    )
    expect(walk?.flags.sort()).toEqual(
      [
        'max_tokens',
        'response_format',
        'structured_outputs',
        'temperature',
        'tools',
        'top_k',
        'top_p',
      ].sort(),
    )
  })
})

describe('mergeListingAndSchema', () => {
  // The shape of Mistral's /v1/chat/completions and Gemini's
  // generateContent bodies: media content parts beside a plain-string part.
  const multimodalRoute = {
    properties: {
      tools: { type: 'array' },
      messages: {
        type: 'array',
        items: {
          properties: {
            content: {
              anyOf: [
                { type: 'string' },
                {
                  type: 'array',
                  items: {
                    anyOf: [
                      { properties: { text: { type: 'string' } } },
                      { properties: { image_url: { type: 'object' } } },
                      { properties: { input_audio: { type: 'object' } } },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    },
  }

  it('never fills modalities from the route schema', () => {
    const walk = walkRequestSchema(multimodalRoute, {
      derivation: 'upstream-spec',
      endpointId: 'v1/chat/completions',
    })
    // A text-only model and an audio model bind the same route. Walked, both
    // stored `{ input: ['image', 'audio'], output: [] }`: no text, no output.
    for (const rawId of ['codestral-2508', 'voxtral-small-latest']) {
      const merged = mergeListingAndSchema({ rawId, activity: 'chat' }, walk)
      expect(merged.modalities).toBeNull()
      expect(merged.factSources?.modalities).toBeUndefined()
      // Capability flags still come from the schema.
      expect(merged.capabilities).toEqual(['tools'])
    }
  })

  it('keeps the modalities the listing states', () => {
    const walk = walkRequestSchema(multimodalRoute, {
      derivation: 'upstream-spec',
      endpointId: 'v1/chat/completions',
    })
    const modalities = { input: ['text'], output: ['text'] }
    const merged = mergeListingAndSchema(
      { rawId: 'codestral-2508', modalities },
      walk,
    )
    expect(merged.modalities).toEqual(modalities)
    expect(merged.factSources?.modalities).toEqual({ derivation: 'listing' })
  })

  it('keeps listing flags and fills the rest from the schema', () => {
    const walk = walkRequestSchema(chatSchema, {
      derivation: 'upstream-spec',
      endpointId: 'v1/messages',
    })
    const merged = mergeListingAndSchema(
      {
        rawId: 'claude-sonnet-4-5',
        capabilities: ['reasoning', 'structured_outputs'],
        contextWindow: 200_000,
      },
      walk,
    )
    expect(merged.contextWindow).toBe(200_000)
    expect(merged.capabilities).toEqual(
      expect.arrayContaining([
        'reasoning',
        'structured_outputs',
        'tools',
        'temperature',
      ]),
    )
    expect(merged.factSources?.contextWindow?.derivation).toBe('listing')
    expect(merged.factSources?.capabilities?.reasoning?.derivation).toBe(
      'listing',
    )
    expect(merged.factSources?.capabilities?.tools?.derivation).toBe(
      'upstream-spec',
    )
  })

  it('adds no schema flags to an exact capability list', () => {
    const walk = walkRequestSchema(chatSchema, {
      derivation: 'upstream-spec',
      endpointId: 'chat/completions',
    })
    const merged = mergeListingAndSchema(
      {
        rawId: 'glm-4.5v',
        capabilities: ['temperature'],
        exactCapabilities: true,
      },
      walk,
    )
    expect(merged.capabilities).toEqual(['temperature'])
    expect(Object.keys(merged.factSources?.capabilities ?? {})).toEqual([
      'temperature',
    ])
  })

  it('does not walk in a flag the listing says the model does not support', () => {
    const walk = walkRequestSchema(chatSchema, {
      derivation: 'upstream-spec',
      endpointId: 'chat/completions',
    })
    const merged = mergeListingAndSchema(
      { rawId: 'm', unsupportedCapabilities: ['tools'] },
      walk,
    )
    expect(merged.capabilities).not.toContain('tools')
    expect(merged.capabilities).toContain('temperature')
    // The no keeps its listing source; the walk does not overwrite it.
    expect(merged.factSources?.capabilities?.tools).toEqual({
      derivation: 'listing',
    })
  })

  it('adds no schema flags to a stored map kept as unavailable', () => {
    const walk = walkRequestSchema(chatSchema, {
      derivation: 'upstream-spec',
      endpointId: 'x',
    })
    const merged = mergeListingAndSchema(
      { rawId: 'kept', capabilities: { reasoning: true, tools: false } },
      walk,
    )
    expect(merged.capabilities).toEqual({ reasoning: true, tools: false })
    expect(merged.factSources?.capabilities).toBeUndefined()
  })
})

describe('provenance helpers', () => {
  it('defaults untagged listing fields', () => {
    expect(listingSources({ rawId: 'x', contextWindow: 8_000 })).toEqual({
      contextWindow: { derivation: 'listing' },
    })
  })

  it('overlays provider tags on listing defaults', () => {
    expect(
      listingSources({
        rawId: 'x',
        contextWindow: 8_000,
        maxOutput: 4_000,
        factSources: { contextWindow: { derivation: 'docs-derived' } },
      }),
    ).toEqual({
      contextWindow: { derivation: 'docs-derived' },
      maxOutput: { derivation: 'listing' },
    })
  })

  it('tags docs facts per field', () => {
    const sources = tagDocsFacts(
      {
        contextWindow: 400_000,
        maxOutput: 128_000,
        modalities: { input: ['text'], output: ['text'] },
        capabilities: ['tools'],
      },
      'https://developers.openai.com/api/docs/models/gpt-5.md',
    )
    expect(sources.contextWindow?.derivation).toBe('docs-derived')
    expect(sources.capabilities?.tools?.path).toBe('capabilities.tools')
  })

  it('skips generated schemas at the rung check', () => {
    expect(schemaRung('generated')).toBeNull()
    expect(schemaRung('upstream-spec')).toBe('upstream-spec')
    expect(schemaRung(null)).toBeNull()
  })
})

describe('OpenRouter compare', () => {
  it('joins native ids onto OpenRouter slugs', () => {
    expect(openRouterJoinIds('openai', 'gpt-5-2025-08-07')).toEqual([
      'openai/gpt-5-2025-08-07',
      'openai/gpt-5',
    ])
    expect(
      openRouterJoinIds('anthropic', 'claude-sonnet-4-5-20250929'),
    ).toEqual([
      'anthropic/claude-sonnet-4-5-20250929',
      'anthropic/claude-sonnet-4-5',
      'anthropic/claude-sonnet-4.5',
    ])
    expect(openRouterJoinIds('grok', 'grok-4.6')).toEqual(['x-ai/grok-4.6'])
    expect(openRouterJoinIds('grok', 'grok-4.20-0309-non-reasoning')).toEqual([
      'x-ai/grok-4.20-0309-non-reasoning',
      'x-ai/grok-4.20',
    ])
    expect(openRouterJoinIds('grok', 'grok-4.20-multi-agent-0309')).toEqual([
      'x-ai/grok-4.20-multi-agent-0309',
      'x-ai/grok-4.20-multi-agent',
    ])
    expect(openRouterJoinIds('fal', 'x')).toEqual([])
  })

  it('reports flags we have that OpenRouter lacks, and the reverse', () => {
    const diffs = factDiscrepancies(
      {
        contextWindow: 200_000,
        maxOutput: 8_192,
        modalities: { input: ['text', 'image'], output: ['text'] },
        capabilities: { tools: true, temperature: true, seed: false },
        factSources: {
          capabilities: { tools: { derivation: 'upstream-spec' } },
        },
      },
      {
        rawId: 'anthropic/claude-sonnet-4.5',
        contextWindow: 200_000,
        maxOutput: 8_192,
        modalities: { input: ['text'], output: ['text'] },
        capabilities: { tools: true, top_p: true },
      },
    )
    expect(diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'modalities',
          oursDerivation: null,
        }),
        expect.objectContaining({
          field: 'capabilities.temperature',
          ours: true,
          openrouter: false,
          oursDerivation: null,
        }),
        expect.objectContaining({
          field: 'capabilities.top_p',
          ours: false,
          openrouter: true,
        }),
      ]),
    )
  })
})
