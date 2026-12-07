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
  signupUrl: null,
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
