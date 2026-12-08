import type { CredentialInput } from '#/server/credentials/schema.ts'

const verifiedAt = '2026-12-08'

/** xAI management API, then the console. Provider id in this catalog is grok. */
export const record: CredentialInput = {
  provider: 'grok',
  obtains: 'key',
  delegatedTo: null,
  envVar: 'XAI_API_KEY',
  keyFormat: null,
  consoleUrl: 'https://console.x.ai/',
  signupUrl: null,
  freeCredit: null,
  methods: [
    {
      kind: 'api',
      summary: 'Mint a team API key with a management key.',
      runbook:
        "Start from a management key a person already created under xAI Console, Settings, Management Keys, and from the team id on the team settings page. This call does not create the management key. POST https://management-api.x.ai/auth/teams/{teamId}/api-keys with Authorization Bearer set to the management key and a JSON body that names the key. The response field apiKey is the secret, and only on create. Set XAI_API_KEY. The getting-started guide says the account must be loaded with credits before use. That payment is the person's. The docs example ACLs enable every model and endpoint, so this record states no least scope.",
      loginMethods: null,
      gates: [],
      scopes: null,
      sourceUrl: 'https://docs.x.ai/docs/key-information/using-management-api',
      derivation: 'docs',
      verifiedAt,
    },
    {
      kind: 'browser',
      summary: 'Create a key on the xAI Console API Keys page.',
      runbook:
        "The person is signed in to the xAI Console. Create a key from the API Keys page in the sidebar and set XAI_API_KEY. The getting-started guide says to load the account with credits before the first request. That payment is the person's. The guide does not state a phone, KYC, waitlist, or CAPTCHA gate.",
      loginMethods: null,
      gates: [],
      scopes: null,
      sourceUrl: 'https://docs.x.ai/docs/quickstart',
      derivation: 'docs',
      verifiedAt,
    },
  ],
}
