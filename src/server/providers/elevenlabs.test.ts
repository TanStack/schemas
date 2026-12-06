import { describe, expect, it } from 'vitest'

import { elevenlabsDialogueRoutes, elevenlabsEnumModels } from './elevenlabs.ts'
import type { OpenApiDocument } from './types.ts'

const jsonBody = (schema: unknown, type = 'application/json') => ({
  post: { requestBody: { content: { [type]: { schema } } } },
})

const spec = {
  openapi: '3.1.0',
  paths: {
    '/v1/music': jsonBody({ $ref: '#/components/schemas/Music' }),
    '/v1/text-to-voice/design': jsonBody({
      type: 'object',
      properties: {
        model_id: {
          type: 'string',
          enum: ['eleven_multilingual_ttv_v2', 'eleven_ttv_v3'],
        },
      },
    }),
    '/v1/sound-generation': jsonBody({ $ref: '#/components/schemas/SFX' }),
    '/v1/speech-to-text': jsonBody(
      {
        properties: {
          model_id: { type: 'string', examples: ['scribe_v2', 'scribe_v3'] },
        },
      },
      'multipart/form-data',
    ),
    '/v1/voice-changer/{voice_id}': jsonBody({}, 'multipart/form-data'),
  },
  components: {
    schemas: {
      Music: {
        properties: { model_id: { $ref: '#/components/schemas/MusicModelID' } },
      },
      MusicModelID: {
        type: 'string',
        enum: ['music_v1', 'music_v2', 'music_v2_5'],
        'x-fern-enum': { music_v1: { deprecated: true } },
      },
      SFX: {
        properties: { model_id: { $ref: '#/components/schemas/SFXModelId' } },
      },
      SFXModelId: { type: 'string', enum: ['eleven_text_to_sound_v2'] },
    },
  },
} as unknown as OpenApiDocument

describe('elevenlabsEnumModels', () => {
  it('reads model_id enums off each generation route', () => {
    expect(elevenlabsEnumModels(spec)).toEqual([
      { rawId: 'music_v1', schemaEndpointId: 'v1/music', deprecated: true },
      { rawId: 'music_v2', schemaEndpointId: 'v1/music', deprecated: false },
      { rawId: 'music_v2_5', schemaEndpointId: 'v1/music', deprecated: false },
      {
        rawId: 'eleven_multilingual_ttv_v2',
        schemaEndpointId: 'v1/text-to-voice/design',
        deprecated: false,
      },
      {
        rawId: 'eleven_ttv_v3',
        schemaEndpointId: 'v1/text-to-voice/design',
        deprecated: false,
      },
      {
        rawId: 'eleven_text_to_sound_v2',
        schemaEndpointId: 'v1/sound-generation',
        deprecated: false,
      },
      {
        rawId: 'scribe_v2',
        schemaEndpointId: 'v1/speech-to-text',
        deprecated: false,
      },
      {
        rawId: 'scribe_v3',
        schemaEndpointId: 'v1/speech-to-text',
        deprecated: false,
      },
    ])
  })

  it('throws when the speech-to-speech route is gone', () => {
    const { '/v1/voice-changer/{voice_id}': _gone, ...paths } = spec.paths ?? {}
    expect(() => elevenlabsEnumModels({ ...spec, paths })).toThrow(
      'v1/voice-changer/{voice_id}',
    )
  })

  it('throws when a route loses its enum', () => {
    const broken = {
      ...spec,
      paths: { ...spec.paths, '/v1/sound-generation': jsonBody({}) },
    } as OpenApiDocument
    expect(() => elevenlabsEnumModels(broken)).toThrow('v1/sound-generation')
  })
})

describe('elevenlabsDialogueRoutes', () => {
  const dialogue = (model_id: unknown) => ({
    post: {
      tags: ['text-to-dialogue'],
      requestBody: {
        content: {
          'application/json': { schema: { properties: { model_id } } },
        },
      },
    },
  })
  const withPaths = (paths: Record<string, unknown>) =>
    ({ ...spec, paths: { ...spec.paths, ...paths } }) as OpenApiDocument

  it('reads the default model of each text-to-dialogue route', () => {
    expect(
      elevenlabsDialogueRoutes(
        withPaths({
          '/v1/text-to-dialogue': dialogue({ default: 'eleven_v3' }),
          '/v1/text-to-dialogue/with-timestamps': dialogue({
            default: 'eleven_v3',
          }),
        }),
      ),
    ).toEqual([
      { rawId: 'eleven_v3', schemaEndpointId: 'v1/text-to-dialogue' },
      {
        rawId: 'eleven_v3',
        schemaEndpointId: 'v1/text-to-dialogue/with-timestamps',
      },
    ])
  })

  it('throws when the routes are gone or state no default', () => {
    expect(() => elevenlabsDialogueRoutes(spec)).toThrow('no text-to-dialogue')
    expect(() =>
      elevenlabsDialogueRoutes(
        withPaths({ '/v1/text-to-dialogue': dialogue({ type: 'string' }) }),
      ),
    ).toThrow('/v1/text-to-dialogue')
  })
})
