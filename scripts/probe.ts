// Read-only local dry run of the live probes. Spends a key and calls the
// provider; writes nothing (no file, no D1). Never prints the key.
//
//   pnpm run probe -- <provider> <rawId> [rawId...]   chat probe (#717)
//
// Prints what each check would observe, decided or not. The Worker's probe
// cron is what records observations (probe_observations); nothing here can.
import { spawnSync } from 'node:child_process'

import {
  classifyProbeResponse,
  probeBody,
  probeChecks,
  redactKey,
  sendProbe,
} from '../src/server/providers/probes/chat-completions.ts'
import type { ChatCompletionsProbe } from '../src/server/providers/probes/chat-completions.ts'
import {
  chatProbeFor,
  chatProbes,
} from '../src/server/providers/probes/index.ts'

/** Local cap: a dry run never sends more than this many requests. */
const MAX_DRY_RUN_REQUESTS = 12

// pnpm 11 passes the `--` through.
const args = process.argv.slice(2).filter((arg) => arg !== '--')
const [providerId, ...modelIds] = args
const chat = providerId ? chatProbeFor(providerId) : null
const known = chatProbes
  .filter((probe) => !probe.gateway)
  .map((p) => p.provider)
if (!chat || chat.gateway) {
  console.error(
    `usage: pnpm run probe -- <provider> [rawId...]\nproviders: ${known.join(', ')}`,
  )
  process.exit(1)
}

await dryRunChat(chat, modelIds)

async function dryRunChat(
  probe: ChatCompletionsProbe,
  ids: Array<string>,
): Promise<void> {
  const checks = probeChecks(probe)
  if (ids.length === 0) {
    console.error('name at least one raw model id to probe')
    process.exit(1)
  }
  if (ids.length * checks.length > MAX_DRY_RUN_REQUESTS) {
    console.error(
      `would send ${ids.length * checks.length} requests, over the cap of ${MAX_DRY_RUN_REQUESTS}`,
    )
    process.exit(1)
  }
  const key = readKey(probe.keyEnv)
  for (const model of ids) {
    for (const check of checks) {
      const { status, text } = await sendProbe(
        probe.url,
        probeBody(check, model, probe.tokensParam),
        key,
      )
      const outcome = classifyProbeResponse(
        check,
        status,
        text,
        probe.mandatoryRule,
      )
      const said =
        'undecided' in outcome
          ? `undecided (${outcome.undecided})`
          : `${outcome.facts.map(({ fact, value }) => `${fact} = ${JSON.stringify(value)}`).join(', ')} (${outcome.message})`
      console.log(`${model} ${check}: ${redactKey(said, key)}`)
    }
  }
  console.log('dry run: nothing written')
}

function readKey(keyEnv: string): string {
  const fromEnv = process.env[keyEnv]?.trim()
  if (fromEnv) return fromEnv
  const result = spawnSync(
    'doppler',
    [
      'secrets',
      'get',
      keyEnv,
      '--project',
      'modelschemas',
      '--config',
      'dev',
      '--plain',
    ],
    { encoding: 'utf8' },
  )
  const value = result.error ? '' : result.stdout.trim()
  if (result.status !== 0 || value.length === 0) {
    console.error(
      `${keyEnv} is missing from the environment and from Doppler dev.`,
    )
    process.exit(1)
  }
  return value
}
