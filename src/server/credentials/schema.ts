/**
 * How an agent obtains a provider API key (#837). The zod schemas are the
 * served shapes: openapi.ts writes each `.meta` id into components.schemas.
 * A file under records/ holds the input (no `stale`, no links). The Worker
 * never mints a key and never accepts one.
 */
import { z } from 'zod'

/** Cheapest and least fragile first. A later method must not outrank an earlier one. */
export const credentialMethodKinds = ['api', 'cli', 'oauth', 'browser'] as const

export const credentialGateKinds = [
  'card',
  'phone',
  'kyc',
  'waitlist',
  'region',
  'captcha',
  'email',
  'terms',
] as const

export const credentialLoginMethods = [
  'email',
  'google',
  'github',
  'apple',
  'microsoft',
  'phone',
  'sso',
] as const

export const credentialObtains = ['key', 'none', 'delegated'] as const

/** `docs`: read from the provider's documentation. `performed`: an agent ran the flow. */
export const credentialDerivations = ['docs', 'performed'] as const

export const CREDENTIAL_HANDOFF =
  'A gate, a CAPTCHA, or any step the provider reserves for a person is handed back to that person. Nothing in this record describes a way around it. modelschemas never receives or stores the key.'

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .meta({
    description:
      'YYYY-MM-DD. For derivation docs, the day the source was read. For derivation performed, the day an agent ran the flow. A date older than 90 days is still served and counted on GET /v1/status staleCredentials.',
  })

const methodFields = {
  kind: z.enum(credentialMethodKinds).meta({
    description:
      'api, then cli, then oauth, then browser. The methods array is already in that order. The same kind may repeat.',
  }),
  summary: z.string().meta({
    description: 'One line on what this method mints.',
  }),
  runbook: z.string().meta({
    description:
      'A few sentences of markdown. Starts from an account that exists, with the person signed in (signup says how it is created). No click-path. A human-only step is named so the agent stops and hands it back.',
  }),
  loginMethods: z.array(z.enum(credentialLoginMethods)).nullable().meta({
    description:
      'How the source says a person signs in. null when the source does not say. An empty array is not used.',
  }),
  gates: z
    .array(
      z.object({
        kind: z.enum(credentialGateKinds).meta({
          description:
            'A human-only step the source states. The agent stops and hands it back. email is a verification message sent to the person. terms is an agreement the person accepts.',
        }),
        detail: z.string().meta({
          description:
            'What the source says about this gate, including the handoff.',
        }),
      }),
    )
    .meta({
      description:
        'Gates the source states for this method or signup. Empty means the source names none. It does not mean the console cannot ask.',
    }),
  scopes: z.array(z.string()).nullable().meta({
    description:
      'The least scope or preset the source names for the catalogued generation endpoints. null when the source names none, or when one value would not cover every catalogued route.',
  }),
  sourceUrl: z.string().meta({
    description: 'The provider page this method was read from.',
  }),
  derivation: z.enum(credentialDerivations).meta({
    description:
      'docs: read from the provider documentation on verifiedAt. performed: an agent ran this method on verifiedAt. A docs record is not a performed one.',
  }),
  verifiedAt: day,
}

/** What a records/*.ts file exports. Served fields are added on read. */
export const credentialMethodInputSchema = z.object(methodFields)

export const credentialMethodSchema = credentialMethodInputSchema
  .extend({
    stale: z.boolean().meta({
      description:
        'True when verifiedAt is more than 90 days before the response. The method is still served.',
    }),
  })
  .meta({ id: 'CredentialMethod' })

const staleField = z.boolean().meta({
  description:
    'True when verifiedAt is more than 90 days before the response. Still served.',
})

const {
  kind: _kind,
  summary: _summary,
  scopes: _scopes,
  ...sharedFields
} = methodFields

/** What a records/*.ts file gives as `signup`. */
export const credentialSignupInputSchema = z.object({
  url: z.string().meta({
    description: 'Where an account is created.',
  }),
  ...sharedFields,
  runbook: z.string().meta({
    description:
      "A few sentences of markdown on how an agent creates the account for its person, with that person's details and consent. No click-path. Each gate is a step where the agent stops and hands back to the person.",
  }),
})

export const credentialSignupSchema = credentialSignupInputSchema
  .extend({ stale: staleField })
  .meta({
    id: 'CredentialSignup',
    description:
      'How an account is created at this provider. The methods start from this account.',
  })

const signupDescription =
  'How an account is created. null when the source says nothing about creating one.'

const recordFields = {
  provider: z
    .string()
    .meta({ description: 'Provider id. See GET /v1/providers.' }),
  obtains: z.enum(credentialObtains).meta({
    description:
      'key: the caller sets envVar. none: the provider needs no caller key. delegated: the key belongs to another provider account, named by delegatedTo.',
  }),
  delegatedTo: z.string().nullable().meta({
    description:
      'Provider id whose account holds the key, when obtains is delegated. Otherwise null.',
  }),
  envVar: z.string().nullable().meta({
    description:
      'Environment variable the caller sets to the minted key. null when obtains is none, or when the source names no variable. Matches providers.auth_env_var when that column is set.',
  }),
  keyFormat: z.string().nullable().meta({
    description:
      'The shape of the secret the source publishes, such as a prefix. null when the source does not publish one. Never a real key.',
  }),
  consoleUrl: z.string().nullable().meta({
    description:
      'Page where a signed-in person mints or views a key. null when the source names none.',
  }),
  freeCredit: z.string().nullable().meta({
    description:
      'What the source says about free credit or a free tier, including that it states no amount. null when the source says nothing about credit.',
  }),
  handoff: z.literal(CREDENTIAL_HANDOFF).meta({
    description: 'Shown on every record. Human-only steps are not bypassed.',
  }),
}

export const credentialInputSchema = z.object({
  ...recordFields,
  handoff: z.undefined().optional(),
  signup: credentialSignupInputSchema
    .nullable()
    .meta({ description: signupDescription }),
  methods: z.array(credentialMethodInputSchema),
})

const linkSchema = z
  .object({
    href: z.string().meta({ description: 'Path of this read.' }),
    method: z.literal('GET').meta({ description: 'HTTP method.' }),
    contentType: z.string().meta({ description: 'Response content type.' }),
    example: z.string().optional().meta({
      description: 'A concrete URL when href is a template.',
    }),
  })
  .meta({ description: 'HAL link.' })

const linksSchema = z
  .object({
    self: linkSchema,
    provider: linkSchema,
  })
  .meta({ description: 'Links for this credential read.' })

export const credentialRecordSchema = z
  .object({
    ...recordFields,
    recorded: z.literal(true).meta({
      description: 'This provider has a credential record.',
    }),
    signup: credentialSignupSchema
      .nullable()
      .meta({ description: signupDescription }),
    methods: z.array(credentialMethodSchema).meta({
      description:
        'Ordered cheapest and least fragile first: api, cli, oauth, browser.',
    }),
    stale: z.boolean().meta({
      description:
        'True when the signup or any method is stale. Stale entries are still served.',
    }),
    _links: linksSchema,
  })
  .meta({
    id: 'CredentialRecord',
    description:
      "How an agent obtains this provider's API key. The agent does the obtaining. modelschemas only records the method.",
  })

export const credentialUnrecordedSchema = z
  .object({
    provider: z.string().meta({ description: 'Provider id.' }),
    recorded: z.literal(false).meta({
      description:
        'This provider has no credential record. The body is this object, not an empty method list.',
    }),
    handoff: z.literal(CREDENTIAL_HANDOFF).meta({
      description:
        'Shown on every response. Human-only steps are not bypassed.',
    }),
    _links: linksSchema,
  })
  .meta({ id: 'CredentialUnrecorded' })

export type CredentialInput = z.infer<typeof credentialInputSchema>
export type CredentialRecord = z.infer<typeof credentialRecordSchema>
export type CredentialUnrecorded = z.infer<typeof credentialUnrecordedSchema>
export type CredentialGuide = CredentialRecord | CredentialUnrecorded
