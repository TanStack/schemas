import type { CredentialInput } from '#/server/credentials/schema.ts'

const verifiedAt = '2026-12-08'

/**
 * The platform create-key route returns 403 when the caller is an API key,
 * so it is not recorded as a working api method.
 */
export const record: CredentialInput = {
  provider: 'fal',
  obtains: 'key',
  delegatedTo: null,
  envVar: 'FAL_KEY',
  keyFormat: 'key_id:key_secret',
  consoleUrl: 'https://fal.ai/dashboard/keys',
  signup: {
    url: 'https://fal.ai/dashboard',
    runbook:
      'The person signs in with GitHub, Google, or company SSO. The accounts page says a personal account is created when they sign up, and that those methods are browser-based and land on https://fal.ai/dashboard. The person completes that sign-in. Google and GitHub with the same email merge into one account. SSO stays a separate account, so the person picks the method they will keep using. The page does not state a card, phone, KYC, or CAPTCHA. If the page asks for one, hand it back to the person.',
    loginMethods: ['github', 'google', 'sso'],
    gates: [],
    sourceUrl:
      'https://fal.ai/docs/documentation/setting-up/accounts-and-identity',
    derivation: 'docs',
    verifiedAt: '2026-12-13',
  },
  freeCredit: null,
  methods: [
    {
      kind: 'browser',
      summary: 'Create a key on the API preset in the dashboard.',
      runbook:
        'The person is signed in. The accounts page says GitHub, Google, and company SSO are separate accounts. Open https://fal.ai/dashboard/keys, create a key, and choose the API preset, which the docs say covers calls to any model. Copy it then. It is not shown again. Set FAL_KEY to the key_id:key_secret value and send Authorization: Key followed by that value. The platform create-key endpoint returns 403 when called with an API key, including a FULL preset key, so there is no api method. The key page does not state a card, phone, KYC, waitlist, or CAPTCHA gate. If the dashboard asks for billing, hand that back to the person.',
      loginMethods: ['github', 'google', 'sso'],
      gates: [],
      scopes: ['API'],
      sourceUrl: 'https://fal.ai/docs/documentation/setting-up/authentication',
      derivation: 'docs',
      verifiedAt,
    },
  ],
}
