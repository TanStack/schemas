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
      "The docs link no signup page by name. https://platform.openai.com/signup is the platform's Create an account page. The help centre says an account signs in with an email address and password, with a Google, Microsoft, or Apple account, or through the organisation's SSO (https://help.openai.com/en/articles/4936824-changing-your-account-sign-in-method). The sign-in help article at https://help.openai.com/en/articles/6613629-troubleshooting-openai-api-platform-sign-in also names Continue with phone and a possible verification email. Use the person's own address and accurate details, with their consent: the Services Agreement requires accurate account information, forbids sharing login credentials, and for an entity requires authority to bind it. Every organisation includes a Default project, so no project is created first. Before the first API key the platform requires phone verification by SMS or WhatsApp. New API accounts use prepaid billing with a $5 minimum purchase. Signing up or creating a key from an unsupported country gives an error. The agreement, the phone code and the payment are the person's.",
    loginMethods: ['email', 'google', 'microsoft', 'apple', 'phone', 'sso'],
    gates: [
      {
        kind: 'terms',
        detail:
          'Using the Services agrees to the OpenAI Services Agreement. The person accepts it, or confirms they have authority to accept it for their organisation.',
      },
      {
        kind: 'email',
        detail:
          'The sign-in help article says signup can send a verification email. The person opens it.',
      },
      {
        kind: 'phone',
        detail:
          'Phone verification is required on platform.openai.com before the first API key. The code comes by SMS or WhatsApp to a mobile number. Landline, VoIP, Google Voice and premium numbers are not supported. Hand it back to the person. https://help.openai.com/en/articles/8983040-what-does-phone-verification-look-like',
      },
      {
        kind: 'card',
        detail:
          'New API accounts use prepaid billing. The minimum purchase is $5 and auto-reload is on by default during setup. The person enters the payment details and decides on auto-reload.',
      },
      {
        kind: 'region',
        detail:
          'Access from outside the supported countries list can block or suspend the account. The person confirms where they are. https://developers.openai.com/api/docs/supported-countries',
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
        "The person is signed in. Open https://platform.openai.com/settings/organization/api-keys and create a project API key for their own user. The docs say that key is for that person's development, and the admin endpoints do not create a user-owned key for someone else. Copy the secret when it is shown and set OPENAI_API_KEY. The first key needs phone verification, which the help article at https://help.openai.com/en/articles/8983040-what-does-phone-verification-look-like states. This page does not state a card, KYC, waitlist, or CAPTCHA gate. If the console asks for one, hand it back to the person.",
      loginMethods: null,
      gates: [
        {
          kind: 'phone',
          detail:
            'Phone verification is required before the first API key. The code comes by SMS or WhatsApp. The person receives and enters it.',
        },
      ],
      scopes: null,
      sourceUrl: 'https://developers.openai.com/api/reference/overview',
      derivation: 'docs',
      verifiedAt,
    },
  ],
}
