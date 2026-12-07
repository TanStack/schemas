/**
 * Seed Audio 1.5 and Seed Speech 3.0, hand-written from the public docs.
 * Neither route is in the Ark Go SDK. Seed Audio 1.5 is synchronous
 * `POST /contents/generations` on the Ark host (not the video task path).
 * Seed Speech 3.0 is `POST /text-to-speech/{voice_id}/streaming` on the
 * voice host. Docs-derived: not probe-verified.
 *
 * Audio generation: https://ai.byteplus.com/ark/region:ap-southeast-1/docs/generate-audio-api.md
 * TTS 3.0 streaming: https://docs.byteplus.com/en/docs/byteplusvoice/seed-tts-3-0-http-streaming
 */
import { PROVENANCE_MARKER } from './types.ts'
import type { OpenApiDocument } from './types.ts'

const DOCS = { derivation: 'docs-derived' } as const

const DUBBING_LANGUAGES = [
  'zh',
  'en',
  'ja',
  'ko',
  'de',
  'fr',
  'pt-BR',
  'th',
  'id',
  'vi',
  'ms',
  'fil',
  'it',
  'ru',
  'nl',
  'pl',
  'tr',
  'sv',
  'es-ES',
  'es-MX',
  'ar',
  'pt-PT',
  'fi',
  'da',
  'no',
  'cs',
  'hu',
  'el',
  'ro',
  'hi',
]

const AUDIO_SAMPLE_RATES = [8000, 16000, 24000, 32000, 44100, 48000]

const audioSchemas: Record<string, Record<string, unknown>> = {
  AudioGenerationContent: {
    oneOf: [
      { $ref: '#/components/schemas/AudioGenerationText' },
      { $ref: '#/components/schemas/AudioGenerationAudio' },
      { $ref: '#/components/schemas/AudioGenerationImage' },
      { $ref: '#/components/schemas/AudioGenerationVideo' },
    ],
  },
  AudioGenerationText: {
    type: 'object',
    description:
      'Text prompt. Required for text-to-audio, multimodal reference-to-audio, and audio track separation. Video translation and dubbing rejects text. At most one text part. Each Chinese character, letter, digit, or symbol counts as one character toward the 10000 limit; the excess is truncated.',
    required: ['type', 'text'],
    properties: {
      type: { type: 'string', const: 'text' },
      text: { type: 'string', maxLength: 10000 },
    },
  },
  AudioGenerationAudio: {
    type: 'object',
    description:
      'Reference clip (`reference_audio`, 2–30s, up to 6, total ≤180s, ≤15MB each) or the clip to separate (`separate_audio`, one clip, 2–360s, ≤90MB). wav or mp3. The body must stay under 128MB.',
    required: ['type', 'role', 'audio_url'],
    properties: {
      type: { type: 'string', const: 'audio_url' },
      role: { type: 'string', enum: ['reference_audio', 'separate_audio'] },
      audio_url: {
        type: 'object',
        required: ['url'],
        properties: {
          url: {
            type: 'string',
            description:
              'https URL, data:audio/<format>;base64,…, speaker://<id>, or file://<id>.',
          },
        },
      },
    },
  },
  AudioGenerationImage: {
    type: 'object',
    description:
      'One reference image. Cannot be combined with audio or video. jpeg, png, webp, bmp, tiff, gif, heic, or heif.',
    required: ['type', 'role', 'image_url'],
    properties: {
      type: { type: 'string', const: 'image_url' },
      role: { type: 'string', enum: ['reference_image'] },
      image_url: {
        type: 'object',
        required: ['url'],
        properties: { url: { type: 'string' } },
      },
    },
  },
  AudioGenerationVideo: {
    type: 'object',
    description:
      'One reference video (`reference_video`) or the video to dub (`dubbing_video`). mp4 or mov, 4–360s, https or tos://. Dubbing rejects text.',
    required: ['type', 'role', 'video_url'],
    properties: {
      type: { type: 'string', const: 'video_url' },
      role: { type: 'string', enum: ['reference_video', 'dubbing_video'] },
      video_url: {
        type: 'object',
        required: ['url'],
        properties: { url: { type: 'string' } },
      },
    },
  },
  AudioGenerationRequest: {
    type: 'object',
    description:
      'Synchronous Seed Audio 1.5 generation. The four tasks are mutually exclusive and are implied by content roles, not a request field: text; reference_audio / reference_image / reference_video; separate_audio; dubbing_video. Failed or moderated audio is not billed. Billable duration is the response usage.duration_ms (original output, before speech_rate). Separation bills each output track, and a composite track counts as one; that sum is what duration_ms reports (max 2160000ms). Other tasks max 360000ms.',
    required: ['model', 'content'],
    properties: {
      model: {
        type: 'string',
        description: 'Model id, e.g. dola-seed-audio-1-5-261128.',
      },
      content: {
        type: 'array',
        items: { $ref: '#/components/schemas/AudioGenerationContent' },
      },
      audio_config: {
        type: 'object',
        description:
          'Rejected for video translation and dubbing, and for audio track separation.',
        properties: {
          loudness_rate: { type: 'integer', minimum: -50, maximum: 100 },
          pitch_rate: { type: 'integer', minimum: -12, maximum: 12 },
          sample_rate: { type: 'integer', enum: AUDIO_SAMPLE_RATES },
          speech_rate: {
            type: 'integer',
            minimum: -50,
            maximum: 100,
            description:
              '-50 is about 0.5×, 0 is 1×, 100 is about 2×. Does not change the billable duration.',
          },
        },
      },
      dubbing_config: {
        type: 'object',
        description:
          'Only when a content part has role dubbing_video. custom_subtitle and glossaries are mutually exclusive.',
        required: ['target_language'],
        properties: {
          target_language: { type: 'string', enum: DUBBING_LANGUAGES },
          custom_subtitle: {
            type: 'object',
            required: ['format', 'url'],
            properties: {
              format: { type: 'string', enum: ['srt'] },
              url: { type: 'string' },
            },
          },
          glossaries: {
            type: 'array',
            maxItems: 20,
            items: {
              type: 'object',
              required: ['source'],
              properties: {
                source: { type: 'string', maxLength: 50 },
                target: { type: 'string', maxLength: 50 },
              },
            },
          },
          dialogue_enhancement: {
            type: 'string',
            enum: ['off', 'low', 'medium', 'high'],
            description: 'Free. Default off.',
          },
        },
      },
      include: {
        type: 'array',
        items: {
          type: 'string',
          enum: [
            'video_url',
            'subtitles.srt',
            'subtitles.jsonl',
            'subtitles_source.srt',
            'subtitles_source.jsonl',
          ],
        },
      },
      output_format: {
        type: 'string',
        enum: ['wav', 'mp3', 'pcm', 'ogg_opus'],
        description: 'Default wav.',
      },
      watermark: {
        type: 'boolean',
        description:
          'Add an audio rhythm identifier at the end. Default false.',
      },
    },
  },
  AudioGenerationResponse: {
    type: 'object',
    description:
      'Returned on the same call. Download URLs last 24 hours and allow 100 downloads. Sample response ids are prefixed cg-.',
    properties: {
      id: { type: 'string' },
      model: { type: 'string' },
      created: { type: 'integer' },
      output_format: {
        type: 'string',
        enum: ['wav', 'mp3', 'pcm', 'ogg_opus'],
      },
      content: {
        type: 'object',
        properties: {
          audios: {
            type: 'array',
            maxItems: 6,
            description:
              'One track, except audio track separation which returns up to 6. A composite track is one entry.',
            items: {
              type: 'object',
              properties: {
                url: { type: 'string' },
                description: { type: 'string' },
                type: {
                  type: 'string',
                  enum: ['speaker', 'sfx', 'bgm', 'composite'],
                },
              },
            },
          },
          subtitles: {
            type: 'array',
            items: { $ref: '#/components/schemas/AudioGenerationSubtitle' },
          },
          subtitles_source: {
            type: 'array',
            items: { $ref: '#/components/schemas/AudioGenerationSubtitle' },
          },
          video_url: { type: 'string' },
        },
      },
      usage: {
        type: 'object',
        properties: {
          duration_ms: {
            type: 'integer',
            description:
              'Billable original output duration in milliseconds, before speech_rate. Separation max 2160000 (360s × up to 6 tracks). Other tasks max 360000. Dubbing matches the input video duration.',
          },
          final_duration_ms: {
            type: 'integer',
            description: 'Post-processed duration. Not the billed quantity.',
          },
        },
      },
      error: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          message: { type: 'string' },
        },
      },
    },
  },
  AudioGenerationSubtitle: {
    type: 'object',
    properties: {
      format: { type: 'string', enum: ['srt', 'jsonl'] },
      url: { type: 'string' },
    },
  },
}

/** Splice Seed Audio 1.5 onto an Ark document that does not already have it. */
export function withSeedAudioGeneration(
  spec: OpenApiDocument,
): OpenApiDocument {
  if (spec.paths?.['/contents/generations']) return spec
  return {
    ...spec,
    paths: {
      ...spec.paths,
      '/contents/generations': {
        post: {
          [PROVENANCE_MARKER]: DOCS,
          operationId: 'createAudioGeneration',
          summary:
            'Generate audio with Seed Audio 1.5 (synchronous — the result is in this response, not a video task)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  $ref: '#/components/schemas/AudioGenerationRequest',
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Generated audio, and video or subtitles when asked',
              content: {
                'application/json': {
                  schema: {
                    $ref: '#/components/schemas/AudioGenerationResponse',
                  },
                },
              },
            },
          },
        },
      },
    },
    components: {
      ...spec.components,
      schemas: { ...spec.components?.schemas, ...audioSchemas },
    },
  }
}

/**
 * TTS 3.0 bills characters as the voice billing page states: each Chinese
 * character counts as two; each English or Greek letter, punctuation mark,
 * special symbol, space, or carriage return counts as one. SSML characters
 * count. Audio-tag characters count at the same USD 20 per million.
 */
export const TTS3_BILLING_RULE =
  'Each Chinese character counts as two characters. Each English or Greek letter, punctuation mark, special symbol, space, or carriage return counts as one character. SSML characters count toward billing. Audio tag characters also count toward billing at USD 20 / million characters.'

const tts3Schemas: Record<string, Record<string, unknown>> = {
  TTS3StreamingRequest: {
    type: 'object',
    description: `Seed Speech 3.0 unidirectional HTTP stream. Provide text or ssml, never both. text is at most 10000 characters. model_id defaults to dola-seed-tts-3.0 and must match the voice. ${TTS3_BILLING_RULE}`,
    properties: {
      text: { type: 'string', maxLength: 10000 },
      ssml: { type: 'string' },
      model_id: {
        type: 'string',
        description: 'Default dola-seed-tts-3.0.',
      },
      language_code: {
        type: 'string',
        description: 'Default auto. A dialect code also selects the accent.',
      },
      output_format: {
        type: 'object',
        properties: {
          format: {
            type: 'string',
            enum: ['mp3', 'pcm', 'ogg_opus'],
            description: 'Default mp3.',
          },
          sample_rate: {
            type: 'integer',
            enum: [8000, 16000, 22050, 24000, 32000, 44100, 48000],
            description:
              'mp3 and pcm default to 24000. ogg_opus is always 48000.',
          },
          bit_rate: {
            type: 'integer',
            enum: [64000, 160000],
            description: 'mp3 and ogg_opus only. Omit for pcm.',
          },
        },
      },
      voice_settings: {
        type: 'object',
        properties: {
          speed: { type: 'number', minimum: 0.5, maximum: 2 },
          volume: { type: 'number', minimum: 0.5, maximum: 2 },
          pitch: { type: 'number', minimum: -12, maximum: 12 },
          instructions: { type: 'array', items: { type: 'string' } },
          similarity_boost: { type: 'boolean' },
        },
      },
      enable_subtitle: { type: 'boolean', description: 'Default false.' },
      pronunciation_dictionary: {
        type: 'object',
        properties: {
          tone: {
            type: 'array',
            items: { type: 'string' },
            description: 'term/(pinyin) or term/replacement.',
          },
        },
      },
      session_id: { type: 'string' },
      text_normalization: { type: 'boolean', description: 'Default true.' },
      enable_markdown_filter: {
        type: 'boolean',
        description: 'Default false.',
      },
      silence_duration: {
        type: 'integer',
        minimum: 0,
        maximum: 30000,
        description: 'Milliseconds of silence after the final sentence.',
      },
    },
  },
  TTS3StreamEvent: {
    type: 'object',
    description:
      'One JSONL event. The HTTP body is text/plain, one event per line: ready, then audio chunks, optional alignment, then final. Stop when final.reason is TTS_STREAM_FINAL_REASON_CLOSED. An error event is the body of a failed request.',
    required: ['event'],
    properties: {
      event: {
        type: 'string',
        enum: ['ready', 'audio', 'alignment', 'final', 'error'],
      },
      audio: {
        type: 'string',
        description: 'Base64 audio chunk on an audio event.',
      },
      words: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            word: { type: 'string' },
            startTime: { type: 'number', description: 'Seconds.' },
            endTime: { type: 'number', description: 'Seconds.' },
          },
        },
      },
      reason: { type: 'string' },
      request_id: { type: 'string' },
      error: { type: 'object' },
    },
  },
}

/** Voice-document path and components for Seed Speech 3.0. */
export function tts3VoiceAdditions(): {
  paths: NonNullable<OpenApiDocument['paths']>
  schemas: Record<string, Record<string, unknown>>
} {
  return {
    schemas: tts3Schemas,
    paths: {
      '/text-to-speech/{voice_id}/streaming': {
        post: {
          [PROVENANCE_MARKER]: DOCS,
          operationId: 'streamSpeech3',
          summary:
            'Stream speech with Seed Speech 3.0 (JSONL over HTTP; model_id dola-seed-tts-3.0)',
          parameters: [
            {
              name: 'voice_id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
              description:
                'An authorized voice id, URL-encoded as one path segment.',
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/TTS3StreamingRequest' },
              },
            },
          },
          responses: {
            '200': {
              description:
                'Newline-delimited JSON events (live Content-Type text/plain). The stored schema is one event.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/TTS3StreamEvent' },
                },
              },
            },
          },
        },
      },
    },
  }
}
