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
      "Open https://platform.claude.com/ and create a Claude Console account for the person. The page offers Continue with Google and Continue with email. The person supplies the Google account or the email. Continuing agrees to Anthropic's Commercial Terms and Usage Policy, and that acceptance is the person's. The page does not state a card, phone, KYC, or CAPTCHA. If it asks for one, hand it back to the person.",
    loginMethods: ['google', 'email'],
    gates: [
      {
        kind: 'terms',
        detail:
          "The sign-up page says that by continuing, the person agrees to Anthropic's Commercial Terms and Usage Policy. That acceptance is theirs.",
      },
    ],
    sourceUrl: 'https://platform.claude.com/',
    derivation: 'docs',
    verifiedAt: '2026-12-13',
  },
  freeCredit: null,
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
