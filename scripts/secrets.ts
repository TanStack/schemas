/**
 * Read a TanStack Source CI environment.
 *
 * `src api` answers `{ secrets, variables }`. A name that is both is the
 * secret, which is the same rule as `src env pull`. Empty values are
 * dropped. Stdout is captured here; callers must not print the record.
 */
import { spawnSync } from 'node:child_process'

export function parseEnvFlag(argv: Array<string>, fallback: string): string {
  const index = argv.indexOf('--env')
  if (index === -1) return fallback
  return argv[index + 1] ?? fallback
}

/** Variables first, so a secret of the same name wins. Empty values drop. */
export function envRecord(
  secrets: ReadonlyArray<{ name: string; value: string }>,
  variables: ReadonlyArray<{ name: string; value: string }>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const row of variables) {
    if (row.value !== '') out[row.name] = row.value
  }
  for (const row of secrets) {
    if (row.value !== '') out[row.name] = row.value
  }
  return out
}

/** Every secret and variable in the environment. Held in memory. */
export function sourceEnv(env: string): Record<string, string> {
  const raw = run('src', [
    'api',
    `repos/${sourceRepo()}/ci/environments/${env}/values`,
  ])
  const parsed = parseJson(raw, `Source ${env}`)
  return envRecord(
    namedValues(parsed, 'secrets', env),
    namedValues(parsed, 'variables', env),
  )
}

/**
 * The environment variable wins. Otherwise `src secret get` from Source
 * `development`. The value is returned to the caller and never printed.
 */
export function sourceSecret(name: string, env = 'development'): string {
  const fromEnv = process.env[name]?.trim()
  if (fromEnv) return fromEnv
  // A failed `src` call throws. Only an empty value means the secret is missing.
  const value = run('src', [
    'secret',
    'get',
    name,
    '--env',
    env,
    '-R',
    sourceRepo(),
  ]).trim()
  if (value === '') {
    throw new Error(
      `${name} is missing from the environment and from Source ${env}.`,
    )
  }
  return value
}

let repoName: string | undefined

function sourceRepo(): string {
  if (repoName) return repoName
  const parsed = parseJson(
    run('src', ['repo', 'view', '--json', 'nameWithOwner']),
    'src repo view',
  )
  if (typeof parsed.nameWithOwner !== 'string' || parsed.nameWithOwner === '') {
    throw new Error('src repo view returned no nameWithOwner')
  }
  repoName = parsed.nameWithOwner
  return repoName
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function namedValues(
  parsed: Record<string, unknown>,
  key: 'secrets' | 'variables',
  env: string,
): Array<{ name: string; value: string }> {
  const rows = parsed[key]
  if (!Array.isArray(rows)) {
    throw new Error(`Source ${env} response has no ${key} array`)
  }
  const out: Array<{ name: string; value: string }> = []
  for (const row of rows) {
    if (!isRecord(row)) {
      throw new Error(`Source ${env} ${key} row is malformed`)
    }
    const name = row.name
    const value = row.value
    if (typeof name !== 'string' || typeof value !== 'string') {
      throw new Error(`Source ${env} ${key} row is malformed`)
    }
    out.push({ name, value })
  }
  return out
}

function parseJson(text: string, label: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`${label} returned a response that was not JSON`)
  }
  if (!isRecord(parsed)) {
    throw new Error(`${label} returned a response that was not an object`)
  }
  return parsed
}

function run(command: string, commandArgs: Array<string>): string {
  const result = spawnSync(command, commandArgs, {
    encoding: 'utf8',
    // Capture both streams. Stdout may be a secret, so only stderr goes
    // into the error. Callers see a timeout as a timeout.
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  if (result.error || result.status !== 0) {
    const detail = result.stderr.trim() || result.error?.message || ''
    const failed = `${command} ${commandArgs[0] ?? ''} failed`
    throw new Error(detail === '' ? failed : `${failed}: ${detail}`)
  }
  return result.stdout
}

export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq)
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue
    out[key] = decodeEnvValue(line.slice(eq + 1))
  }
  return out
}

export function formatEnvFile(
  secrets: Record<string, string>,
  header: Array<string>,
): string {
  const lines = header.map((line) => `# ${line}`)
  if (lines.length > 0) lines.push('')
  for (const name of Object.keys(secrets).sort()) {
    const value = secrets[name]
    if (value === undefined) continue
    lines.push(`${name}=${encodeEnvValue(value)}`)
  }
  return lines.join('\n') + '\n'
}

function encodeEnvValue(value: string): string {
  if (/^[A-Za-z0-9_./:@%+=-]*$/.test(value)) return value
  if (!value.includes("'")) return `'${value}'`
  return `"${value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\$/g, '\\$')}"`
}

function decodeEnvValue(raw: string): string {
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1)
  }
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw
      .slice(1, -1)
      .replace(/\\n/g, '\n')
      .replace(/\\\$/g, '$')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\')
  }
  return raw
}
