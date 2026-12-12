/**
 * Deterministic rate-card evaluator. ~100 lines of JSONLogic over
 * the closed vocabulary in `card.ts` — smaller than json-logic-js,
 * no `eval`, and it refuses instead of coercing: an unknown op, an unbound
 * input, a missing table key or a non-numeric operand throws, and so does a
 * price that is not a finite positive number. A refusal is an honest
 * "unknown"; a made-up number is a wrong price.
 */
import { CORE_OPS, currencyWrapper } from './card.ts'
import type {
  CoreOp,
  Expr,
  RateCard,
  RateCardEstimate,
  RateCardExample,
  RateCardInput,
  Table,
} from './card.ts'

export type RateCardErrorCode =
  | 'unknown-op'
  | 'unbound-var'
  | 'bad-input'
  | 'missing-key'
  | 'not-a-number'
  | 'not-comparable'
  | 'bad-result'
  | 'estimate-unavailable'
  | 'unknown-usage-key'
  | 'mixed-usage'

export class RateCardError extends Error {
  // Plain fields, not parameter properties: Node's type stripping (the
  // scripts run this file as source) refuses those.
  readonly code: RateCardErrorCode
  readonly input?: string
  /**
   * @param input The card input (its key in `card.inputs`) the caller did
   *   not supply, on `bad-input` "required" and `estimate-unavailable`.
   */
  constructor(code: RateCardErrorCode, message: string, input?: string) {
    super(message)
    this.name = 'RateCardError'
    this.code = code
    this.input = input
  }
}

type Vars = Record<string, unknown>

/**
 * A card's currency and the expression that yields the amount in it. Safe
 * on a card that was never parsed: a malformed wrapper, or no price at
 * all, throws `unknown-op` rather than naming a currency it cannot vouch
 * for.
 */
export function cardPrice(card: Pick<RateCard, 'price'>): {
  currency: string
  expr: Expr
} {
  const loose = card as { price?: unknown; currency?: unknown } | null
  const raw = loose?.price
  const wrapper = currencyWrapper(raw)
  if (raw == null || wrapper === 'malformed') {
    throw new RateCardError(
      'unknown-op',
      `price is not an expression or { currency: [code, expr] }: ${JSON.stringify(raw)}`,
    )
  }
  // The schema refuses this key; an unparsed card meant as another
  // currency must not be read as USD here either.
  if (loose?.currency !== undefined) {
    throw new RateCardError(
      'unknown-op',
      'currency is stated by wrapping price, not by a top-level key',
    )
  }
  return wrapper === null
    ? { currency: 'USD', expr: raw }
    : { currency: wrapper.currency, expr: wrapper.expr as Expr }
}

/** The ISO-4217 code a card's amounts are in: USD unless its price says. */
export function cardCurrency(card: Pick<RateCard, 'price'>): string {
  return cardPrice(card).currency
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isCoreOp = (op: string): op is CoreOp =>
  (CORE_OPS as readonly string[]).includes(op)

/** `{var: 'image_size.width'}` walks dotted paths. */
function readVar(vars: Vars, path: string): unknown {
  let value: unknown = vars
  for (const key of path.split('.')) {
    if (!isRecord(value) || !(key in value)) return undefined
    value = value[key]
  }
  return value
}

/**
 * `==` is strict, unlike JSONLogic's loose `==`: a number against a string
 * (Kling's `duration` "5" is bound as 5) refuses instead of quietly taking
 * the wrong branch.
 */
function same(a: unknown, b: unknown): boolean {
  const kind = (v: unknown) =>
    typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean'
      ? typeof v
      : undefined
  if (kind(a) === undefined || kind(a) !== kind(b)) {
    throw new RateCardError(
      'not-comparable',
      `${JSON.stringify(a)} vs ${JSON.stringify(b)}`,
    )
  }
  return a === b
}

const truthy = (v: unknown): boolean =>
  Array.isArray(v) ? v.length > 0 : Boolean(v)

function lookup(
  tables: Record<string, Table>,
  table: string,
  path: string[],
): number | undefined {
  let node: number | Table | undefined = tables[table]
  for (const key of path) {
    node = typeof node === 'object' ? node[key] : undefined
  }
  return typeof node === 'number' ? node : undefined
}

function evalExpr(
  expr: Expr,
  vars: Vars,
  tables: Record<string, Table>,
): unknown {
  if (typeof expr !== 'object') return expr
  const ev = (e: Expr) => evalExpr(e, vars, tables)
  const num = (e: Expr): number => {
    const v = ev(e)
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new RateCardError(
        'not-a-number',
        `${JSON.stringify(e)} → ${JSON.stringify(v)}`,
      )
    }
    return v
  }

  if ('lookup' in expr) {
    const { table, keys, default: fallback } = expr.lookup
    const path = keys.map((k) => {
      const key = ev(k)
      if (typeof key === 'string') return key
      if (typeof key === 'number') return String(key)
      throw new RateCardError(
        'missing-key',
        `${table}: key ${JSON.stringify(key)}`,
      )
    })
    const hit = lookup(tables, table, path)
    if (hit !== undefined) return hit
    if (fallback !== undefined) return ev(fallback)
    throw new RateCardError('missing-key', `${table}[${path.join('][')}]`)
  }

  const keys = Object.keys(expr)
  const op = keys[0]
  if (keys.length !== 1 || op === undefined || !isCoreOp(op)) {
    throw new RateCardError('unknown-op', keys.join(','))
  }
  const raw = expr[op]
  const args: Expr[] = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]
  const arg = (i: number): Expr => {
    const e = args[i]
    if (e === undefined) {
      throw new RateCardError('unknown-op', `${op}: missing operand ${i}`)
    }
    return e
  }
  const name = (e: Expr): string => {
    if (typeof e !== 'string') {
      throw new RateCardError('unbound-var', JSON.stringify(e))
    }
    return e
  }

  switch (op) {
    case 'var': {
      const v = readVar(vars, name(arg(0)))
      if (v === undefined) throw new RateCardError('unbound-var', name(arg(0)))
      return v
    }
    case 'missing':
      return args.map(name).filter((n) => readVar(vars, n) === undefined)
    case '+':
      return args.reduce<number>((sum, e) => sum + num(e), 0)
    case '*':
      return args.reduce<number>((product, e) => product * num(e), 1)
    case '-':
      return args.length === 1 ? -num(arg(0)) : num(arg(0)) - num(arg(1))
    case '/':
      return num(arg(0)) / num(arg(1))
    case 'max':
      return Math.max(...args.map(num))
    case 'min':
      return Math.min(...args.map(num))
    case 'ceil':
      return Math.ceil(num(arg(0)))
    case 'floor':
      return Math.floor(num(arg(0)))
    case '==':
      return same(ev(arg(0)), ev(arg(1)))
    case '!=':
      return !same(ev(arg(0)), ev(arg(1)))
    case '<':
      return num(arg(0)) < num(arg(1))
    case '<=':
      return num(arg(0)) <= num(arg(1))
    case '>':
      return num(arg(0)) > num(arg(1))
    case '>=':
      return num(arg(0)) >= num(arg(1))
    case 'and': {
      let last: unknown = true
      for (const e of args) {
        last = ev(e)
        if (!truthy(last)) return last
      }
      return last
    }
    case 'or': {
      let last: unknown = false
      for (const e of args) {
        last = ev(e)
        if (truthy(last)) return last
      }
      return last
    }
    case 'if': {
      // [cond, then, cond, then, ..., else]
      for (let i = 0; i + 1 < args.length; i += 2) {
        if (truthy(ev(arg(i)))) return ev(arg(i + 1))
      }
      return args.length % 2 === 1 ? ev(arg(args.length - 1)) : null
    }
  }
}

const isNumeric = (v: unknown): v is number | string =>
  (typeof v === 'number' && Number.isFinite(v)) ||
  (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))

/**
 * Bind every input from `vars` by param name, with defaults; the param of
 * each input that took one is appended to `defaulted`. Never applies an
 * `estimate`: a number input with one but no value throws `required` here
 * (see `priceDetailed`).
 */
export function bindInputs(
  card: Pick<RateCard, 'inputs'>,
  params: Vars,
  defaulted: string[] = [],
): Vars {
  const vars: Vars = {}
  for (const [name, input] of Object.entries(card.inputs)) {
    const raw = params[input.param]
    const orDefault = (fallback: unknown) => {
      if (raw == null && fallback !== undefined) defaulted.push(input.param)
      return raw ?? fallback
    }
    const bad = (why: string, value?: unknown) =>
      new RateCardError(
        'bad-input',
        `${name} (${input.param}): ${why}${value === undefined ? '' : ` ${JSON.stringify(value)}`}`,
        why === 'required' ? name : undefined,
      )
    switch (input.kind) {
      case 'count':
        if (raw == null) {
          vars[name] = 0
          // `defaulted` names omitted inputs. An explicit null is supplied.
          if (raw === undefined) defaulted.push(input.param)
        } else if (Array.isArray(raw)) {
          vars[name] =
            input.itemType === undefined
              ? raw.length
              : raw.filter(
                  (item) => isRecord(item) && item.type === input.itemType,
                ).length
        } else if (isRecord(raw)) {
          vars[name] =
            input.itemType === undefined || raw.type === input.itemType ? 1 : 0
        } else throw bad('expected a list or one object, got', raw)
        break
      case 'number': {
        const value = orDefault(input.default)
        if (value === undefined) throw bad('required')
        // Enum-typed durations arrive as strings ("5").
        if (!isNumeric(value)) throw bad('not a number:', value)
        vars[name] = Number(value)
        break
      }
      case 'boolean': {
        const value = orDefault(input.default)
        if (value === undefined) throw bad('required')
        if (typeof value !== 'boolean')
          throw bad('expected a boolean, got', value)
        vars[name] = value
        break
      }
      case 'enum': {
        const value = orDefault(input.default)
        if (value === undefined) throw bad('required')
        if (typeof value !== 'string' || !input.values.includes(value)) {
          throw bad(`not one of ${input.values.join('|')}:`, value)
        }
        vars[name] = value
        break
      }
      case 'dimensions': {
        const value = orDefault(input.default)
        if (
          isRecord(value) &&
          isNumeric(value.width) &&
          isNumeric(value.height)
        ) {
          vars[name] = {
            width: Number(value.width),
            height: Number(value.height),
          }
          break
        }
        const pixels =
          typeof value === 'string' ? /^(\d+)x(\d+)$/.exec(value) : null
        if (pixels) {
          vars[name] = { width: Number(pixels[1]), height: Number(pixels[2]) }
          break
        }
        if (typeof value === 'string' && input.levels?.includes(value)) {
          vars[name] = { level: value }
          break
        }
        const preset =
          typeof value === 'string' ? input.presets?.[value] : undefined
        if (!preset) throw bad('unknown size:', value)
        vars[name] = { width: preset[0], height: preset[1] }
        break
      }
    }
  }
  return vars
}

/**
 * The amount for this call, as billed, in the card's currency
 * (`cardCurrency(card)`; USD unless the card says otherwise). Never add
 * or compare amounts from cards in different currencies. Request-bound
 * levers read `request`;
 * usage-bound levers read `usage`. A usage key on the request body, or a
 * request field in usage, is not read. Omit `usage` only when every
 * usage-bound input has a default (or the card has none); token cards that
 * require `input_tokens` / `output_tokens` throw `bad-input` without them.
 * Never estimates: an omitted input that carries an `estimate` throws
 * `required` like any other — call `priceDetailed` to get a labelled
 * estimate. Throws `RateCardError` rather than returning a number it
 * cannot stand behind.
 */
export function price(
  card: RateCard,
  request: Vars = {},
  usage: Vars = {},
): number {
  return evaluate(card, request, usage, false).amount
}

export interface PriceResult {
  /** The price, in `currency`. */
  amount: number
  /** ISO-4217 code `amount` is in. */
  currency: string
  /** `amount` again when `currency` is USD; absent for any other currency. */
  usd?: number
  /**
   * Params of inputs the caller omitted whose value came from the card's
   * published `estimate`. Empty means every input was supplied (or a plain
   * default), so `amount` is the price as billed.
   */
  estimated: string[]
  /**
   * Params of inputs the caller omitted that took the card's `default` (an
   * omitted count input counts as an empty list). The card assumes these
   * values; it did not get them.
   */
  defaulted: string[]
  /**
   * Request keys the card does not read. Request-bound cards get full
   * request bodies, so these do not change the price.
   */
  ignored: string[]
}

/** Read each input's param from the request or usage object by bound. */
function collect(inputs: RateCard['inputs'], request: Vars, usage: Vars): Vars {
  const vars: Vars = {}
  for (const input of Object.values(inputs)) {
    const from = input.bound === 'usage' ? usage : request
    if (input.param in from) vars[input.param] = from[input.param]
  }
  return vars
}

/**
 * The request and usage keys a card reads, its estimate inputs included,
 * in card order.
 */
export function cardParams(card: Pick<RateCard, 'inputs'>): {
  request: string[]
  usage: string[]
} {
  const request = new Set<string>()
  const usage = new Set<string>()
  const add = (input: RateCardEstimate['inputs'][string]) =>
    (input.bound === 'usage' ? usage : request).add(input.param)
  for (const input of Object.values(card.inputs)) {
    add(input)
    const estimate = inputEstimate(input)
    if (estimate) Object.values(estimate.inputs).forEach(add)
  }
  return { request: [...request], usage: [...usage] }
}

/**
 * `price`, but an omitted input that carries an `estimate` is estimated
 * by it and named in `estimated`. An estimate that cannot be made for this
 * request throws `estimate-unavailable` naming the input to pass instead.
 * A usage key the card does not read throws `unknown-usage-key`, because a
 * dropped usage count is a wrong price. A request key the card does not
 * read is named in `ignored`.
 */
export function priceDetailed(
  card: RateCard,
  request: Vars = {},
  usage: Vars = {},
): PriceResult {
  const params = cardParams(card)
  const unknown = Object.keys(usage).filter(
    (key) => !params.usage.includes(key),
  )
  if (unknown.length > 0) {
    const reads = [
      ...params.request.map((param) => `request.${param}`),
      ...params.usage.map((param) => `usage.${param}`),
    ]
    throw new RateCardError(
      'unknown-usage-key',
      `${unknown.map((key) => `usage.${key}`).join(', ')}: not read by this card; it reads ${reads.join(', ') || 'no inputs'}`,
    )
  }
  return {
    ...evaluate(card, request, usage, true),
    ignored: Object.keys(request).filter(
      (key) => !params.request.includes(key),
    ),
  }
}

/** A number or boolean input's estimate, when it has one. */
function inputEstimate(input: RateCardInput): RateCardEstimate | undefined {
  return input.kind === 'number' || input.kind === 'boolean'
    ? input.estimate
    : undefined
}

/** Input names `{ var }` reads. `missing` checks absence, so it waits for none. */
function exprVars(expr: Expr, out: Set<string>): void {
  if (typeof expr !== 'object') return
  if ('lookup' in expr) {
    for (const key of expr.lookup.keys) exprVars(key, out)
    if (expr.lookup.default !== undefined) exprVars(expr.lookup.default, out)
    return
  }
  const op = Object.keys(expr)[0]
  if (op === undefined) return
  const raw = expr[op as CoreOp]
  const args: Expr[] = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]
  if (op === 'missing') return
  if (op === 'var') {
    const name = args[0]
    if (typeof name === 'string') {
      const root = name.split('.')[0]
      if (root) out.add(root)
    }
    return
  }
  for (const arg of args) exprVars(arg, out)
}

function evaluate(
  card: RateCard,
  request: Vars,
  usage: Vars,
  estimates: boolean,
): Omit<PriceResult, 'ignored'> {
  const given = collect(card.inputs, request, usage)
  const estimated: string[] = []
  const defaulted: string[] = []
  const direct: RateCard['inputs'] = {}
  const pending: Array<[string, string, RateCardEstimate]> = []
  for (const [name, input] of Object.entries(card.inputs)) {
    const estimate = inputEstimate(input)
    if (estimates && estimate && !(input.param in given)) {
      pending.push([name, input.param, estimate])
      estimated.push(input.param)
    } else {
      direct[name] = input
    }
  }
  const vars = bindInputs({ inputs: direct }, given, defaulted)
  // An estimate may read another estimated input (`completion_tokens` reads
  // `input_video`). Run one whose `{ var }`s are already bound, then repeat.
  const waiting = new Map(pending.map((item) => [item[0], item]))
  while (waiting.size > 0) {
    const ready = [...waiting.values()].filter(([, , estimate]) => {
      const needed = new Set<string>()
      exprVars(estimate.value, needed)
      for (const name of needed) {
        if (name in estimate.inputs || name in vars) continue
        if (waiting.has(name)) return false
      }
      return true
    })
    const next = ready[0]
    if (!next) {
      const [name, param] = waiting.values().next().value ?? []
      throw new RateCardError(
        'estimate-unavailable',
        `${name} (${param}): not supplied, and cannot be estimated for this request: estimate cycle`,
        name,
      )
    }
    const [name, param, estimate] = next
    waiting.delete(name)
    const kind = card.inputs[name]?.kind
    try {
      const own = bindInputs(
        estimate,
        collect(estimate.inputs, request, usage),
        defaulted,
      )
      const value = evalExpr(estimate.value, { ...vars, ...own }, card.tables)
      // Zero is a real count (no input images); a price of zero still refuses.
      const ok =
        kind === 'boolean'
          ? typeof value === 'boolean'
          : typeof value === 'number' && Number.isFinite(value) && value >= 0
      if (!ok) {
        throw new RateCardError(
          'bad-result',
          `estimate evaluated to ${JSON.stringify(value)}`,
        )
      }
      vars[name] = value
    } catch (error) {
      if (!(error instanceof RateCardError)) throw error
      throw new RateCardError(
        'estimate-unavailable',
        `${name} (${param}): not supplied, and cannot be estimated for this request: ${error.message}`,
        name,
      )
    }
  }
  const { currency, expr } = cardPrice(card)
  const amount = evalExpr(expr, vars, card.tables)
  // A source-published free card has a literal zero price. A paid formula that
  // evaluates to zero still signals an invalid or missing billable quantity.
  if (
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    (amount === 0 && expr !== 0)
  ) {
    throw new RateCardError(
      'bad-result',
      `price evaluated to ${JSON.stringify(amount)}`,
    )
  }
  return {
    amount,
    currency,
    ...(currency === 'USD' && { usd: amount }),
    estimated,
    defaulted,
  }
}

/** Relative tolerance when reproducing a source's worked example. */
const EXAMPLE_TOLERANCE = 0.01

export type ExampleResult = {
  example: RateCardExample
  ok: boolean
  usd?: number
  error?: string
}

/** Every worked example must reproduce within 1% or the card is rejected. */
export function verifyExamples(card: RateCard): ExampleResult[] {
  return card.examples.map((example) => {
    try {
      // Examples are a flat bag; each lever is read from request or usage
      // by bound, so the same dict in both slots is correct.
      const usd = price(card, example.params, example.params)
      const ok = Math.abs(usd - example.usd) <= example.usd * EXAMPLE_TOLERANCE
      return ok
        ? { example, ok, usd }
        : { example, ok, usd, error: `expected ${example.usd}, got ${usd}` }
    } catch (error) {
      const message =
        error instanceof RateCardError
          ? `${error.code}: ${error.message}`
          : String(error)
      return { example, ok: false, error: message }
    }
  })
}
