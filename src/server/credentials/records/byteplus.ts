import type { CredentialInput } from '#/server/credentials/schema.ts'

const verifiedAt = '2026-12-08'

export const record: CredentialInput = {
  provider: 'byteplus',
  obtains: 'key',
  delegatedTo: null,
  envVar: 'ARK_API_KEY',
  keyFormat:
    'Keys created after 2026-09-17 12:00 UTC+8 use a new plaintext format. The obtain page does not print the pattern. Older keys stay valid.',
  consoleUrl: 'https://ai.byteplus.com/ark/region:ap-southeast-1/apikey',
  signup: {
    url: 'https://console.byteplus.com/auth/signup',
    runbook:
      "Open https://console.byteplus.com/auth/signup and create the person's BytePlus account. The sign-up guide asks for their email, a username of 5 to 20 characters starting with a letter, and a password. The person then completes the account profile: personal or business, organisation name, full name, country or region, address, postal code, and a phone number. The phone is checked with a one-time password, which the person receives. The guide then asks them to bind a credit card, a debit card, or PayPal. Those steps are theirs. The guide does not state a CAPTCHA or a KYC document on this page. If the page asks for one, hand it back to the person.",
    loginMethods: ['email'],
    gates: [
      {
        kind: 'phone',
        detail:
          'The sign-up guide says the phone number is verified by a one-time password. The person receives and enters that code.',
      },
      {
        kind: 'card',
        detail:
          'The sign-up guide says the person selects a payment method and binds a credit card, a debit card, or PayPal. That binding is theirs.',
      },
    ],
    sourceUrl:
      'https://docs.byteplus.com/en/docs/Account/sign-up-and-verify-byteplus-account',
    derivation: 'docs',
    verifiedAt: '2026-12-13',
  },
  freeCredit:
    'The quick start says the free tier needs no card. It states no credit amount.',
  methods: [
    {
      kind: 'browser',
      summary: 'Create a ModelArk API key in the console for one region.',
      runbook:
        "The person is signed in to the ModelArk console. Open the API key page for the region the calls will use. The overview links https://ai.byteplus.com/ark/region:ap-southeast-1/apikey for ap-southeast-1. Switch the project if the calls should bill there, create a key, and copy it. A key only authenticates resources in that project and region. Set ARK_API_KEY. The region choice is the person's. The quick start says the free tier needs no card.",
      loginMethods: null,
      gates: [
        {
          kind: 'region',
          detail:
            'The obtain page says an API key is isolated by region. The person selects the region before the key is created. Hand that choice back to them.',
        },
      ],
      scopes: null,
      sourceUrl: 'https://docs.byteplus.com/en/docs/modelark/api-key',
      derivation: 'docs',
      verifiedAt,
    },
  ],
}
