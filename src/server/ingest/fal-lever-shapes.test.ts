import { describe, expect, it } from 'vitest'

import {
  describeProperty,
  leverMismatches,
  leverShapes,
} from './fal-lever-shapes.ts'

/** Properties of the three live FAL input schemas of #766, read 2026-12-07. */
const GROK = leverShapes({
  properties: {
    image_url: { title: 'Image URL', type: 'string' },
    resolution: {
      enum: ['480p', '720p', '1080p'],
      type: 'string',
      default: '720p',
    },
    duration: { type: 'integer', minimum: 1, maximum: 15, default: 6 },
  },
})
const KLING = leverShapes({
  properties: {
    generate_audio: { type: 'boolean', default: true },
    duration: { enum: ['3', '5', '10'], type: 'string', default: '5' },
  },
})
const H3 = leverShapes({
  properties: {
    resolution: {
      type: 'string',
      enum: ['480P', '768P', '1080P'],
      default: '768P',
    },
    duration: { type: 'number', default: 5 },
  },
})

describe('leverMismatches', () => {
  it('refuses the three stored cards of #766', () => {
    expect(
      leverMismatches(
        {
          inputs: {
            image_url: { param: 'image_url', kind: 'boolean', default: false },
          },
        },
        GROK,
      ),
    ).toEqual(['image_url is string in the schema; the card reads a boolean'])
    expect(
      leverMismatches(
        {
          inputs: {
            generate_audio: {
              param: 'generate_audio',
              kind: 'enum',
              values: ['off', 'on', 'voice_control'],
            },
          },
        },
        KLING,
      ),
    ).toEqual([
      'generate_audio is boolean in the schema; the card reads one of the strings off|on|voice_control',
    ])
    expect(
      leverMismatches(
        {
          inputs: {
            resolution: {
              param: 'resolution',
              kind: 'enum',
              values: ['480p', '768p', '1080p'],
            },
          },
        },
        H3,
      ),
    ).toEqual([
      'resolution is "480P" | "768P" | "1080P" in the schema; the card lists 480p, 768p, 1080p',
    ])
  })

  it('accepts levers typed and spelled as the schema sends them', () => {
    expect(
      leverMismatches(
        {
          inputs: {
            // Kling's duration is a string enum of numbers.
            duration: { param: 'duration', kind: 'number', default: 5 },
            audio: { param: 'generate_audio', kind: 'boolean', default: true },
          },
        },
        KLING,
      ),
    ).toEqual([])
    expect(
      leverMismatches(
        {
          inputs: {
            resolution: {
              param: 'resolution',
              kind: 'enum',
              values: ['480P', '768P', '1080P'],
            },
            // Usage-bound, untyped and card-level levers are not judged.
            seconds: { param: 'duration', kind: 'boolean', bound: 'usage' },
            tokens: { param: 'input_tokens', kind: 'number' },
          },
        },
        H3,
      ),
    ).toEqual([])
    expect(leverMismatches({ inputs: {} }, undefined)).toEqual([])
  })

  it('reads a property through $ref, allOf and a nullable anyOf', () => {
    const shapes = leverShapes({
      $defs: { Size: { type: 'string', enum: ['1K', '2K'] } },
      properties: {
        size: { allOf: [{ $ref: '#/$defs/Size' }], default: '1K' },
        images: { anyOf: [{ type: 'array' }, { type: 'null' }] },
        anything: {},
      },
    })
    expect(shapes.get('size')).toEqual({
      types: ['string'],
      values: ['1K', '2K'],
      default: '1K',
    })
    expect(shapes.get('images')).toEqual({ types: ['array'], values: null })
    expect(shapes.has('anything')).toBe(false)
    expect(
      leverMismatches(
        {
          inputs: {
            images: { param: 'images', kind: 'count' },
            size: { param: 'size', kind: 'count' },
          },
        },
        shapes,
      ),
    ).toEqual(['size is "1K" | "2K" in the schema; the card counts a list'])
  })
})

describe('leverShapes', () => {
  it('leaves a self-referencing union untyped instead of walking it', () => {
    const wide = Array.from({ length: 10 }, () => ({ $ref: '#/$defs/Loop' }))
    const started = performance.now()
    const shapes = leverShapes({
      $defs: { Loop: { anyOf: [...wide, { type: 'string' }] } },
      properties: { loop: { $ref: '#/$defs/Loop' } },
    })
    expect(shapes.has('loop')).toBe(false)
    expect(performance.now() - started).toBeLessThan(100)
  })
})

describe('describeProperty', () => {
  it('states type or values, and the default, for the extract prompt', () => {
    expect(describeProperty('resolution', H3)).toBe(
      'resolution ("480P" | "768P" | "1080P", default "768P")',
    )
    expect(describeProperty('image_url', GROK)).toBe('image_url (string)')
    expect(describeProperty('generate_audio', KLING)).toBe(
      'generate_audio (boolean, default true)',
    )
    expect(describeProperty('prompt', GROK)).toBe('prompt')
  })
})

/** The stored cards of #770 against their live input schemas, read 2026-12-07. */
describe('leverMismatches (#770)', () => {
  const enumCard = (param: string, values: Array<string>) => ({
    inputs: { [param]: { param, kind: 'enum' as const, values } },
  })
  const resolution = (values: Array<string>) =>
    leverShapes({
      properties: { resolution: { type: 'string', enum: values } },
    })
  const IMAGE_SIZE = leverShapes({
    $defs: {
      ImageSize: {
        type: 'object',
        properties: {
          width: { type: 'integer', default: 512 },
          height: { type: 'integer', default: 512 },
        },
      },
    },
    properties: {
      image_size: {
        default: 'square_hd',
        anyOf: [
          { $ref: '#/$defs/ImageSize' },
          { enum: ['square_hd', 'landscape_16_9'], type: 'string' },
          { type: 'null' },
        ],
      },
    },
  })

  it('refuses an enum that lists fewer values than the schema', () => {
    expect(
      leverMismatches(
        enumCard('resolution', ['1K']),
        resolution(['1K', '2K', '4K']),
      ),
    ).toEqual([
      'resolution is "1K" | "2K" | "4K" in the schema; the card omits 2K, 4K',
    ])
    expect(
      leverMismatches(
        enumCard('resolution', ['1K', '2K']),
        resolution(['1k', '1.5k', '2k']),
      ),
    ).toEqual([
      'resolution is "1k" | "1.5k" | "2k" in the schema; the card lists 1K, 2K',
    ])
    expect(
      leverMismatches(
        enumCard('resolution', ['1K', '2K', '4K']),
        resolution(['1K', '2K', '4K']),
      ),
    ).toEqual([])
  })

  it('refuses named sizes where the schema takes {width, height}', () => {
    expect(
      leverMismatches(enumCard('image_size', ['1024x1024']), IMAGE_SIZE),
    ).toEqual([
      'image_size is {width, height} | "square_hd" | "landscape_16_9" in the schema; the card reads names only; read the size with kind "dimensions"',
    ])
    expect(
      leverMismatches(
        { inputs: { image_size: { param: 'image_size', kind: 'dimensions' } } },
        IMAGE_SIZE,
      ),
    ).toEqual([])
    expect(describeProperty('image_size', IMAGE_SIZE)).toBe(
      'image_size ({width, height} | "square_hd" | "landscape_16_9", default "square_hd")',
    )
  })
})
