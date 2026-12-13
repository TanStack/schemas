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
  signup: {
    url: 'https://aistudio.google.com/',
    runbook:
      "Open https://aistudio.google.com/ with the person's Google account. A new user accepts the Terms of Service, and that acceptance is the person's. Google AI Studio then creates a default Cloud project. The key page does not say how to create the Google account, and it does not state a card, phone, KYC, or CAPTCHA for that acceptance. If the account cannot create a project, the page says to ask the person's Google Workspace or Cloud admin.",
    loginMethods: ['google'],
    gates: [
      {
        kind: 'terms',
        detail:
          "The key page says a new user accepts the Terms of Service before AI Studio creates a default project. That acceptance is the person's.",
      },
    ],
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/api-key',
    derivation: 'docs',
    verifiedAt: '2026-12-13',
  },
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
