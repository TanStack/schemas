import {
  credentialInputSchema,
  credentialMethodKinds,
} from '#/server/credentials/schema.ts'
import type { CredentialInput } from '#/server/credentials/schema.ts'

import { record as anthropic } from './anthropic.ts'
import { record as byteplus } from './byteplus.ts'
import { record as elevenlabs } from './elevenlabs.ts'
import { record as fal } from './fal.ts'
import { record as gemini } from './gemini.ts'
import { record as grok } from './grok.ts'
import { record as openai } from './openai.ts'
import { record as openrouter } from './openrouter.ts'

const rank = new Map<string, number>(
  credentialMethodKinds.map((kind, index) => [kind, index]),
)

/**
 * A record the files may not ship: methods out of the kind order, a key
 * record with no method, a delegated record that names nobody.
 */
export function assertCredentialInput(value: unknown): CredentialInput {
  const parsed = credentialInputSchema.parse(value)
  let previous = -1
  for (const method of parsed.methods) {
    const next = rank.get(method.kind) ?? -1
    if (next < previous) {
      throw new Error(
        `${parsed.provider}: method ${method.kind} is ahead of a less fragile method`,
      )
    }
    previous = next
    if (!method.sourceUrl.startsWith('https://')) {
      throw new Error(`${parsed.provider}: sourceUrl must be https`)
    }
  }
  if (parsed.signup) {
    if (
      !parsed.signup.url.startsWith('https://') ||
      !parsed.signup.sourceUrl.startsWith('https://')
    ) {
      throw new Error(`${parsed.provider}: signup URLs must be https`)
    }
  }
  if (parsed.obtains === 'key') {
    if (parsed.methods.length === 0) {
      throw new Error(`${parsed.provider}: a key record needs a method`)
    }
    if (parsed.delegatedTo !== null) {
      throw new Error(`${parsed.provider}: a key record has no delegatedTo`)
    }
  }
  if (parsed.obtains === 'none') {
    if (parsed.envVar !== null || parsed.delegatedTo !== null) {
      throw new Error(`${parsed.provider}: a keyless record has no env var`)
    }
  }
  if (parsed.obtains === 'delegated' && !parsed.delegatedTo) {
    throw new Error(`${parsed.provider}: delegatedTo is required`)
  }
  return parsed
}

const files = [
  openai,
  anthropic,
  gemini,
  grok,
  elevenlabs,
  openrouter,
  fal,
  byteplus,
]

export const credentialRecords: ReadonlyMap<string, CredentialInput> = new Map(
  files.map((file) => {
    const record = assertCredentialInput(file)
    return [record.provider, record]
  }),
)
