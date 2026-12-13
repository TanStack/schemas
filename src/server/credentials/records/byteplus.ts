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
      'The account is created at https://console.byteplus.com/auth/signup with an email, a user name of 5 to 20 characters that starts with a letter, and a password. The Acceptable Use Policy says not to use automated functionality to interact with the services unless BytePlus expressly permits it, and the terms allow one account per email address, so the person submits these forms. Next is the account profile, required before ordering and billing. The sign-up guide at https://docs.byteplus.com/en/docs/Account/sign-up-and-verify-byteplus-account lists personal or business, organisation name, full name, country or region, address, postal code, and phone number. The phone number is verified by a one-time password, and the account type and country cannot be changed after the profile is submitted. A personal account can use ModelArk. Then billing information, a card or PayPal: the Terms of Service require a valid form of payment. New users get a free inference quota. ModelArk is offered only in the countries on its availability page. Real name verification applies only to organisations that use mainland China nodes.',
    loginMethods: ['email'],
    gates: [
      {
        kind: 'terms',
        detail:
          'The Acceptable Use Policy restricts automated interaction with the services. The person submits the signup and accepts the Terms of Service.',
      },
      {
        kind: 'phone',
        detail:
          'The account profile verifies the phone number by one-time password. The person receives and enters it.',
      },
      {
        kind: 'card',
        detail:
          'The Terms of Service require a valid form of payment, a credit card, debit card, or PayPal, added as billing information. The person adds it.',
      },
      {
        kind: 'region',
        detail:
          'ModelArk is available only in the listed countries, and the country on the profile cannot be changed later. The person chooses it. https://docs.byteplus.com/en/docs/ModelArk/availability',
      },
    ],
    sourceUrl:
      'https://docs.byteplus.com/en/docs/byteplus-platform/docs-signing-up-your-account',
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
