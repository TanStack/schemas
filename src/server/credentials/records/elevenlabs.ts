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
      "Open https://elevenlabs.io/app/sign-up. The signup page offers Google, SSO, or an email and password. The account documentation also names Apple and says GitHub and Facebook are no longer sign-in options. Use the person's own email and accurate details, with their consent: the Terms of Service require accurate information, and someone registering for another person must be authorised by them. With email, ElevenLabs sends a verification link that must be clicked before the service can be used. The account documentation says Google and Apple sign-ups are verified automatically. Signing up agrees to the Terms of Service, which require age 18 or the age of majority. The Free plan is $0 and no page states a card for it. The CLI method can also create the account in the browser. The agreement and the verification link are the person's.",
    loginMethods: ['email', 'google', 'apple', 'sso'],
    gates: [
      {
        kind: 'terms',
        detail:
          'Signing up agrees to the Terms of Service and acknowledges the Privacy Policy. The person must be 18 or the age of majority, and accepts them.',
      },
      {
        kind: 'email',
        detail:
          'An email sign-up gets a verification link from ElevenLabs. The person clicks it from their own inbox.',
      },
    ],
    sourceUrl: 'https://elevenlabs.io/docs/overview/administration/account',
    derivation: 'docs',
    verifiedAt: '2026-12-13',
  },
  freeCredit:
    'The Free plan is $0 with 10k credits a month. ElevenLabs pages disagree on API use: a help page says free plans do not include API key usage, and the developer API page says they do.',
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
