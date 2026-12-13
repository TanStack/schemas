import type { CredentialInput } from '#/server/credentials/schema.ts'

const verifiedAt = '2026-12-08'

/** Read from OpenAI's API-key guide and admin API reference on verifiedAt. */
export const record: CredentialInput = {
  provider: 'openai',
  obtains: 'key',
  delegatedTo: null,
  envVar: 'OPENAI_API_KEY',
  keyFormat:
    'The admin examples show an sk- prefix. The full secret is returned only when the key is created.',
  consoleUrl: 'https://platform.openai.com/settings/organization/api-keys',
  signup: {
    url: 'https://platform.openai.com/signup',
    runbook:
      "Open https://platform.openai.com/signup and register the person's account. The help article says the sign-up methods are a username and password, Continue with Google, Continue with Microsoft, Continue with Apple, and Continue with phone. The person chooses one and supplies their own details. If the page sends a verification email, the person opens it. The article does not state a card, KYC, waitlist, or CAPTCHA on that page. If the page asks for one, hand it back to the person.",
    loginMethods: ['email', 'google', 'microsoft', 'apple', 'phone'],
    gates: [
      {
        kind: 'email',
        detail:
          'The help article says a sign-up can send a verification email, and that a missing one means the person restarts sign-up. Opening that email is theirs.',
      },
    ],
    sourceUrl:
      'https://help.openai.com/en/articles/6613629-troubleshooting-openai-api-platform-sign-in',
    derivation: 'docs',
    verifiedAt: '2026-12-13',
  },
  freeCredit: null,
  methods: [
    {
      kind: 'api',
      summary:
        'Mint a project service-account key with an organisation admin key.',
      runbook:
        "Start from an admin key a person already created in the console (Settings, Admin keys). This call does not create that admin key, and it does not create a user-owned key. POST https://api.openai.com/v1/organization/projects/{project_id}/service_accounts/{service_account_id}/api_keys with Authorization Bearer set to the admin key. The response field value is the new secret, shown only then. Optional scopes cannot grant more than the service account role. The docs example for a Responses workload sends api.responses.write, which does not cover every catalogued endpoint, so this record states no single least scope. A service account created without a role cannot make model requests. Creating the admin key is the person's step.",
      loginMethods: null,
      gates: [],
      scopes: null,
      sourceUrl: 'https://developers.openai.com/api/docs/guides/api-keys',
      derivation: 'docs',
      verifiedAt,
    },
    {
      kind: 'browser',
      summary: 'Create a user-owned project key in the dashboard.',
      runbook:
        "The person is signed in. Open https://platform.openai.com/settings/organization/api-keys and create a project API key for their own user. The docs say that key is for that person's development, and the admin endpoints do not create a user-owned key for someone else. Copy the secret when it is shown and set OPENAI_API_KEY. This page does not state a card, phone, KYC, waitlist, or CAPTCHA gate. If the console asks for one, hand it back to the person.",
      loginMethods: null,
      gates: [],
      scopes: null,
      sourceUrl: 'https://developers.openai.com/api/reference/overview',
      derivation: 'docs',
      verifiedAt,
    },
  ],
}
