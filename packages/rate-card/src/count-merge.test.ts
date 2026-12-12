import { describe, expect, it } from 'vitest'
import { bindInputs } from './evaluate.ts'
import type { RateCard } from './card.ts'

const inputs: RateCard['inputs'] = {
  all: { param: 'content', kind: 'count' },
  video: { param: 'content', kind: 'count', itemType: 'video_url' },
}

describe('count inputs with itemType', () => {
  it('filters arrays and single objects by type', () => {
    expect(
      bindInputs(
        { inputs },
        { content: [{ type: 'video_url' }, { type: 'text' }, 'video_url'] },
      ),
    ).toEqual({ all: 3, video: 1 })
    expect(bindInputs({ inputs }, { content: { type: 'video_url' } })).toEqual({
      all: 1,
      video: 1,
    })
    expect(bindInputs({ inputs }, { content: { type: 'text' } })).toEqual({
      all: 1,
      video: 0,
    })
    expect(bindInputs({ inputs }, { content: null })).toEqual({
      all: 0,
      video: 0,
    })
    expect(() => bindInputs({ inputs }, { content: 'video_url' })).toThrow()
  })
})
