import { expect, it } from 'vitest'
import docs from './fixtures/gemini-native-thinking-grammar.json'
import { parsePageThinking } from './gemini-features.ts'

it('reads native conjunction lists without inventing levels', () => {
  expect(parsePageThinking(docs['gemini-3.1-flash-lite-image'])).toEqual({
    mode: 'effort',
    mandatory: null,
    efforts: ['minimal', 'high'],
  })
})
it('keeps native interleaved reasoning controls unknown when configuration is unsupported', () => {
  expect(docs['gemini-3.8-live']).toContain('`thinking_level` is not supported')
  expect(parsePageThinking(docs['gemini-3.8-live'])).toBeNull()
})
it('rejects unknown declared levels and ignores fenced declarations', () => {
  expect(() =>
    parsePageThinking(
      docs['gemini-3.1-flash-lite-image'].replace(
        'minimal and high',
        'minimal and imaginary',
      ),
    ),
  ).toThrow()
  expect(
    parsePageThinking('```\n' + docs['gemini-3.1-flash-lite-image'] + '\n```'),
  ).toBeNull()
})
it('reads a deprecated page that names minimal as unsupported (#432)', () => {
  // The Capabilities cell of models/gemini-3.7-flash.md.txt on 2026-10-23.
  const cell =
    '| Capabilities | **[Thinking](https://ai.google.dev/gemini-api/docs/thinking)** Supported (low, medium, high) Note: `minimal` is not supported and returns an error. |'
  expect(parsePageThinking(cell)).toEqual({
    mode: 'effort',
    mandatory: null,
    efforts: ['low', 'medium', 'high'],
  })
})
it('reads a serial-comma level list in the Thinking cell', () => {
  // The upstream page (models/gemini-4-live.md, 2026-12-07) could not be
  // fetched from the fix job, so this is the 3.1 Flash-Lite Image page with
  // its cell rewritten as a serial-comma list. Before the fix, the empty item
  // between `,` and `and` threw "unreadable native thinking levels".
  expect(
    parsePageThinking(
      docs['gemini-3.1-flash-lite-image'].replace(
        'Supported (minimal and high)',
        'Supported (minimal, low, and high)',
      ),
    ),
  ).toEqual({
    mode: 'effort',
    mandatory: null,
    efforts: ['minimal', 'low', 'high'],
  })
})
it('names the unreadable Thinking cell in the error', () => {
  const page = docs['gemini-3.8-live'].replace(
    'Supported (interleaved reasoning)',
    'Supported (interleaved reasoning, high)',
  )
  expect(() => parsePageThinking(page)).toThrow(
    'gemini model page: unreadable native thinking levels "Thinking Supported (interleaved reasoning, high)"',
  )
  expect(() =>
    parsePageThinking(
      docs['gemini-3.1-flash-lite-image'].replace(
        'Supported (minimal and high)',
        'Supported (, and )',
      ),
    ),
  ).toThrow('unreadable native thinking levels')
})
