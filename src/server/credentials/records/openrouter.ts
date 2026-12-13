import type { CredentialInput } from '#/server/credentials/schema.ts'

const verifiedAt = '2026-12-08'

/**
 * The models list is public, which is why the poll stores no auth env var.
 * Inference uses a key. The official SDK reads OPENROUTER_API_KEY.
 */
export const record: CredentialInput = {
  provider: 'openrouter',
  obtains: 'key',
  delegatedTo: null,
  envVar: 'OPENROUTER_API_KEY',
  keyFormat:
    'sk-or-v1- followed by 64 lowercase hexadecimal characters (73 characters in total).',
  consoleUrl: 'https://openrouter.ai/keys',
  signup: {
    url: 'https://openrouter.ai',
    runbook:
      "Sign up at https://openrouter.ai. The install guide names that page. The terms say the person registers with an email address and a password they choose, and that they are at least 18. Those details and the agreement are theirs. Enterprise SSO is for members of an organisation that already exists, not this first account. Adding credits is a payment on the credits page and is the person's.",
    loginMethods: ['email'],
    gates: [
      {
        kind: 'terms',
        detail:
          'The terms say that by registering the person agrees to them, and that they are at least 18. That agreement is theirs.',
      },
    ],
    sourceUrl: 'https://openrouter.ai/terms',
    derivation: 'docs',
    verifiedAt: '2026-12-13',
  },
  freeCredit: null,
  methods: [
    {
      kind: 'api',
      summary: 'Mint an inference key with a provisioning key.',
      runbook:
        "Start from a provisioning key a person already created on the Provisioning API Keys page. That key cannot call completion endpoints, and this call does not create it. Create an inference key through the key-management API (the guide uses the SDK call apiKeys.create with the provisioning key). The plaintext key is returned only then. Set OPENROUTER_API_KEY. Creating the provisioning key is the person's step in the console.",
      loginMethods: null,
      gates: [],
      scopes: null,
      sourceUrl:
        'https://openrouter.ai/docs/guides/overview/auth/provisioning-api-keys',
      derivation: 'docs',
      verifiedAt,
    },
    {
      kind: 'oauth',
      summary: 'Mint a user-controlled key with OAuth PKCE.',
      runbook:
        'Send the person to https://openrouter.ai/auth with callback_url, a code_challenge that is the base64url SHA-256 of a code_verifier, and code_challenge_method=S256. After they sign in, OpenRouter redirects to the callback with a code. Exchange it at POST https://openrouter.ai/api/v1/auth/keys. The resulting key bills their credits. The sign-in is theirs. Set OPENROUTER_API_KEY to the key from that exchange.',
      loginMethods: null,
      gates: [],
      scopes: null,
      sourceUrl: 'https://openrouter.ai/docs/guides/overview/auth/oauth',
      derivation: 'docs',
      verifiedAt,
    },
    {
      kind: 'browser',
      summary: 'Create a key on the API keys page.',
      runbook:
        'The person is signed in. Open https://openrouter.ai/keys, create a key, and set a credit limit or no limit. Copy the sk-or-v1- secret and set OPENROUTER_API_KEY. The public models list needs no key. Inference does. This page does not state a card, phone, KYC, waitlist, or CAPTCHA gate. If the page asks for one, hand it back to the person.',
      loginMethods: null,
      gates: [],
      scopes: null,
      sourceUrl: 'https://openrouter.ai/docs/api-reference/authentication',
      derivation: 'docs',
      verifiedAt,
    },
  ],
}
