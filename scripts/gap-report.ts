/**
 * Gap report: which facts `@tanstack/ai-models` needs are still missing,
 * per provider and activity, with origin-link counts. Two HTTP requests
 * (`/v1/models`, `/v1/status`); no per-model detail calls. The unresolved
 * stated-upstream tally is the one `/v1/status` computed: a model row does
 * not carry the evidence.
 *
 *   pnpm run gap:report                       # JSON
 *   pnpm run gap:report -- --table            # readable, worst score first
 *   pnpm run gap:report -- --base http://localhost:3100
 *   pnpm run gap:report -- --check --providers grok,mistral --target 0.9
 *
 * `docs/source-silent/<provider>.md` lists facts a provider does not publish; those
 * are left out of that provider's score and listed under `silent`. `flags`
 * lists rows whose stored shape is wrong; flags do not change the score.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import {
  ACTIVITY_FACTS,
  CHAT_FACT_KEYS,
  FLAG_KEYS,
  UNCLASSIFIED,
  attachUnresolvedStatedUpstreams,
  buildReport,
  parseLedger,
} from '../src/lib/completeness.ts'
import type {
  FactKey,
  GapReport,
  Ledger,
  ModelRow,
  ProviderReport,
} from '../src/lib/completeness.ts'

// The scoring itself is shared with `GET /v1/status`.
export * from '../src/lib/completeness.ts'

const LEDGER_DIR = join(import.meta.dirname, '..', 'docs', 'source-silent')

/** The on-disk ledger; the Worker bundles the same files (`source-silent.ts`). */
export function readLedger(dir = LEDGER_DIR): Ledger | undefined {
  if (!existsSync(dir)) return undefined
  return parseLedger(
    readdirSync(dir)
      .filter((file) => file.endsWith('.md') && file !== 'README.md')
      .map((file) => readFileSync(join(dir, file), 'utf8'))
      .join('\n'),
  )
}

/** Providers below `target`. With no `names`, every scored provider. */
export function failing(
  report: GapReport,
  target: number,
  names?: Array<string>,
): Array<string> {
  if (!names) {
    return report.providers
      .filter((p) => p.score != null && p.score < target)
      .map((p) => p.provider)
  }
  const scores = new Map(report.providers.map((p) => [p.provider, p.score]))
  // A named provider with no rows at all fails. A provider that does not
  // has nothing scored scores null and is not below target.
  return names.filter((name) => {
    const score = scores.get(name)
    if (score === undefined) return true
    if (score === null) return false
    return score < target
  })
}

const MEDIA = ['image', 'video', 'audio'] as const
const MEDIA_FACT_KEYS: ReadonlyArray<FactKey> = ACTIVITY_FACTS.image
const pct = (score: number | null | undefined) =>
  score == null ? 'n/a' : score.toFixed(2)

/** `have/need` summed over `activities`, or `silent`. */
function factCell(
  p: ProviderReport,
  key: FactKey,
  activities: ReadonlyArray<string>,
): string {
  if (p.silent.includes(key)) return 'silent'
  let have = 0
  let need = 0
  let modelSilent = 0
  for (const name of activities) {
    const a = p.activities[name]
    have += a?.facts?.[key]?.have ?? 0
    need += a?.facts?.[key]?.need ?? 0
    modelSilent += a?.modelSilent[key] ?? 0
  }
  return `${have}/${need}${modelSilent ? ` (${modelSilent} model-silent)` : ''}`
}

/** Rows in activities with no fact set, which are listed but not scored. */
const unscoredRows = (p: ProviderReport) =>
  Object.values(p.activities).reduce(
    (sum, a) => sum + (a && a.facts === null ? a.rows : 0),
    0,
  )

export function formatTable(report: GapReport): string {
  const header = [
    'provider',
    'score',
    'rows',
    'chat',
    ...MEDIA,
    'noAct',
    'unscored',
    'originLinks',
    'unresolvedUpstreams',
    'm.dev',
    ...CHAT_FACT_KEYS,
    ...MEDIA_FACT_KEYS.map((key) => `media.${key}`),
    ...FLAG_KEYS,
  ]
  const body = report.providers.map((p) => [
    p.provider,
    pct(p.score),
    String(p.rows),
    ...(['chat', ...MEDIA] as const).map((name) => {
      const a = p.activities[name]
      return a ? `${pct(a.score)} (${a.rows})` : '-'
    }),
    String(p.activities[UNCLASSIFIED]?.rows ?? 0),
    String(unscoredRows(p)),
    String(p.originLinks),
    String(p.unresolvedStatedUpstreams),
    String(p.fromModelsDev),
    ...CHAT_FACT_KEYS.map((key) => factCell(p, key, ['chat'])),
    ...MEDIA_FACT_KEYS.map((key) => factCell(p, key, MEDIA)),
    ...FLAG_KEYS.map((key) => String(p.flags[key].length)),
  ])
  const width = (i: number) =>
    Math.max(...[header, ...body].map((line) => line[i]?.length ?? 0))
  return [header, ...body]
    .map((line) =>
      line
        .map((cell, i) =>
          i === 0 ? cell.padEnd(width(i)) : cell.padStart(width(i)),
        )
        .join('  '),
    )
    .join('\n')
}

export async function main(
  argv: Array<string> = process.argv.slice(2),
): Promise<number> {
  const { values } = parseArgs({
    // pnpm 11 passes `pnpm run gap:report -- --table` through with the `--`.
    args: argv[0] === '--' ? argv.slice(1) : argv,
    options: {
      base: { type: 'string', default: 'https://modelschemas.com' },
      table: { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
      providers: { type: 'string' },
      target: { type: 'string', default: '1' },
    },
  })
  const target = Number(values.target)
  if (!(target >= 0 && target <= 1)) {
    throw new Error(`--target must be between 0 and 1, got "${values.target}"`)
  }

  const modelsUrl = new URL('/v1/models?pricing=1&limit=20000', values.base)
  const statusUrl = new URL('/v1/status', values.base)
  const [modelsResponse, statusResponse] = await Promise.all([
    fetch(modelsUrl),
    fetch(statusUrl),
  ])
  if (!modelsResponse.ok) {
    throw new Error(`GET ${modelsUrl.href} → ${modelsResponse.status}`)
  }
  if (!statusResponse.ok) {
    throw new Error(`GET ${statusUrl.href} → ${statusResponse.status}`)
  }
  const { models } = (await modelsResponse.json()) as {
    models: Array<ModelRow>
  }
  const status = (await statusResponse.json()) as {
    providers?: Array<{
      id?: string
      completeness?: { unresolvedStatedUpstreams?: unknown }
    }>
  }
  const unresolved = new Map<string, number>()
  for (const provider of status.providers ?? []) {
    const count = provider.completeness?.unresolvedStatedUpstreams
    if (typeof provider.id === 'string' && typeof count === 'number') {
      unresolved.set(provider.id, count)
    }
  }

  const report = attachUnresolvedStatedUpstreams(
    buildReport(models, readLedger()),
    unresolved,
  )

  console.log(
    values.table ? formatTable(report) : JSON.stringify(report, null, 2),
  )

  if (!values.check) return 0
  const names = values.providers?.split(',').filter(Boolean)
  const below = failing(report, target, names)
  if (below.length > 0) {
    console.error(`below target ${target}: ${below.join(', ')}`)
    return 1
  }
  return 0
}

if (import.meta.main) {
  // Not process.exit: it drops what a pipe has not read yet, and the JSON
  // report is longer than one pipe buffer.
  process.exitCode = await main()
}
