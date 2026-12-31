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
      'There is no separate AI Studio account. The person signs in to https://aistudio.google.com/ with a Google Account that meets the 18+ age requirement; Google may ask them to verify their age. Creating a Google Account, if they have none, is at https://accounts.google.com/signup and is theirs to do. In AI Studio they accept the Google Terms of Service and the Gemini API Additional Terms of Service; for a new user AI Studio then creates a default Cloud project and an API key. A new account starts on the Free Tier and needs no payment. The Paid Tier needs a billing account and a $5 prepayment. Some free tier projects and accounts require mobile device verification: the person scans a QR code with a supported Android phone or iPhone, and desktops, emulators and virtual devices cannot complete it. The service may only be used in an available region. AI Studio is on by default for Google Workspace accounts, and an administrator can turn it off: https://aistudio.google.com/docs/workspace. If the account cannot create a project, the key page at https://ai.google.dev/gemini-api/docs/api-key says to ask the Google Workspace or Cloud admin.',
    loginMethods: ['google'],
    gates: [
      {
        kind: 'terms',
        detail:
          'The person accepts the Google Terms of Service and the Gemini API Additional Terms of Service, and must be 18 or older.',
      },
      {
        kind: 'phone',
        detail:
          'Some free tier projects and accounts require mobile device verification, a QR code scanned with a physical phone and checked with reCAPTCHA. No phone number is shared. Only the person can do it. https://aistudio.google.com/docs/verification',
      },
      {
        kind: 'region',
        detail:
          'The Gemini API and AI Studio may only be used in an available region. The person confirms where they are. https://aistudio.google.com/docs/available-regions',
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
