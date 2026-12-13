/**
 * Pull a Source CI environment into `.env.local` for local dev.
 *
 * Existing local-only keys that the environment does not define are kept.
 * Values are never printed. Dry run unless `--write` is passed.
 * Production is write-only, so this cannot read it.
 *
 * Usage:
 *   pnpm run secrets:pull                  # write .env.local (the npm script passes --write)
 *   node scripts/pull-secrets.ts           # report
 *   node scripts/pull-secrets.ts --write   # write .env.local
 *   node scripts/pull-secrets.ts --env preview
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

import {
  formatEnvFile,
  parseEnvFile,
  parseEnvFlag,
  sourceEnv,
} from './secrets.ts'

const dest = '.env.local'
const write = process.argv.includes('--write')
const env = parseEnvFlag(process.argv.slice(2), 'development')

const fromSource = sourceEnv(env)
const existing = existsSync(dest)
  ? parseEnvFile(readFileSync(dest, 'utf8'))
  : {}

const localOnly: Record<string, string> = {}
for (const [name, value] of Object.entries(existing)) {
  if (!(name in fromSource)) localOnly[name] = value
}
const next = { ...localOnly, ...fromSource }

const names = [
  ...new Set([...Object.keys(existing), ...Object.keys(next)]),
].sort()
const rows: Array<[string, string]> = []
for (const name of names) {
  const was = name in existing
  const will = name in fromSource
  if (will && was) rows.push([name, 'update'])
  else if (will) rows.push([name, 'CREATE'])
  else rows.push([name, 'keep (local only)'])
}

const width = rows.length > 0 ? Math.max(...rows.map(([n]) => n.length)) : 0
console.log(
  `\nSource environment: ${env}   dest: ${dest}   mode: ${write ? 'WRITE' : 'dry run'}\n`,
)
for (const [name, action] of rows) {
  console.log(`  ${name.padEnd(width)}  ${action}`)
}

const count = Object.keys(fromSource).length
if (!write) {
  console.log(
    `\nDry run — ${dest} untouched. ${count} secret(s) would be written` +
      ` from Source ${env}.` +
      ` Re-run with --write to apply.\n`,
  )
  process.exit(0)
}

writeFileSync(
  dest,
  formatEnvFile(next, [
    `Written by pnpm run secrets:pull from Source \`${env}\`.`,
    'Local-only keys that Source does not define are kept.',
  ]),
  { encoding: 'utf8' },
)
chmodSync(dest, 0o600)
console.log(`\nWrote ${Object.keys(next).length} key(s) to ${dest}.\n`)
