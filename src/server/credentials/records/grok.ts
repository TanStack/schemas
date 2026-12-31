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
  signup: {
    url: 'https://console.x.ai/',
    runbook:
      "The quickstart says to sign up at console.x.ai and then load the account with credits. The accounts FAQ names sign-up with an X account, which links that X account, and says accounts made with different sign-in methods on one email are separate accounts. The FAQ at https://docs.x.ai/developers/faq/accounts does not name the other sign-in methods, and content and subscriptions are not merged across those accounts. API requests are rejected once prepaid credits run out and invoiced billing is off by default, so the first credit purchase comes before any call, and it is the person's. The docs state no email, phone, KYC, waitlist, region or CAPTCHA step for signup. This record did not read the sign-up page or the terms at https://x.ai/legal, so hand back anything the page asks beyond the form, and the terms, to the person.",
    loginMethods: ['x'],
    gates: [
      {
        kind: 'card',
        detail:
          'The account must be loaded with prepaid credits before the API works. The person buys them. https://docs.grok.com/developers/quickstart',
      },
    ],
    sourceUrl: 'https://docs.x.ai/developers/faq/accounts',
    derivation: 'docs',
    verifiedAt: '2026-12-13',
  },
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
