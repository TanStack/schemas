// Read-only local dry run of the live probes. Spends a key and calls the
// provider; writes nothing (no file, no D1). Never prints the key.
//
//   pnpm run probe -- <provider> <rawId> [rawId...]   chat probe (#717)
//
// Prints what each check would observe, decided or not. The Worker's probe
// cron is what records observations (probe_observations); nothing here can.
import { sourceSecret } from './secrets.ts'
import {
  azureDeploymentMap,
  azureDeploymentsUrl,
  azureKeyAttempt,
  readAzureDeployments,
} from '../src/server/providers/probes/azure.ts'
import {
  chatProbeUrl,
  classifyProbeResponse,
  errorMessage,
  probeBody,
  probeChecks,
  probeGet,
  redactKey,
  sendProbe,
} from '../src/server/providers/probes/chat-completions.ts'
import type {
  ChatCompletionsProbe,
  ProbeCheck,
} from '../src/server/providers/probes/chat-completions.ts'
import {
  chatProbeFor,
  chatProbes,
} from '../src/server/providers/probes/index.ts'

/** Tried only while a provider's `checks` are still empty (#877). */
const DISCOVERY_CHECKS: Array<ProbeCheck> = ['limits', 'replay', 'off']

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
  // An empty list is the capture pass: try the three checks, print the
  // bodies, and leave the cron sending nothing until the list is narrowed.
  const checks = probe.checks.length > 0 ? probeChecks(probe) : DISCOVERY_CHECKS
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
  const secrets: Record<string, string> = {}
  if (probe.endpointEnv) secrets[probe.endpointEnv] = readKey(probe.endpointEnv)
  const key = readKey(probe.keyEnv)
  secrets[probe.keyEnv] = key
  if (probe.deploymentsEnv) {
    const stated = readOptional(probe.deploymentsEnv)
    if (stated) secrets[probe.deploymentsEnv] = stated
  }
  const located = chatProbeUrl(probe, secrets)
  if ('skip' in located) {
    console.error(located.skip)
    process.exit(1)
  }
  let wire = new Map<string, string>()
  let header = probe.keyHeader
  if (probe.deploymentList || probe.deploymentsEnv) {
    const origin = new URL(located.url).origin
    const mapped = await azureDeploymentMap(
      origin,
      key,
      header,
      secrets,
      probe.deploymentsEnv,
      fetch,
    )
    if ('skip' in mapped) {
      console.error(mapped.skip)
      process.exit(1)
    }
    if ('failed' in mapped) {
      console.error(redactKey(mapped.failed.message, key))
      process.exit(1)
    }
    wire = mapped.deployments
    header = mapped.keyHeader ?? header
    console.log(
      `mapping: ${mapped.source} (${String(wire.size)} rawIds)${header ? `, auth ${header}` : ''}`,
    )
    for (const [rawId, deployment] of wire) {
      console.log(`  ${deployment}=${rawId}`)
    }
    if (mapped.source === 'list') {
      const models = await probeGet(
        `${origin}/openai/v1/models`,
        key,
        header ?? 'bearer',
      )
      const read = readAzureDeployments(models.text)
      console.log(
        `v1 models: ${models.status} stated=${String(read?.deployments.size ?? 'not-a-list')} unstated=${String(read?.unstated ?? '')}`,
      )
    } else {
      console.log(
        `deployments list not called; url would be ${azureDeploymentsUrl(origin)}`,
      )
    }
  }
  for (const model of ids) {
    const deployment = wire.size > 0 ? wire.get(model) : model
    if (!deployment) {
      console.error(
        `${model} is not in the deployment map. Set ${probe.deploymentsEnv ?? 'the map'} or deploy it.`,
      )
      process.exit(1)
    }
    for (const check of checks) {
      const body = probeBody(check, deployment, probe.tokensParam)
      // Same fallback as the cron: only an unpinned Azure v1 route retries.
      const attempt = probe.endpointEnv
        ? await azureKeyAttempt(header, (next) =>
            sendProbe(located.url, body, key, fetch, next),
          )
        : {
            result: await sendProbe(located.url, body, key, fetch, header),
            keyHeader: header ?? ('bearer' as const),
            retried: false,
          }
      if (attempt.retried && attempt.keyHeader !== header) {
        header = attempt.keyHeader
        console.log(`auth ${header}`)
      }
      const { status, text } = attempt.result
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
      console.log(
        `${model} ${check} deployment=${deployment}: HTTP ${status} ${redactKey(said, key)}`,
      )
      const detail = errorMessage(text)
      if (detail) console.log(`  ${redactKey(detail, key)}`)
    }
  }
  console.log('dry run: nothing written')
}

function readOptional(keyEnv: string): string {
  try {
    return sourceSecret(keyEnv)
  } catch {
    return ''
  }
}

function readKey(keyEnv: string): string {
  try {
    return sourceSecret(keyEnv)
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : `${keyEnv} is missing from the environment and from Source development.`,
    )
    process.exit(1)
  }
}
