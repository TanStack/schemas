import type { CredentialInput } from '#/server/credentials/schema.ts'

const verifiedAt = '2026-12-08'

export const record: CredentialInput = {
  provider: 'elevenlabs',
  obtains: 'key',
  delegatedTo: null,
  envVar: 'ELEVENLABS_API_KEY',
  keyFormat:
    'The secret is shown once, as the response field xi-api-key on the service-account create call. The dashboard then shows the name and the last four characters.',
  consoleUrl: 'https://elevenlabs.io/app/api/api-keys',
  signup: {
    url: 'https://elevenlabs.io/app/sign-up',
    runbook:
      "Open https://elevenlabs.io/app/sign-up and create the person's account. The account page says email and password, Google, or Apple. The person supplies those details. Email sign-up asks the person to open a verification link before the account can be used. Google and Apple do not. The same page says GitHub and Facebook are no longer sign-in options. It does not state a card, phone, KYC, or CAPTCHA. If the page asks for one, hand it back to the person.",
    loginMethods: ['email', 'google', 'apple'],
    gates: [
      {
        kind: 'email',
        detail:
          'The account page says an email sign-up asks the person to open a verification link before they can use the service. Google and Apple sign-up do not. Opening the link is theirs.',
      },
    ],
    sourceUrl: 'https://elevenlabs.io/docs/overview/administration/account',
    derivation: 'docs',
    verifiedAt: '2026-12-13',
  },
  freeCredit: null,
  methods: [
    {
      kind: 'api',
      summary: 'Mint a key for an existing service account.',
      runbook:
        'Start from a service-account user id and an existing xi-api-key that is allowed to create keys for it. This call does not create that first key or the service account. POST https://api.elevenlabs.io/v1/service-accounts/{service_account_user_id}/api-keys with header xi-api-key. The body requires name and permissions, either the string all or a list. The docs example list is text_to_speech, which does not cover every catalogued route, so this record states no single least scope. The response field xi-api-key is the new secret, shown once. Set ELEVENLABS_API_KEY.',
      loginMethods: null,
      gates: [],
      scopes: null,
      sourceUrl:
        'https://elevenlabs.io/docs/api-reference/service-accounts/api-keys/create',
      derivation: 'docs',
      verifiedAt,
    },
    {
      kind: 'cli',
      summary: 'Let the ElevenLabs CLI open a browser and write the key.',
      runbook:
        'The person can use a browser on this machine. Run npx -y @elevenlabs/cli@latest onboard init. The CLI opens a browser so they can sign in or create an account and click Authorize. It writes the key to .env.local, or to .env in a Python project, and does not print it. The Authorize click is theirs. If the agent is on a machine whose browser they cannot reach, use the dashboard method and let them paste the key into the env file.',
      loginMethods: null,
      gates: [],
      scopes: null,
      sourceUrl: 'https://elevenlabs.io/docs/eleven-api/quickstart',
      derivation: 'docs',
      verifiedAt,
    },
    {
      kind: 'browser',
      summary: 'Create a key under Developers, API Keys.',
      runbook:
        'The person is signed in. Open https://elevenlabs.io/app/api/api-keys (the help page says Developers in the sidebar, then API Keys). Create a key, select the features the calls need, and copy it when it is shown. Set ELEVENLABS_API_KEY. The help page says a key is restricted by default. It does not state a card, phone, KYC, waitlist, or CAPTCHA gate. If the page asks for one, hand it back to the person.',
      loginMethods: null,
      gates: [],
      scopes: null,
      sourceUrl:
        'https://elevenlabs.io/docs/help-center/technical/how-do-i-authorize-myself-using-an-api-key',
      derivation: 'docs',
      verifiedAt,
    },
  ],
}
