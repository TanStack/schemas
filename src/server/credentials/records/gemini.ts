import type { CredentialInput } from '#/server/credentials/schema.ts'

const verifiedAt = '2026-12-08'

/** Google AI Studio key page. Vertex and gcloud are a different account. */
export const record: CredentialInput = {
  provider: 'gemini',
  obtains: 'key',
  delegatedTo: null,
  envVar: 'GEMINI_API_KEY',
  keyFormat: null,
  consoleUrl: 'https://aistudio.google.com/apikey',
  signupUrl: 'https://aistudio.google.com/',
  freeCredit:
    'The key page says a new user who accepts the Terms of Service gets a default project and a key, and mentions a free tier. It states no credit amount. Imported projects may need project verification before that tier.',
  methods: [
    {
      kind: 'browser',
      summary: 'Create a key in Google AI Studio.',
      runbook:
        'The person is signed in with a Google account. Open https://aistudio.google.com/apikey and create a key. A new user who accepts the Terms of Service gets a default Cloud project and a key. Since 28 May 2026, new keys created in AI Studio are authorization keys, bound to a service account and restricted to the Gemini API. Set GEMINI_API_KEY. Client libraries prefer GOOGLE_API_KEY when both are set; the gemini-api CLI reads GEMINI_API_KEY only. If Create API key is unavailable, the page says the Cloud project is missing IAM permissions, including apikeys.keys.create. That grant belongs to the person or their Google Cloud admin. The page does not state a card, phone, KYC, waitlist, or CAPTCHA gate for the default new-user path.',
      loginMethods: ['google'],
      gates: [],
      scopes: null,
      sourceUrl: 'https://ai.google.dev/gemini-api/docs/api-key',
      derivation: 'docs',
      verifiedAt,
    },
  ],
}
