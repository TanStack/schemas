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
  ).toThrow(
    'gemini model page: unreadable native thinking levels "minimal and imaginary"',
  )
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
// Monitor: gemini ingest_failed "gemini model page: unreadable native
// thinking levels" (source /docs/models/gemini-4-live.md, 24 polls on
// 2026-12-05). The page itself could not be fetched to capture its cell, so
// these cases pin the list forms the old split threw on and require the
// error to say which cell it could not read.
const thinkingCell = (levels: string) =>
  `| Capabilities | **[Thinking](https://ai.google.dev/gemini-api/docs/thinking)** Supported (${levels}) **[URL context](https://ai.google.dev/gemini-api/docs/url-context)** Not supported |`
it.each([
  ['low, medium, and high', ['low', 'medium', 'high']],
  ['`low`, `medium`, `high`', ['low', 'medium', 'high']],
  ['Minimal and High', ['minimal', 'high']],
  ['minimal, low, medium, and high', ['minimal', 'low', 'medium', 'high']],
])('reads the declared level list %s', (levels, efforts) => {
  expect(parsePageThinking(thinkingCell(levels))).toEqual({
    mode: 'effort',
    mandatory: null,
    efforts,
  })
})
it('names the Thinking cell it cannot read', () => {
  expect(() =>
    parsePageThinking(thinkingCell('adaptive, low and high')),
  ).toThrow(
    'gemini model page: unreadable native thinking levels "adaptive, low and high"',
  )
})
it('keeps a capitalised interleaved reasoning cell unknown instead of throwing', () => {
  expect(
    parsePageThinking(
      docs['gemini-3.8-live'].replace(
        'Supported (interleaved reasoning)',
        'Supported (Interleaved reasoning)',
      ),
    ),
  ).toBeNull()
})
it('throws on an empty item instead of dropping it', () => {
  expect(() => parsePageThinking(thinkingCell('low, , high'))).toThrow(
    'gemini model page: unreadable native thinking levels "low, , high"',
  )
})
it('cuts a long unread Thinking cell to 80 characters in the error', () => {
  // The Live guide's 3.8 Live Extended Thinking wording
  // (fixtures/gemini-native-audio-thinking.json): prose around the levels,
  // which this parser does not read. Still not the gemini-4-live page.
  const cell =
    'configurable background reasoning: `low`, `medium`, `high`; `minimal` is not supported'
  expect(() => parsePageThinking(thinkingCell(cell))).toThrow(
    `gemini model page: unreadable native thinking levels "${cell.slice(0, 80)}"`,
  )
})
