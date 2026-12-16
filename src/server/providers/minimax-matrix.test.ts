import { describe, expect, it } from 'vitest'

import { MINIMAX_MATRIX_PAGE } from './fixtures/minimax-2026-12.ts'
import { htmlTables, parseMinimaxMatrix } from './minimax-matrix.ts'

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']

describe('parseMinimaxMatrix', () => {
  it('reads every model of the 2026-12-16 Compare Models page', () => {
    expect(Object.fromEntries(parseMinimaxMatrix(MINIMAX_MATRIX_PAGE))).toEqual(
      {
        'MiniMax-M4': {
          contextWindow: 1_000_000,
          maxOutput: 262_144,
          input: ['text', 'image', 'video'],
          reasoning: { mode: 'adaptive', mandatory: true, efforts: LEVELS },
        },
        'MiniMax-M4-Highspeed': {
          contextWindow: 1_000_000,
          maxOutput: 262_144,
          input: ['text', 'image', 'video'],
          reasoning: { mode: 'adaptive', mandatory: true, efforts: LEVELS },
        },
        'MiniMax-M3.1-Flash': {
          contextWindow: 1_000_000,
          maxOutput: 524_288,
          input: ['text', 'image', 'video'],
          reasoning: { mode: 'adaptive', mandatory: true, efforts: LEVELS },
        },
        // `No depth tuning`: no levels; `disabled` turns thinking off.
        'MiniMax-M3': {
          contextWindow: 1_000_000,
          maxOutput: 524_288,
          input: ['text', 'image', 'video'],
          reasoning: { mode: 'adaptive', mandatory: false },
        },
        // The defaults beside `Max 384K` are not the cap.
        'DeepSeek-Flash': {
          contextWindow: 1_000_000,
          maxOutput: 393_216,
          input: ['text', 'image'],
          reasoning: {
            mode: 'adaptive',
            mandatory: false,
            efforts: [...LEVELS, 'none'],
          },
        },
      },
    )
  })

  it('reads the group rows and self-closing cells as empty', () => {
    const [core] = htmlTables(MINIMAX_MATRIX_PAGE)
    expect(core?.[1]).toEqual([['Official Models'], []])
    expect(core?.[2]?.[4]).toEqual(['Always on (`adaptive`)', 'Default `max`'])
  })

  it('throws when either table is gone', () => {
    expect(() =>
      parseMinimaxMatrix(
        MINIMAX_MATRIX_PAGE.replace('<th>Context</th>', '<th>Window</th>'),
      ),
    ).toThrow('no Core Capabilities table')
    expect(() =>
      parseMinimaxMatrix(
        MINIMAX_MATRIX_PAGE.replace('<th>`thinking`</th>', '<th>Thinking</th>'),
      ),
    ).toThrow('no Parameter Support table')
  })

  it('reads no maximum in M, nor one the cell does not end with', () => {
    const facts = (page: string) =>
      parseMinimaxMatrix(page).get('MiniMax-M4')?.maxOutput
    expect(
      facts(MINIMAX_MATRIX_PAGE.replace('Max 256K</td>', 'Max 1M</td>')),
    ).toBeNull()
    expect(
      facts(
        MINIMAX_MATRIX_PAGE.replace('Max 256K</td>', 'Max 256K (beta)</td>'),
      ),
    ).toBeNull()
    expect(
      facts(
        MINIMAX_MATRIX_PAGE.replace(
          'Default 128K / Max 256K</td>',
          'Max 128K / Max 256K</td>',
        ),
      ),
    ).toBeNull()
  })

  it('gives no input types when one does not read', () => {
    const page = MINIMAX_MATRIX_PAGE.replace(
      '<td>Text, Image</td>',
      '<td>Text, Image, PDF</td>',
    )
    expect(parseMinimaxMatrix(page).get('DeepSeek-Flash')?.input).toBeNull()
  })

  it('drops a model listed in two rows', () => {
    const page = MINIMAX_MATRIX_PAGE.replace(
      '<td>`MiniMax-M4-Highspeed`</td>',
      '<td>`MiniMax-M4`</td>',
    )
    const rows = parseMinimaxMatrix(page)
    expect(rows.has('MiniMax-M4')).toBe(false)
    expect(rows.has('MiniMax-M4-Highspeed')).toBe(false)
  })

  it('stores no reasoning that says both always-on and none', () => {
    const page = MINIMAX_MATRIX_PAGE.replace(
      '<td>`MiniMax-M3.1-Flash`</td>\n      <td>`adaptive` only\\\n      Default on</td>\n      <td>`low` / `medium` / `high` / `xhigh` / `max`\\\n      Default `max`</td>',
      '<td>`MiniMax-M3.1-Flash`</td>\n      <td>`adaptive` only\\\n      Default on</td>\n      <td>`low` / `medium` / `high` / `xhigh` / `max`\\\n      `none`: disables thinking</td>',
    )
    expect(page).not.toBe(MINIMAX_MATRIX_PAGE)
    expect(parseMinimaxMatrix(page).get('MiniMax-M3.1-Flash')?.reasoning).toBe(
      null,
    )
  })

  it('stores no reasoning when the thinking values do not read', () => {
    const page = MINIMAX_MATRIX_PAGE.replace(
      '<td>`enabled` / `adaptive` / `disabled`\\',
      '<td>`enabled` / `disabled`\\',
    )
    expect(page).not.toBe(MINIMAX_MATRIX_PAGE)
    expect(parseMinimaxMatrix(page).get('DeepSeek-Flash')?.reasoning).toBe(null)
  })
})
