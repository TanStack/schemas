// Deploy the Worker on every push to main. Replaces the Workers Builds
// connection that died with the repo move (#553).
//
// Runs only as a protected run (main needs a branch rule that requires a
// pull request) in the `production` CI environment. The forge holds
// CLOUDFLARE_API_TOKEN outside the container; the job sees a placeholder.
// After Deploy, syncWorkerSecrets() writes the other declared secrets
// onto the production Worker. A missing one is not synced.
import {
  defineWorkflow,
  manual,
  push,
  setup,
  syncWorkerSecrets,
} from '@tanstack-source/ci'

/**
 * Production Worker secrets. `CLOUDFLARE_API_TOKEN` is the job's own
 * token and is not synced. `VITE_PUBLIC_*` and `BETTER_AUTH_URL` are
 * CI variables, not secrets.
 */
const WORKER_SECRETS = [
  'ADMIN_KEY',
  'ANTHROPIC_API_KEY',
  'ARK_API_KEY',
  'ASSEMBLYAI_API_KEY',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AZURE_OPENAI_API_KEY',
  'AZURE_OPENAI_ENDPOINT',
  'BASETEN_API_KEY',
  'BETTER_AUTH_SECRET',
  'BFL_API_KEY',
  'CARTESIA_API_KEY',
  'CEREBRAS_API_KEY',
  'COHERE_API_KEY',
  'DASHSCOPE_API_KEY',
  'DEEPGRAM_API_KEY',
  'DEEPSEEK_API_KEY',
  'ELEVENLABS_API_KEY',
  'FAL_KEY',
  'FIREWORKS_API_KEY',
  'GEMINI_API_KEY',
  'GITHUB_TOKEN',
  'GROQ_API_KEY',
  'HYPERBOLIC_API_KEY',
  'JINA_API_KEY',
  'KLING_API_KEY',
  'LLM_GATEWAY_API_KEY',
  'MISTRAL_API_KEY',
  'MOONSHOT_API_KEY',
  'NOVITA_API_KEY',
  'OPENAI_API_KEY',
  'OPENCODE_GO_API_KEY',
  'PERPLEXITY_API_KEY',
  'POSTHOG_PROJECT_KEY',
  'REPLICATE_API_TOKEN',
  'RUNWAY_API_KEY',
  'SAMBANOVA_API_KEY',
  'SEED_SPEECH_API_KEY',
  'STABILITY_API_KEY',
  'TOGETHER_API_KEY',
  'VOYAGE_API_KEY',
  'XAI_API_KEY',
] as const

// Optional: the job never uses these, the forge syncs them. The CI runner
// fails a job whose required secret has no host, before the sync runs.
const workerSecretBindings = Object.fromEntries(
  WORKER_SECRETS.map((name) => [name, { optional: true }]),
)

export default defineWorkflow('deploy', {
  // manual(): deploy main again with no new commit (`src workflow run deploy`).
  // A rerun cannot do it: it keeps the trust level of its first attempt.
  on: [push({ branches: ['main'] }), manual()],
}).job('deploy', {
  environment: 'production',
  secrets: { CLOUDFLARE_API_TOKEN: {}, ...workerSecretBindings },
  // Public config. wrangler reads CLOUDFLARE_ACCOUNT_ID. The Vite build
  // reads the two PostHog names.
  vars: [
    'CLOUDFLARE_ACCOUNT_ID',
    'VITE_PUBLIC_POSTHOG_PROJECT_TOKEN',
    'VITE_PUBLIC_POSTHOG_HOST',
  ],
  egress: [
    'registry.npmjs.org',
    'api.cloudflare.com',
    'registry.cloudflare.com',
  ],
  timeoutMinutes: 20,
  steps: [
    {
      // An unset variable is undefined, and a production build with no
      // PostHog values turns analytics off without an error.
      name: 'Check variables',
      run: 'for n in CLOUDFLARE_ACCOUNT_ID VITE_PUBLIC_POSTHOG_PROJECT_TOKEN VITE_PUBLIC_POSTHOG_HOST; do [ -n "$(printenv "$n")" ] || { echo "CI variable $n is not set (src variable set $n)" >&2; exit 1; }; done',
    },
    setup.node(),
    setup.pnpm(),
    { name: 'Install', run: 'pnpm install --frozen-lockfile' },
    { name: 'Build', run: 'pnpm run build' },
    // D1 migrations, then wrangler deploy.
    { name: 'Deploy', run: 'pnpm run deploy:ci' },
    // Edits the version that was just deployed. Its log names each secret
    // it synced: a secret with no production value is left out.
    syncWorkerSecrets(),
  ],
})
