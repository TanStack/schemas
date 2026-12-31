import { describe, expect, it } from 'vitest'

import { providerSeeds } from '#/db/seed-providers.ts'
import { probeIsStale } from '#/server/providers/probes/types.ts'
import {
  CREDENTIAL_HANDOFF,
  credentialRecordSchema,
  credentialUnrecordedSchema,
} from '#/server/credentials/schema.ts'
import {
  assertCredentialInput,
  credentialRecords,
} from '#/server/credentials/records/index.ts'
import {
  serveCredentialRecord,
  staleCredentialCount,
  unrecordedCredential,
} from '#/server/credentials/serve.ts'

const bypass =
  /bypass|circumvent|skip (the )?(captcha|verification)|solve the captcha/i

describe('credential records', () => {
  it('covers the eight seeded providers and matches a set auth env var', () => {
    expect(providerSeeds.map((seed) => seed.id).sort()).toEqual(
      [...credentialRecords.keys()].sort(),
    )
    for (const seed of providerSeeds) {
      const record = credentialRecords.get(seed.id)
      expect(record, seed.id).toBeDefined()
      if (seed.authEnvVar) expect(record?.envVar).toBe(seed.authEnvVar)
      expect(record?.methods.length).toBeGreaterThan(0)
      expect(record?.signup?.derivation, seed.id).toBe('docs')
      expect(record?.signup?.url, seed.id).toMatch(/^https:\/\//)
      expect(record?.signup?.sourceUrl, seed.id).toMatch(/^https:\/\//)
    }
  })

  it('serves a record with the handoff, and an explicit miss for anyone else', () => {
    const openai = credentialRecords.get('openai')
    if (!openai) throw new Error('openai record missing')
    const served = serveCredentialRecord(
      openai,
      new Date('2026-12-08T00:00:00Z'),
    )
    expect(served.recorded).toBe(true)
    expect(served.handoff).toBe(CREDENTIAL_HANDOFF)
    expect(served.stale).toBe(false)
    expect(served.signup?.stale).toBe(false)
    expect(served.methods.every((method) => method.derivation === 'docs')).toBe(
      true,
    )
    expect(credentialRecordSchema.parse(served)).toEqual(served)
    const miss = unrecordedCredential('mistral')
    expect(miss).toEqual({
      provider: 'mistral',
      recorded: false,
      handoff: CREDENTIAL_HANDOFF,
      _links: {
        self: {
          href: '/v1/providers/mistral/credentials',
          method: 'GET',
          contentType: 'application/json',
        },
        provider: {
          href: '/v1/providers/mistral',
          method: 'GET',
          contentType: 'application/json',
        },
      },
    })
    expect(credentialUnrecordedSchema.parse(miss)).toEqual(miss)
  })

  it('flags a method once it is older than 90 days and still serves it', () => {
    const openai = credentialRecords.get('openai')
    if (!openai) throw new Error('openai record missing')
    const fresh = serveCredentialRecord(
      openai,
      new Date('2027-03-08T00:00:00Z'),
    )
    expect(fresh.stale).toBe(false)
    const stale = serveCredentialRecord(
      openai,
      new Date('2027-03-09T00:00:00Z'),
    )
    expect(stale.stale).toBe(true)
    expect(stale.signup?.stale).toBe(false)
    expect(stale.methods.length).toBe(openai.methods.length)
    expect(
      staleCredentialCount('openai', new Date('2027-03-09T00:00:00Z')),
    ).toBe(openai.methods.length)
    const signupStale = serveCredentialRecord(
      openai,
      new Date('2027-03-14T00:00:00Z'),
    )
    expect(signupStale.signup?.stale).toBe(true)
    expect(
      staleCredentialCount('openai', new Date('2027-03-14T00:00:00Z')),
    ).toBe(openai.methods.length + 1)
    const withoutSignup = serveCredentialRecord(
      { ...openai, signup: null },
      new Date('2027-03-14T00:00:00Z'),
    )
    expect(withoutSignup.signup).toBeNull()
    expect(withoutSignup.stale).toBe(true)
    expect(
      staleCredentialCount('mistral', new Date('2027-03-09T00:00:00Z')),
    ).toBe(0)
    expect(probeIsStale('2026-12-08', new Date('2027-03-08T00:00:00Z'))).toBe(
      false,
    )
  })

  it('refuses a method list that puts the browser ahead of an API', () => {
    const openai = credentialRecords.get('openai')
    if (!openai) throw new Error('openai record missing')
    const reversed = {
      ...openai,
      methods: [...openai.methods].reverse(),
    }
    expect(() => assertCredentialInput(reversed)).toThrow(/ahead of/)
  })

  it('does not describe a way around a human gate', () => {
    for (const record of credentialRecords.values()) {
      expect(record.freeCredit ?? '').not.toMatch(bypass)
      expect(record.signup?.runbook ?? '').not.toMatch(bypass)
      for (const gate of record.signup?.gates ?? []) {
        expect(gate.detail.toLowerCase()).toContain('person')
      }
      for (const method of record.methods) {
        expect(method.runbook).not.toMatch(bypass)
        expect(method.summary).not.toMatch(bypass)
        for (const gate of method.gates) {
          expect(gate.detail.toLowerCase()).toContain('person')
        }
      }
    }
  })
})
