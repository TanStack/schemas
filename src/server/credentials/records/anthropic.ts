import type { CredentialInput } from '#/server/credentials/schema.ts'

const verifiedAt = '2026-12-08'

/**
 * The Admin API lists and archives keys. The admin cookbook says it cannot
 * create them, so the only recorded method is the console.
 */
export const record: CredentialInput = {
  provider: 'anthropic',
  obtains: 'key',
  delegatedTo: null,
  envVar: 'ANTHROPIC_API_KEY',
  keyFormat:
    'A developer key starts with sk-ant-api. An admin key starts with sk-ant-admin and calls the Admin API, not the model APIs.',
  consoleUrl: 'https://platform.claude.com/keys/api-keys',
  signup: {
    url: 'https://platform.claude.com/',
    runbook:
      'The person creates this account themselves. Anthropic\'s Usage Policy lists "Utilize automation in account creation" among the things not to do, so an agent does not fill in or submit this signup. Tell the person to open https://platform.claude.com/ and continue with Google or with email; the sign-up page at https://platform.claude.com/ names those two. SSO is also available. Email sign-in has no password: Anthropic mails a link that produces a verification code. Continuing agrees to the Commercial Terms and the Usage Policy. They then give details of their organisation and use case, and buy credits: the minimum is $5, the API has no free tier, and a new account has no free credit. Access is supported only from the listed countries. When they are signed in, use the browser method.',
    loginMethods: ['email', 'google', 'sso'],
    gates: [
      {
        kind: 'terms',
        detail:
          "The Usage Policy prohibits automation in account creation, and continuing agrees to the Commercial Terms and Usage Policy. The whole signup is the person's. https://www.anthropic.com/legal/aup",
      },
      {
        kind: 'email',
        detail:
          'Email sign-in sends a link that generates a verification code. The person opens their own inbox.',
      },
      {
        kind: 'card',
        detail:
          'The API needs prepaid credits, minimum $5, with no free tier or free credit for a new account. The person pays. https://platform.claude.com/docs/en/about-claude/pricing',
      },
      {
        kind: 'region',
        detail:
          'Anthropic supports access only from its listed countries and regions. The person confirms where they are. https://platform.claude.com/docs/en/api/supported-regions',
      },
    ],
    sourceUrl: 'https://platform.claude.com/',
    derivation: 'docs',
    verifiedAt: '2026-12-13',
  },
  freeCredit:
    'The pricing page says the API has no free tier and new accounts get no free credits. Max, Ultra, and Team subscribers can claim monthly API credits: https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers',
  methods: [
    {
      kind: 'browser',
      summary: 'Create a developer API key in Claude Console.',
      runbook:
        'The person is signed in to Claude Console as someone who can create keys. Open https://platform.claude.com/keys/api-keys and create a developer API key. Copy it when it is shown and set ANTHROPIC_API_KEY. Do not use an admin key (sk-ant-admin) for model calls. The Admin API can list and archive keys; the admin cookbook says it cannot create them. This page does not state a card, phone, KYC, waitlist, or CAPTCHA gate. If the console asks for one, hand it back to the person.',
      loginMethods: null,
      gates: [],
      scopes: null,
      sourceUrl: 'https://platform.claude.com/docs/en/manage-claude/admin-api',
      derivation: 'docs',
      verifiedAt,
    },
  ],
}
