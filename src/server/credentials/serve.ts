/**
 * Serve a credential record. Files hold the input. `stale` and the links
 * are computed here. A known provider with no file is `recorded: false`.
 */
import { eq } from 'drizzle-orm'

import type { Db } from '#/db/index.ts'
import { providers } from '#/db/schema.ts'
import { halGet } from '#/server/hal.ts'
import { probeIsStale } from '#/server/providers/probes/types.ts'
import { providerRegistry } from '#/server/providers/index.ts'
import { CREDENTIAL_HANDOFF } from '#/server/credentials/schema.ts'
import type {
  CredentialGuide,
  CredentialInput,
  CredentialRecord,
  CredentialUnrecorded,
} from '#/server/credentials/schema.ts'

import { credentialRecords } from './records/index.ts'

function links(providerId: string): CredentialRecord['_links'] {
  const get = (href: string) => {
    const link = halGet(href)
    return {
      href: link.href,
      method: 'GET' as const,
      contentType: link.contentType,
    }
  }
  return {
    self: get(`/v1/providers/${providerId}/credentials`),
    provider: get(`/v1/providers/${providerId}`),
  }
}

export function serveCredentialRecord(
  input: CredentialInput,
  now = new Date(),
): CredentialRecord {
  const methods = input.methods.map((method) => ({
    ...method,
    stale: probeIsStale(method.verifiedAt, now),
  }))
  const signup = input.signup
    ? { ...input.signup, stale: probeIsStale(input.signup.verifiedAt, now) }
    : null
  return {
    provider: input.provider,
    recorded: true,
    obtains: input.obtains,
    delegatedTo: input.delegatedTo,
    envVar: input.envVar,
    keyFormat: input.keyFormat,
    consoleUrl: input.consoleUrl,
    signup,
    freeCredit: input.freeCredit,
    handoff: CREDENTIAL_HANDOFF,
    methods,
    stale: methods.some((method) => method.stale) || signup?.stale === true,
    _links: links(input.provider),
  }
}

export function unrecordedCredential(providerId: string): CredentialUnrecorded {
  return {
    provider: providerId,
    recorded: false,
    handoff: CREDENTIAL_HANDOFF,
    _links: links(providerId),
  }
}

/**
 * Methods, plus the signup, whose verifiedAt is more than 90 days old.
 * Zero when unrecorded. A null signup is not counted.
 */
export function staleCredentialCount(providerId: string, now: Date): number {
  const input = credentialRecords.get(providerId)
  if (!input) return 0
  const methods = input.methods.filter((method) =>
    probeIsStale(method.verifiedAt, now),
  ).length
  const signup =
    input.signup && probeIsStale(input.signup.verifiedAt, now) ? 1 : 0
  return methods + signup
}

export async function providerIsKnown(
  db: Db,
  providerId: string,
): Promise<boolean> {
  if (providerRegistry.some((provider) => provider.id === providerId)) {
    return true
  }
  const rows = await db
    .select({ id: providers.id })
    .from(providers)
    .where(eq(providers.id, providerId))
    .limit(1)
  return rows.length > 0
}

export async function knownProviderIdList(db: Db): Promise<Array<string>> {
  const rows = await db.select({ id: providers.id }).from(providers)
  const ids = new Set<string>([
    ...rows.map((row) => row.id),
    ...providerRegistry.map((provider) => provider.id),
  ])
  return [...ids].sort()
}

/**
 * The credential guide for one provider. Unknown providers are `ok: false`.
 * A known provider with no file is `recorded: false`.
 */
export async function getProviderCredentials(
  db: Db,
  providerId: string,
  now = new Date(),
): Promise<
  { ok: true; body: CredentialGuide } | { ok: false; ids: Array<string> }
> {
  if (!(await providerIsKnown(db, providerId))) {
    return { ok: false, ids: await knownProviderIdList(db) }
  }
  const input = credentialRecords.get(providerId)
  if (!input) return { ok: true, body: unrecordedCredential(providerId) }
  return { ok: true, body: serveCredentialRecord(input, now) }
}
