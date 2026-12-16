/**
 * MiniMax's "Compare Models" page (platform.minimax.io, seen 2026-12-16):
 * one row per text model in two HTML tables of its `.md` export. `Core
 * Capabilities` states input types, context and the output maximum;
 * `Parameter Support` states the `thinking` values and the effort levels.
 * It replaced the per-model clauses the chat spec's `max_completion_tokens`
 * description held, which now links here.
 *
 * Each table is found by its header cells, each fact by its column. A cell
 * that does not read whole gives that model no value for the fact, and a
 * model in two rows of one table gets none from that table. A page where
 * either table is missing throws.
 */
import { tokenCount } from './model-facts.ts'
import type { ModelReasoning } from './types.ts'

export const MINIMAX_MATRIX_URL =
  'https://platform.minimax.io/docs/guides/text-models-matrix.md'

/** A cell as its lines: a markdown hard break (`\` at a line end) splits. */
type Cell = Array<string>

/**
 * Every `<table>` of a markdown page as rows of cells. A self-closing cell
 * (`<td colSpan="4" />`) is empty. Throws on a table inside a cell.
 */
export function htmlTables(markdown: string): Array<Array<Array<Cell>>> {
  const tables: Array<Array<Array<Cell>>> = []
  for (const [, table = ''] of markdown.matchAll(
    /<table\b[^>]*>([\s\S]*?)<\/table>/g,
  )) {
    if (/<table\b/.test(table)) throw new Error('minimax: nested <table>')
    const rows: Array<Array<Cell>> = []
    for (const [, row = ''] of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
      const cells: Array<Cell> = []
      for (const match of row.matchAll(
        /<t([hd])\b[^>]*?(?:\/>|>([\s\S]*?)<\/t\1>)/g,
      )) {
        cells.push(
          (match[2] ?? '')
            .split(/\\[ \t]*\n/)
            .map((line) => line.replace(/\s+/g, ' ').trim())
            .filter((line) => line !== ''),
        )
      }
      rows.push(cells)
    }
    tables.push(rows)
  }
  return tables
}

const WIRE_ID = /^`([A-Za-z0-9][\w.-]*)`$/

/** A model cell's ids, one backtick id per line; null when it is not that. */
function cellIds(cell: Cell | undefined): Array<string> | null {
  if (!cell || cell.length === 0) return null
  const ids = cell.flatMap((line) => {
    const id = WIRE_ID.exec(line)?.[1]
    return id === undefined ? [] : [id]
  })
  return ids.length === cell.length ? ids : null
}

/** The table whose header row's first lines are `headers`, and its rows. */
function tableWith(
  tables: Array<Array<Array<Cell>>>,
  headers: Array<string>,
): { columns: Array<number>; rows: Array<Array<Cell>> } | null {
  for (const [head, ...rows] of tables) {
    const firsts = (head ?? []).map((cell) => cell[0] ?? '')
    const columns = headers.map((name) => firsts.indexOf(name))
    if (columns.every((column) => column >= 0)) return { columns, rows }
  }
  return null
}

/**
 * Each model's cells in one table. A group row (`Official Models` and an
 * empty cell) names no id; an id in two rows is dropped.
 */
function byModel(rows: Array<Array<Cell>>): Map<string, Array<Cell>> {
  const out = new Map<string, Array<Cell>>()
  const repeated = new Set<string>()
  for (const row of rows) {
    for (const id of cellIds(row[0]) ?? []) {
      if (out.has(id)) repeated.add(id)
      out.set(id, row)
    }
  }
  for (const id of repeated) out.delete(id)
  return out
}

const INPUT_TYPES = new Set(['text', 'image', 'video', 'audio'])

/** `Text, Image, Video` → `['text', 'image', 'video']`. */
function inputTypes(cell: Cell | undefined): Array<string> | null {
  if (cell?.length !== 1) return null
  const types = (cell[0] ?? '').split(/,\s*/).map((type) => type.toLowerCase())
  return types.includes('text') && types.every((type) => INPUT_TYPES.has(type))
    ? types
    : null
}

/**
 * A context: `1M`, `200K`, `1,000,000`, one plain count, nothing around
 * it. Decimal: the Anthropic SDK page states the same `1M` windows as
 * 1,000,000.
 */
function count(text: string | undefined): number | null {
  return text !== undefined && /^(?:\d+(?:\.\d+)?[KM]|[\d,]+)$/.test(text)
    ? tokenCount(text)
    : null
}

/**
 * `Default 128K / Max 256K`: the cell's one `Max` count, which must end
 * it. A default (with or without thinking) is not a cap. Here `K` is 1,024
 * tokens: until this page took them over, the chat spec stated the same
 * maximums exactly, `MiniMax-M4` 262,144 (`256K`) and `MiniMax-M3` /
 * `MiniMax-M3.1-Flash` 524,288 (`512K`). An `M` maximum has no such
 * statement behind it and is not read.
 */
function maximum(cell: Cell | undefined): number | null {
  const text = (cell ?? []).join(' ')
  if (text.split(/\bMax\b/).length !== 2) return null
  const value = /(?:^|\/ )Max (\S+)$/.exec(text)?.[1] ?? ''
  const kibi = /^(\d+)K$/.exec(value)?.[1]
  if (kibi !== undefined) return Number(kibi) * 1024
  return /^[\d,]+$/.test(value) ? tokenCount(value) : null
}

/**
 * The `thinking` and effort cells. `adaptive` among the thinking values is
 * the adaptive mode; `disabled` beside it states thinking can be turned
 * off, and `` `adaptive` only `` that it cannot. Efforts are the levels
 * line (`` `low` / … / `max` ``), plus `none` where a line says it
 * disables thinking. `No depth tuning` lists none.
 */
function reasoningOf(
  thinking: Cell | undefined,
  effort: Cell | undefined,
): ModelReasoning | null {
  const values = /^(`[a-z]+`(?: \/ `[a-z]+`)*)( only)?$/.exec(
    thinking?.[0] ?? '',
  )
  if (!values?.[1]) return null
  const names = [...values[1].matchAll(/`([a-z]+)`/g)].map((m) => m[1])
  if (!names.includes('adaptive')) return null
  const mandatory = names.includes('disabled') ? false : values[2] ? true : null
  if (values[2] && names.length !== 1) return null
  const reasoning: ModelReasoning = { mode: 'adaptive', mandatory }
  const levels = /^`[a-z]+`(?: \/ `[a-z]+`)+$/.test(effort?.[0] ?? '')
    ? [...(effort?.[0] ?? '').matchAll(/`([a-z]+)`/g)].flatMap((m) =>
        m[1] ? [m[1]] : [],
      )
    : []
  if (levels.length === 0) return reasoning
  const none = (effort ?? []).includes('`none`: disables thinking')
  if (none && mandatory === true) return null
  return { ...reasoning, efforts: none ? [...levels, 'none'] : levels }
}

export interface MinimaxMatrixFacts {
  contextWindow: number | null
  maxOutput: number | null
  input: Array<string> | null
  reasoning: ModelReasoning | null
}

/** Facts per model id the `Core Capabilities` table lists. */
export function parseMinimaxMatrix(
  markdown: string,
): Map<string, MinimaxMatrixFacts> {
  const tables = htmlTables(markdown)
  const core = tableWith(tables, [
    'Model',
    'Input',
    'Context',
    'Output (Default / Max)',
  ])
  const params = tableWith(tables, [
    'Model',
    '`thinking`',
    '`output_config.effort`',
  ])
  if (!core)
    throw new Error('minimax compare models: no Core Capabilities table')
  if (!params)
    throw new Error('minimax compare models: no Parameter Support table')
  const [, input, context, output] = core.columns
  const [, thinking, effort] = params.columns
  const settings = byModel(params.rows)
  const out = new Map<string, MinimaxMatrixFacts>()
  for (const [id, row] of byModel(core.rows)) {
    const param = settings.get(id)
    out.set(id, {
      contextWindow: count(row[context ?? -1]?.join(' ')),
      maxOutput: maximum(row[output ?? -1]),
      input: inputTypes(row[input ?? -1]),
      reasoning: param
        ? reasoningOf(param[thinking ?? -1], param[effort ?? -1])
        : null,
    })
  }
  return out
}
