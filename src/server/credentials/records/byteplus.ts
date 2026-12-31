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
      'The account is created at https://console.byteplus.com/auth/signup with an email, a user name of 5 to 20 characters that starts with a letter, and a password. The Acceptable Use Policy says not to use automated functionality to interact with the services unless BytePlus expressly permits it, and the terms allow one account per email address, so the person submits these forms. Next is the account profile, required before ordering and billing. The sign-up guide at https://docs.byteplus.com/en/docs/Account/sign-up-and-verify-byteplus-account lists the profile fields. The account type page at https://docs.byteplus.com/en/docs/Account/Introduction_to_Byteplus_account_type says a business account needs an organisation name, full name, address, and a phone number verified by one-time password, while a personal account needs no street address, and a postal code and phone verification only in some countries. The account type and country cannot be changed after the profile is submitted. A personal account can use ModelArk. New users get a free inference quota for registering. Buying services beyond it needs billing information, a card or PayPal. ModelArk is offered only in the countries on its availability page. Real name verification applies only to organisations that use mainland China nodes.',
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
          'A business account verifies a phone number by one-time password. A personal account does so only in some countries. The person receives and enters it.',
      },
      {
        kind: 'card',
        detail:
          'The Terms of Service require a valid form of payment, and the billing page asks for one before services are bought or billed automatically. The free quota pages do not mention one. The person adds it. https://docs.byteplus.com/en/docs/byteplus-platform/billing_account',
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
    'New users get a free inference quota for registering. The Free Tokens Only mode page states 500k free tokens. https://docs.byteplus.com/en/docs/modelark/free-inference-quota',
  methods: [
    {
      kind: 'browser',
      summary: 'Create a ModelArk API key in the console for one region.',
      runbook:
        "The person is signed in to the ModelArk console. Open the API key page for the region the calls will use. The overview links https://ai.byteplus.com/ark/region:ap-southeast-1/apikey for ap-southeast-1. Switch the project if the calls should bill there, create a key, and copy it. A key only authenticates resources in that project and region. Set ARK_API_KEY. The region choice is the person's.",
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
