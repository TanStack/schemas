import { probeFailure, probeGet } from './chat-completions.ts'
import type { ProbeKeyHeader } from './chat-completions.ts'

/**
 * Azure OpenAI's v1 chat route (issue #877). The resource host is
 * per account, so the probe builds it from `AZURE_OPENAI_ENDPOINT`.
 * No `api-version`: the v1 route is implicitly versioned.
 */
export const AZURE_CHAT_PATH = '/openai/v1/chat/completions'

/**
 * Data-plane deployment list. `id` is the deployment name sent as
 * `model`; `model` is the catalog rawId. The management API is a
 * different host and a different credential, and is not called.
 */
export const AZURE_DEPLOYMENTS_API_VERSION = '2024-10-21'

export function azureDeploymentsUrl(origin: string): string {
  return `${origin}/openai/deployments?api-version=${AZURE_DEPLOYMENTS_API_VERSION}`
}

/** `https` origin of an endpoint env value, or why it cannot be used. */
export function azureOrigin(
  value: string,
): { origin: string } | { error: string } {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return { error: 'is not a URL' }
  }
  if (parsed.protocol !== 'https:') return { error: 'must be https' }
  return { origin: parsed.origin }
}

/**
 * Stated `deployment=rawId` pairs, comma-separated. A segment with no
 * `=` is an error: a bare deployment name is not a model id.
 * The first pair for a rawId wins.
 */
export function parseDeploymentMap(
  text: string,
): { deployments: Map<string, string> } | { error: string } {
  const deployments = new Map<string, string>()
  for (const part of text.split(',')) {
    const segment = part.trim()
    if (!segment) continue
    const eq = segment.indexOf('=')
    if (eq <= 0 || eq === segment.length - 1) {
      return {
        error: `a deployment pair must be deployment=rawId, not ${JSON.stringify(segment)}`,
      }
    }
    const deployment = segment.slice(0, eq).trim()
    const rawId = segment.slice(eq + 1).trim()
    if (!deployment || !rawId) {
      return { error: 'a deployment pair has an empty side' }
    }
    if (!deployments.has(rawId)) deployments.set(rawId, deployment)
  }
  if (deployments.size === 0)
    return { error: 'states no deployment=rawId pair' }
  return { deployments }
}

/**
 * Reads a deployments-list body. An item counts only when it states
 * both `id` and `model`. An `id` alone is `unstated` and is not mapped
 * onto a catalog row. Null when the body is not a list.
 */
export function readAzureDeployments(
  body: string,
): { deployments: Map<string, string>; unstated: number } | null {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    return null
  }
  if (!json || typeof json !== 'object') return null
  const data = (json as Record<string, unknown>).data
  if (!Array.isArray(data)) return null
  const deployments = new Map<string, string>()
  let unstated = 0
  for (const item of data) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const model = typeof record.model === 'string' ? record.model.trim() : ''
    if (!id) continue
    if (!model) {
      unstated++
      continue
    }
    if (!deployments.has(model)) deployments.set(model, id)
  }
  return { deployments, unstated }
}

export type AzureMapResult =
  | {
      deployments: Map<string, string>
      source: 'env' | 'list'
      /** Header the list accepted. Unset when the list was not called. */
      keyHeader?: ProbeKeyHeader
    }
  | { skip: string }
  | { failed: { status: number; message: string; url: string } }

/**
 * One request, then `api-key` if a bearer try is 401 and the probe did
 * not pin a header. A second 401 is the first result: the key is rejected
 * either way. `preferred` set means do not try the other header.
 */
export async function azureKeyAttempt<T extends { status: number }>(
  preferred: ProbeKeyHeader | undefined,
  send: (header: ProbeKeyHeader) => Promise<T>,
): Promise<{ result: T; keyHeader: ProbeKeyHeader; retried: boolean }> {
  const first = preferred ?? 'bearer'
  const result = await send(first)
  if (result.status !== 401 || preferred !== undefined || first !== 'bearer') {
    return { result, keyHeader: first, retried: false }
  }
  const retry = await send('api-key')
  if (retry.status === 401) return { result, keyHeader: first, retried: true }
  return { result: retry, keyHeader: 'api-key', retried: true }
}

function envText(secrets: object, name: string | undefined): string {
  if (!name) return ''
  const raw = (secrets as Record<string, unknown>)[name]
  return typeof raw === 'string' ? raw.trim() : ''
}

/**
 * The deployment → catalog rawId map for one run. A non-empty
 * `deploymentsEnv` wins: the operator stated it. Otherwise the
 * data-plane list, and only its `model` field. A list that is missing
 * or states no model does not fall back to deployment names.
 */
export async function azureDeploymentMap(
  origin: string,
  key: string,
  keyHeader: ProbeKeyHeader | undefined,
  secrets: object,
  deploymentsEnv: string | undefined,
  fetcher: typeof fetch,
): Promise<AzureMapResult> {
  const stated = envText(secrets, deploymentsEnv)
  if (stated) {
    const parsed = parseDeploymentMap(stated)
    if ('error' in parsed) {
      return { skip: `${deploymentsEnv ?? 'deployments'}: ${parsed.error}` }
    }
    return { deployments: parsed.deployments, source: 'env' }
  }
  const url = azureDeploymentsUrl(origin)
  const attempt = await azureKeyAttempt(keyHeader, (header) =>
    probeGet(url, key, header, fetcher),
  )
  const { status, text } = attempt.result
  if (status === 404) {
    return { skip: 'deployments list is not on the data plane' }
  }
  const failure = probeFailure(status)
  if (failure || status !== 200) {
    return {
      failed: {
        status,
        url,
        message:
          status === 0
            ? 'deployments list: no response'
            : `deployments list: ${status}`,
      },
    }
  }
  const listed = readAzureDeployments(text)
  if (!listed) return { skip: 'deployments list was not a list' }
  if (listed.deployments.size === 0) {
    return { skip: 'deployments list states no model id' }
  }
  return {
    deployments: listed.deployments,
    source: 'list',
    keyHeader: attempt.keyHeader,
  }
}
