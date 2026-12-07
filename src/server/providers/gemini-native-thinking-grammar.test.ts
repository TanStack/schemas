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
it('reads a serial-comma level list (gemini-4-live ingest_failed)', () => {
  // Production, 2026-12-07: 25 failures over 24 polls on
  // models/gemini-4-live.md. The sandbox could not fetch that page, so
  // this is the 3.7 Flash cell (above) written with the serial comma.
  const cell =
    '| Capabilities | **[Thinking](https://ai.google.dev/gemini-api/docs/thinking)** Supported (low, medium, and high) |'
  expect(parsePageThinking(cell)).toEqual({
    mode: 'effort',
    mandatory: null,
    efforts: ['low', 'medium', 'high'],
  })
})
it('names the unread Thinking cell in the error', () => {
  const page = docs['gemini-3.1-flash-lite-image'].replace(
    'minimal and high',
    'minimal and imaginary',
  )
  expect(() => parsePageThinking(page)).toThrow(
    'gemini model page: unreadable native thinking levels "minimal and imaginary"',
  )
})
