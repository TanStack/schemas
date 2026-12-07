/**
 * What an endpoint's input schema states about each request property, and
 * where a card's request-bound lever disagrees with it (#766). A card that
 * types `image_url` as a boolean, or spells `768P` as `768p`, cannot price
 * a request the endpoint accepts. Nor can one that lists fewer values than
 * the schema, or names sizes where the schema takes `{width, height}` (#770).
 */
import type { RateCard } from '@modelschemas/rate-card'

import { requestSchemaProperties } from '#/server/providers/fact-sources.ts'

export interface LeverShape {
  /** JSON Schema types the property accepts, `null` left out. */
  types: ReadonlyArray<string>
  /**
   * Every value it accepts; null when some branch is not an enum. A
   * `{width, height}` branch is `dimensions`, not a value.
   */
  values: ReadonlyArray<unknown> | null
  /** It also takes a `{width, height}` object (FAL's `image_size`). */
  dimensions?: true
  default?: unknown
}

export type LeverShapes = ReadonlyMap<string, LeverShape>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Schema nodes one property may visit. The depth cap alone lets a
 * self-referencing union fan out to width^8; past this the property is
 * untyped.
 */
const LEAF_BUDGET = 256

/** The plain schemas a property can be, through `$ref`, allOf and anyOf/oneOf. */
function leaves(
  defs: Record<string, unknown>,
  node: unknown,
  budget: { left: number },
  depth = 0,
): Array<Record<string, unknown>> {
  if (--budget.left < 0 || !isRecord(node) || depth > 8) return []
  if (typeof node.$ref === 'string') {
    const { $ref, ...rest } = node
    const target = defs[$ref.slice($ref.lastIndexOf('/') + 1)]
    return leaves(
      defs,
      { ...(isRecord(target) ? target : {}), ...rest },
      budget,
      depth + 1,
    )
  }
  if (Array.isArray(node.allOf)) {
    const { allOf, ...rest } = node
    const parts = allOf.flatMap((part) => leaves(defs, part, budget, depth + 1))
    // Several alternatives inside an allOf: not a shape this reads.
    return parts.length === 1 ? [{ ...parts[0], ...rest }] : []
  }
  const union = node.anyOf ?? node.oneOf
  if (Array.isArray(union)) {
    return union.flatMap((branch) => leaves(defs, branch, budget, depth + 1))
  }
  return [node]
}

function leafValues(leaf: Record<string, unknown>): Array<unknown> | null {
  if (Array.isArray(leaf.enum)) return leaf.enum as Array<unknown>
  return 'const' in leaf ? [leaf.const] : null
}

function leafTypes(leaf: Record<string, unknown>): Array<string> | null {
  const stated = Array.isArray(leaf.type) ? leaf.type : [leaf.type]
  const types = stated.filter((type) => typeof type === 'string')
  if (types.length > 0) return types
  const values = leafValues(leaf)
  return values && values.length > 0
    ? [...new Set(values.map((value) => typeof value))]
    : null
}

/** Null when the schema does not state the property's type. */
function shapeOf(
  defs: Record<string, unknown>,
  property: unknown,
): LeverShape | null {
  const types = new Set<string>()
  let values: Array<unknown> | null = []
  let dimensions = false
  const budget = { left: LEAF_BUDGET }
  const all = leaves(defs, property, budget)
  if (all.length === 0 || budget.left < 0) return null
  for (const leaf of all) {
    const leafType = leafTypes(leaf)
    if (leafType === null) return null
    if (leafType.every((type) => type === 'null')) continue
    if (
      isRecord(leaf.properties) &&
      'width' in leaf.properties &&
      'height' in leaf.properties
    ) {
      dimensions = true
      types.add('object')
      continue
    }
    for (const type of leafType) if (type !== 'null') types.add(type)
    const own = leafValues(leaf)
    values = values === null || own === null ? null : [...values, ...own]
  }
  if (types.size === 0) return null
  const stated = isRecord(property) && 'default' in property
  return {
    types: [...types],
    values,
    ...(dimensions ? { dimensions: true as const } : {}),
    ...(stated ? { default: property.default } : {}),
  }
}

/** The shape of each top-level property of a bundled input schema. */
export function leverShapes(schema: unknown): Map<string, LeverShape> {
  const defs = isRecord(schema) && isRecord(schema.$defs) ? schema.$defs : {}
  const shapes = new Map<string, LeverShape>()
  for (const [name, property] of Object.entries(
    requestSchemaProperties(schema),
  )) {
    const shape = shapeOf(defs, property)
    if (shape) shapes.set(name, shape)
  }
  return shapes
}

function describe(shape: LeverShape): string {
  if (!shape.values) return shape.types.join(' | ')
  return [
    ...(shape.dimensions ? ['{width, height}'] : []),
    ...shape.values.map((value) => JSON.stringify(value)),
  ].join(' | ')
}

/** One prompt line per allowed property: `resolution ("480P" | "768P", default "768P")`. */
export function describeProperty(name: string, shapes?: LeverShapes): string {
  const shape = shapes?.get(name)
  if (!shape) return name
  const fallback =
    shape.default === undefined
      ? ''
      : `, default ${JSON.stringify(shape.default)}`
  return `${name} (${describe(shape)}${fallback})`
}

const isNumeric = (value: unknown): boolean =>
  typeof value === 'number' ||
  (typeof value === 'string' &&
    value.trim() !== '' &&
    Number.isFinite(Number(value)))

/**
 * Why each request-bound input cannot read its property as the schema
 * sends it; empty when the card fits. A property the schema does not type
 * (or a dotted child) is not judged.
 */
export function leverMismatches(
  card: Pick<RateCard, 'inputs'>,
  shapes: LeverShapes | undefined,
): Array<string> {
  const out: Array<string> = []
  for (const input of Object.values(card.inputs)) {
    if (input.bound === 'usage') continue
    const shape = shapes?.get(input.param)
    if (!shape) continue
    const has = (...types: Array<string>): boolean =>
      types.some((type) => shape.types.includes(type))
    const wrong = (why: string): void => {
      out.push(
        `${input.param} is ${describe(shape)} in the schema; the card ${why}`,
      )
    }
    switch (input.kind) {
      case 'boolean':
        if (!has('boolean')) wrong('reads a boolean')
        break
      case 'count':
        if (!has('array')) wrong('counts a list')
        break
      case 'number':
        // Enum-typed durations arrive as strings ("5").
        if (
          !has('number', 'integer') &&
          !(has('string') && (shape.values?.some(isNumeric) ?? true))
        ) {
          wrong('reads a number')
        }
        break
      case 'enum': {
        if (!has('string')) {
          wrong(`reads one of the strings ${input.values.join('|')}`)
          break
        }
        if (shape.dimensions) {
          wrong('reads names only; read the size with kind "dimensions"')
          break
        }
        const accepted = shape.values
        if (accepted === null) break
        const unknown = input.values.filter((v) => !accepted.includes(v))
        // A request the endpoint accepts must reach the price (#770).
        const omitted = accepted.filter(
          (v) => typeof v === 'string' && !input.values.includes(v),
        )
        if (unknown.length > 0) wrong(`lists ${unknown.join(', ')}`)
        else if (omitted.length > 0) wrong(`omits ${omitted.join(', ')}`)
        break
      }
      case 'dimensions':
        if (!shape.dimensions && !has('string')) wrong('reads a size')
        break
    }
  }
  return out
}
