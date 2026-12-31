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
    url: 'https://fal.ai/login',
    runbook:
      'fal has one page for login and signup, https://fal.ai/login, with GitHub, Google, Microsoft, or SSO. There is no email and password option, so the person needs one of those accounts and completes that sign-in. The accounts documentation at https://fal.ai/docs/documentation/setting-up/accounts-and-identity says Google and GitHub sign-ins with the same email merge, but SSO stays separate. The person chooses the method they will keep using. Continuing agrees to the Terms of Service and Privacy Policy. The terms require age 18 or the age of majority, and say not to develop scripts or software that interact with the Services unless fal authorises it in writing, so the person clicks through this page themselves. The terms require credits bought in advance, by card or ACH. Free credits and coupons work only in Sandbox and the Playground, not through the API. Serverless deploys need access that fal approves; model APIs do not.',
    loginMethods: ['github', 'google', 'microsoft', 'sso'],
    gates: [
      {
        kind: 'terms',
        detail:
          'Continuing agrees to the Terms of Service and Privacy Policy, which restrict scripts that interact with the Services. The person signs in and accepts them. https://fal.ai/terms',
      },
      {
        kind: 'card',
        detail:
          'The terms require credits purchased in advance, and free credits cannot be used through the API. The person pays by card or ACH. https://fal.ai/terms',
      },
    ],
    sourceUrl: 'https://fal.ai/login',
    derivation: 'docs',
    verifiedAt: '2026-12-13',
  },
  freeCredit:
    'Free credits and coupons work only in Sandbox and the Playground, not through the API. No amount is recorded. https://fal.ai/docs/documentation/model-apis/sandbox',
  methods: [
    {
      kind: 'browser',
      summary: 'Create a key on the API preset in the dashboard.',
      runbook:
        'The person is signed in. The accounts page says Google and GitHub sign-ins with the same email merge, while company SSO stays separate. Open https://fal.ai/dashboard/keys, create a key, and choose the API preset, which the docs say covers calls to any model. Copy it then. It is not shown again. Set FAL_KEY to the key_id:key_secret value and send Authorization: Key followed by that value. The platform create-key endpoint returns 403 when called with an API key, including a FULL preset key, so there is no api method. The key page does not state a card, phone, KYC, waitlist, or CAPTCHA gate. If the dashboard asks for billing, hand that back to the person.',
      loginMethods: ['github', 'google', 'sso'],
      gates: [],
      scopes: ['API'],
      sourceUrl: 'https://fal.ai/docs/documentation/setting-up/authentication',
      derivation: 'docs',
      verifiedAt,
    },
  ],
}
