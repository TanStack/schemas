# modelschemas

Live AI model schema service on Cloudflare Workers: per-endpoint
request/response JSON Schemas and model metadata for monitored providers
(OpenAI, Anthropic, Gemini, xAI Grok, ElevenLabs, OpenRouter, FAL, BytePlus),
with public GETs on a D1 read session and edge caching (`max-age` of
15 minutes on catalog and current schema reads; a year on
`?version=<hash>`; purged after an admin sync). Turn on D1 read replication
(`read_replication.mode: auto`) only after #554 recreates the database
with a US primary; until then the session still reads the primary.
Automatic refresh — model lists every 15 minutes, full OpenAPI spec
syncs daily. KV holds rate-limit counters and the docs cache the crons use.

Surfaces:

- **HTTP API** under `/v1` — catalog, schemas, validation, cost estimate,
  changes feed (see `GET /v1` or [openapi.json](./openapi.json))
- **Agent guide** at `/llms.txt`, **agent skill** at `/skill`, **docs** at `/docs`
- **MCP server** at `/mcp` (streamable HTTP; tools: `list_models`,
  `get_provider_credentials`, `get_model`, `get_schema`, `validate_payload`,
  `estimate_cost`, `recent_changes`)
- **Agent auth** — agent-auth protocol discovery at
  `/.well-known/agent-configuration`, plus an API-key fallback
  (`POST /v1/agents/register-key`)
- **TS client** `@modelschemas/client` (packages/client, generated from the
  spec) and the **`modelschemas` CLI** (packages/cli)
- **Build-time pulls** — `@modelschemas/vite` (packages/vite) +
  `@modelschemas/codegen` (packages/codegen): commit selected schemas and
  generated TypeScript into your repo, fetched at dev time only

## Provider API keys

`GET /v1/providers/{provider}/credentials` records how an agent obtains
that provider's API key: `signup` (how the account is created, with its
own gates and runbook, or null when the provider's pages do not say), an
ordered list of methods (`api`, then `cli`, then `oauth`, then `browser`),
the gates each method states, the env var, and a short runbook. `signup`
replaced the flat `signupUrl`. A known provider with no file returns
`{ provider, recorded: false }`. modelschemas never mints, proxies, or
stores the key. `signup` is how the account is created (`url`, `runbook`,
`loginMethods`, `gates`, `sourceUrl`, `derivation`, `verifiedAt`, and a
served `stale`), or null when the source says nothing about creating one.
**Breaking:** `signupUrl` is gone. Read `signup` instead. A gate, a
CAPTCHA, email verification, accepting the terms, or any step the provider
reserves for a person is handed back to that person. Nothing in a record
describes a way around it. A method or a signup verified more than 90 days
ago stays served; `GET /v1/status` counts each of those on `staleCredentials`.

## Build-time schema pulls (vite plugin + CLI)

Pull self-contained TypeScript modules (JSON Schema const + generated
interfaces — pure exports, no barrel, tree-shakeable) into your project.
Files are committed; production builds touch zero network.

```ts
// vite.config.ts
import { modelschemas } from '@modelschemas/vite'

export default defineConfig({
  plugins: [
    modelschemas({
      selections: ['anthropic/v1/messages#request', 'openai/chat/*'],
      outDir: 'src/modelschemas', // default; commit it
      apiKey: process.env.MODELSCHEMAS_API_KEY, // optional — lifts rate limits
    }),
  ],
})
```

```ts
import {
  anthropicV1MessagesRequestSchema,
  type AnthropicV1MessagesRequest,
} from './modelschemas/anthropic/v1-messages.request.ts'
```

The dev server pulls whatever is missing and _reports_ upstream schema
drift (it never rewrites existing files); `modelschemas update` is the
explicit refresh and the git diff is the review. `vite build` only verifies
files match the `.manifest.json` lockfile — offline, reproducible. Without
vite: `modelschemas pull 'anthropic/*' --out src/modelschemas`. The raw
surface behind all of this is `?format=types` on any
`/v1/schemas/{provider}/{activity}/{endpointId}` read
(`?optional=undefined` for `exactOptionalPropertyTypes` consumers who
assign `undefined` explicitly). Verify locally end-to-end with
`pnpm run pull-roundtrip`.

## Provenance & verification

You don't have to trust that a schema served here matches its upstream —
every derivation is recorded and reproducible:

- **Provenance on every version.** Each stored schema version records the
  upstream document it was derived from: `sourceUrl`, `sourceHash`
  (SHA-256 of the document as fetched — for file-served specs,
  `curl -s <sourceUrl> | shasum -a 256` reproduces it), `fetchedAt`, and
  the `extractorVersion` that derived it.
  `GET /v1/schemas/{provider}/{activity}/{endpointId}` returns all of it
  alongside the schema.
- **Content-addressed schemas.** `contentHash` is the SHA-256 of the
  key-sorted schema JSON; it doubles as the ETag and the
  `?version=<contentHash>` address, so a pinned version is immutable by
  construction.
- **Re-derive the hashes yourself.** The extraction pipeline is this repo;
  `pnpm run rederive -- <provider>` runs the same
  fetchSpec → classify → bundle → hash pipeline the sync engine runs
  (shared code, `classifyAndBundle`) directly against the upstream spec —
  no service, no database — and prints every endpoint's `contentHash`.
  Matching hashes prove the served schema is exactly what the upstream
  document derives to. If they differ, compare `sourceHash` first: the
  upstream usually moved after the service's last daily sync.
- **Verify your pulls.** `modelschemas verify` checks committed files
  against the `.manifest.json` lockfile, then re-fetches every entry at
  its pinned `?version=<contentHash>` address, recomputes the hash
  locally, and exits non-zero on any mismatch — so pulled schemas keep
  matching their content addresses, with each check's provenance telling
  you which upstream document to audit.

### Same model at another provider

A model row carries `sameAs: { provider, rawId }` when it is the same model
as a row at another provider. It is a link only: the row's price, limits,
and other facts stay its own provider's.

- **Stated.** The row's own provider names the upstream model (a gateway id
  such as `anthropic/claude-opus-4.5`, Bedrock's `anthropic.` model ids,
  Azure's OpenAI model ids). Within the named provider an exact id wins,
  then a documented alias, then the same with dots read as hyphens
  (`claude-opus-4.5` → `claude-opus-4-5`). Comparison is case-insensitive
  (`Kimi-K3` matches `kimi-k3`). More than one match at the winning tier,
  or none, is no link. A variant the listing states (OpenRouter's `:batch` or
  `:free`, whose `canonical_slug` equals the base id's) links to the base
  model's row, with `variant` in the evidence; an unstated variant stays
  unlinked.
- **Name-inferred** (#719). A row whose provider states no upstream (Neon,
  OpenCode) and is not a declared maker is matched by a normalised id:
  lowercase, a provider id or claimed namespace prefix dropped, Bedrock's
  `-v1:0` dropped, dots read as hyphens. The candidates are rows at other
  providers with that key that stand for an origin: a row with a resolved
  stated link, or a declared maker's own row. It links only when every
  candidate leads to one root row and that root is a declared maker's own
  row (a chain that ends at a host's row gives no link); regional twins (`moonshot` and
  `moonshotai-cn`) are two roots and give no link. A stated link always
  wins, and a stated upstream that matches nothing is never linked by
  name, so Llama on Groq and Together stays unlinked.
- `sameAsRoot` is the row the chain of links ends at (LLM Gateway → Azure →
  Anthropic serves Anthropic's row); it equals `sameAs` on a one-hop link.
- `factSources.sameAs` records the source: the stated evidence, with
  `normalized: true` for a case-only or dots-as-hyphens match, or
  `{ derivation: 'name-inferred', key, candidates }`. Detail responses
  include it; model lists include it by default (`?provenance=0`
  explicitly omits it).
- Links refresh on each model poll (every 15 minutes) and a change to
  `sameAs` or its root emits `model.updated`.

`firstParty` says whether the row's provider is the model's maker. It is
`false` when the row links to another provider's row or its `maker` names
someone else; `true` only on a declared maker's own row
(`ProviderConfig.makesOwnModels`): on a declared maker that also hosts
other makers' models (Mistral, BytePlus) a row is `true` only when the
maker source was read for it. Otherwise `null`, including a host's row
that other rows link to. `factSources.firstParty.decidedBy` names what decided it.

### Aliases at the same provider

An alias id and the model it resolves to are linked both ways when the
provider states it (#709): the alias row's `aliasOf` is the target's
`rawId`, and the target's `aliases` lists the alias. The statement comes
from an OpenAI model page's `Default snapshot` or a Gemini changelog line.
Mistral's `GET /v1/models` states alias groups only: every member lists
the others in `aliases`, and none names which id the others resolve to.
It is never read from an id's shape.

- `aliasOf` is `null` when the provider names no target, or the named
  target has no live row (the evidence is kept and links again when the
  row returns).
- `factSources.aliasOf` is its source. `path: "unstated"` means the
  source was read and names no target for this id (every grouped Mistral
  row, Gemini `-latest` ids no changelog line names).
- With `aliases: null`, `factSources.aliases` with `path: "Snapshots"`
  means the OpenAI page lists the snapshot and no alias resolves to it;
  `path: "unstated"` means no docs page names the id.
- An alias may be a row of its own, so `aliases` can name listed ids.

### Capability flags, dates and provider metadata

`null` means "we do not know" on every model field.

- `capabilities` (`Record<string, boolean> | null`) is a map of flags:
  `{ "tools": true, "reasoning": false }`. `true`: the provider states the
  model supports it. `false`: the provider states it does not. Key absent:
  unknown. Never read a missing key as `false`; test
  `capabilities?.tools === true` to offer a feature and `=== false` to rule
  it out. `factSources.capabilities[flag]` is the source of each entry, a
  `true` and a `false` alike; a `false` whose source has `path: 'unlisted'`
  comes from the provider publishing the model's whole flag list without
  that flag. `?capability=tools` matches rows whose map has that flag set
  to `true` (exact flag name).
- `providerMetadata` (`object | null`): the provider's own listing object,
  as published and not normalised (fal `category`, BytePlus Ark features,
  ElevenLabs languages, Replicate visibility, Reactor pricing name). It is
  different for every provider and nothing in it is a capability flag.
- `releasedAt` (epoch seconds `| null`): the provider's own stated release
  or creation date. `firstSeenAt` still holds that date when there is one
  and our first observation otherwise; `releasedAt` is how to tell them
  apart. A row keeps its date when a listing stops stating it.
- `knowledgeCutoff` (`string | null`): `YYYY-MM`, or `YYYY-MM-DD` when the
  provider states a day. Never padded.
- `openWeights` (`boolean | null`) and `weightsUrl` (`string | null`): true
  only when the provider itself states the weights can be downloaded, with
  its link; false only when it states they cannot. Never inferred from a
  model name.
- `maker` (`string | null`): the maker as the host names it (#710).
  `null` with a `factSources.maker` of `path: "unstated"` when the host's
  page lists the model and names no maker; `null` with
  `path: "third-party"` when the page says another company makes it and
  does not name that company (`firstParty` is then `false`); `null` with
  no `factSources.maker` when the page does not list the model (or no
  maker source is read for that provider). Sources: Groq `owned_by` on
  `GET /openai/v1/models`; BytePlus the Provider column of the
  [model list](https://docs.byteplus.com/en/docs/ModelArk/1330310), else
  of its release announcements
  ([2026](https://docs.byteplus.com/docs/en/modelark/model-release-announcement.md),
  [2025](https://docs.byteplus.com/docs/en/modelark/model-release-announcement-2025.md)),
  where an older table's Model Name and Model Version are joined into the
  id (`GPT-OSS-120B` + `250805`) and a leading `bytedance-` on a versioned
  id is also the catalog id (`bytedance-seed-1.6` + `250615` is
  `seed-1-6-250615`); else `vendor.displayName` on the public
  [model-square detail page](https://ai.byteplus.com/ark/region:ap-southeast-1/model/detail?Id=seed-1-6)
  for the family (a trailing `YYMMDD` or `YYYYMMDD` comes off the catalog
  id) when those pages name none. Seed Speech (`seed-audio-1.0`,
  `seed-asr`, `dola-seed-tts-3.0`) is `unstated` from its
  [voice billing pages](https://docs.byteplus.com/en/docs/byteplusvoice/audiopricing)
  (TTS 3.0 from
  [TTS billing](https://docs.byteplus.com/en/docs/byteplusvoice/TTS_Billing)):
  BytePlus's own product, and those pages name no company, so `maker`
  stays null and `firstParty` is true. Seed Audio 1.5
  (`dola-seed-audio-1-5-261128`) uses that same order; the 2026 release
  announcement names ByteDance. Its price is on the
  [ModelArk pricing markdown](https://ai.byteplus.com/ark/region:ap-southeast-1/docs/model-pricing.md)
  (`usage.duration_ms / 60000` times the task rate, no track-count
  multiplier). TTS 3.0 is $20 per million characters on the TTS billing
  page (a Chinese character counts as two); Mistral an overview Summary that opens
  "A third-party ... model from Z.ai"
  ([models](https://docs.mistral.ai/models)), copied onto the listing's
  alias group, and the record's `third-party` tag when the Summary names
  no one; Groq model pages that call the model open-weight fill
  `openWeights` (no `weightsUrl`); Gemini the Authors line of the
  [Gemma 4 card](https://ai.google.dev/gemma/docs/core/model_card_4), which
  also fills `openWeights` and `weightsUrl` for the sizes it binds. Never
  read from an id prefix and never copied from another provider; resolving
  the maker to a catalog row is `sameAs`. The name can be the host's own
  company (`ByteDance`, `Google DeepMind`). Telling a host's own models
  from hosted ones is decidable from this field on Mistral and Gemini
  only.
- `requiredRequestHeaders` (`array | null`): the client-supplied entries of
  the provider connect profile `requiredHeaders` (`name` plus the rule for
  the value). A constant header, such as `anthropic-version`, stays on
  `GET /v1/openapi/{provider}` as `schema.const` and is not copied here.
  Null when the provider publishes none. OpenCode Go lists
  `x-opencode-session` and `User-Agent`
  ([Go docs](https://opencode.ai/docs/console/go/), "Where can I use it?"). The
  same headers are parameters on each Go operation.
- `trainsOnRequestData` (`true | null`): true when that model's own source
  states it trains on request data. OpenCode Go reads `go.training` on
  `GET https://opencode.ai/inference/go/v1/models` (the boolean the console
  privacy view shows). Null when `go.training` is false, or no source
  states it. Never inferred from an id suffix or from a retention period.

`knowledgeCutoff` and `openWeights` are null on every row until provider
adapters fill them. A row's first `releasedAt`, first `providerMetadata`
and first `maker` (or its first stated silence) are written without a
`model.updated` change; a later change emits one.

A `model.updated` event is written only when a fact changed.
`payload.changed` lists those field paths, for example `contextWindow` or
`pricing.tables.rate.base.input_tokens`, and is never empty. A source hash,
an extract time, the operand order of `+`, and the order of an input's
`values` are not facts: a poll that only moves them writes no row and no
event. The stored `source` then says when the price last changed.
`model.added` and `model.removed` are unchanged. `GET /v1/status` adds
`updateStorm` while one poll updated more than half of a provider's live
rows (and at least 20). The updates are still written; the field only
marks them, and the next quieter poll clears it.

### API stability (`/v1`)

The model row is typed field by field in [openapi.json](./openapi.json)
(`Model`, `ModelList`, `ProviderModelList`, `ModelDetail`, `ExportModel`),
and `@modelschemas/client` types its responses from it.

- **Additive changes** keep `/v1`: a new field, a new key in a map, a new
  enum value or change type. Ignore keys you do not know, and handle an
  enum value you do not know.
- **Any change to the row shape** (additive or not: a field added,
  removed, renamed, retyped or moved to another field) bumps
  `MODEL_ROW_SHAPE.version` in `src/server/row-shape.ts` and ships with a
  `@modelschemas/client` changeset. `row-shape.test.ts` hashes the row
  schemas (descriptions and the emitter's spelling excluded) and fails
  until the record matches, so a shape change cannot merge without one. A
  hash that moves with no served change (a zod bump respelling the same
  schema) is re-recorded under the same version and announces nothing.
- **The feed announces it.** The first models poll after the deploy
  (within 15 minutes) writes one `catalog.shape_changed` change per
  provider, `subjectId: "model-row"`, with
  `payload: { version, contentHash, previousHash, notes }`, and webhooks
  deliver it. Watch for it with `GET /v1/changes?type=catalog.shape_changed`.
  The rows of one announcement share `payload.contentHash`: dedupe on it
  when you read across providers. A provider added later gets the current
  shape's row on its first poll.
- A change that is not additive is also recorded in
  [docs/api-changes.md](docs/api-changes.md).

### Generation OpenAPI (`GET /v1/openapi/{provider}`)

One operation per endpoint. A response that can be JSON or a stream lists
`application/json` (or `text/plain`) and `text/event-stream` under one
`200`, as OpenAI's own spec does. Each schema's `$defs` are hoisted into
`components.schemas`, so every `$ref` resolves within the document;
identical definitions share one name, and a name two endpoints define
differently gets a content-hash suffix. An upstream `#stream` path key
(Mistral transcriptions) is merged into its base operation: the request
body is `anyOf` both variants (`stream: false` / `stream: true`). A
document that would still hold an unresolved `$ref` is refused with
`500 unresolved_refs`, naming the ref and where it sits; twins that list
one media type with different schemas are refused with
`500 schema_conflict`.

**Breaking:** the `{path}#stream` SSE twins are gone. hey-api 0.99.0 types
a JSON-or-SSE response as JSON only and returns the stream as one string
([hey-api/hey-api#4482](https://github.com/hey-api/hey-api/issues/4482)),
so a hey-api client loses typed streaming until that is fixed. Kubb v5
handles it: the response is a union keyed by content type, and
`toEventStream()` yields typed events.

## Examples

Three TanStack Start apps in [`examples/`](./examples) exercise the
packages end-to-end: **schema-studio** (`@modelschemas/vite` pulls →
generative UI from JSON Schemas), **image-dimensions** (live image-model
discovery, supported dimensions drawn to scale), and **video-composer**
(request builder restricted to each video schema's allowed
model/aspect-ratio/duration values). `pnpm install`, then `pnpm run dev`
inside any example.

## Development

Node.js 24 or newer (`package.json` `engines`). pnpm 11.9 (`packageManager`).

```bash
pnpm install
pnpm run dev              # dev server on http://localhost:3100
pnpm run test             # vitest: unit + workers-pool projects
pnpm run lint
pnpm run typecheck
pnpm run build
```

Local data setup:

```bash
pnpm run db:migrate       # apply migrations to wrangler's local D1
pnpm run seed             # seed the 8 providers
pnpm run dev              # then, in another shell:
curl -X POST http://localhost:3100/v1/admin/sync/openrouter -H "X-Admin-Key: $ADMIN_KEY"
```

Secrets live in `.env.local` (see CLAUDE.md). Pull them from TanStack
Source `development`:

```bash
pnpm run secrets:pull     # Source development → .env.local
```

A new provider key goes in both environments, and its name goes in
`secrets` in `.source/workflows/deploy.ts`:

```bash
src secret set NAME --env development < name.txt
src secret set NAME --env production < name.txt
```

`ADMIN_KEY` gates `POST /v1/admin/sync/{provider}`,
`POST /v1/admin/extract/fal`, and `GET /v1/admin/export` (the whole
catalog in one streamed response, for the git mirror). Useful scripts:
`pnpm run agent-roundtrip` (agent-auth end-to-end),
`pnpm run client-smoke` (typed client), `pnpm run check:client`
(client/spec drift), `pnpm run emit-skill` (regenerate SKILL.md),
`pnpm run rederive -- <provider>` (re-derive schema hashes from the
upstream spec, no service needed).

PostHog browser and API analytics use `VITE_PUBLIC_POSTHOG_PROJECT_TOKEN`
and `VITE_PUBLIC_POSTHOG_HOST`. Store these as Source CI variables
(`src variable set NAME --env development` and `--env production`) and
pull the development values into `.env.local`. These are public SDK
configuration values, not personal API credentials. Keep personal API keys
out of `VITE_PUBLIC_*` variables, which are included in the browser bundle.
The existing `POSTHOG_PROJECT_KEY` Worker secret separately captures ingest
signals.

Vite reads the public variables at build time. The production deploy job
already has both as CI variables. A build without them disables the new
analytics integration in production; development reports missing
configuration with an error. Production variable values are write-only,
so a laptop build uses the development values from `.env.local`.

## Production setup

1. Create resources and put their IDs in `wrangler.jsonc`:

   ```bash
   pnpm exec wrangler d1 create modelschemas        # → d1_databases[0].database_id
   pnpm exec wrangler kv namespace create SCHEMA_CACHE  # → kv_namespaces[0].id
   ```

2. Apply migrations and seed:

   ```bash
   pnpm run db:migrate:remote
   pnpm run seed -- --remote
   ```

3. Secrets live on TanStack Source. `BETTER_AUTH_SECRET` (32+ random
   bytes), `ADMIN_KEY`, and optionally provider keys — `OPENAI_API_KEY`,
   `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `XAI_API_KEY`,
   `ELEVENLABS_API_KEY`, `FAL_KEY`, `ARK_API_KEY`. Azure's probe also
   takes `AZURE_OPENAI_API_KEY` (already in `WORKER_SECRETS`) and
   `AZURE_OPENAI_ENDPOINT` (the resource base,
   `https://<name>.openai.azure.com`; the cron calls
   `<endpoint>/openai/v1/chat/completions` with the `api-key` header).
   Set the endpoint the same way as a provider key, and name it in
   `WORKER_SECRETS`:

   ```bash
   src secret set AZURE_OPENAI_ENDPOINT --env development < endpoint.txt
   src secret set AZURE_OPENAI_ENDPOINT --env production < endpoint.txt
   ```

   `AZURE_OPENAI_DEPLOYMENTS` is optional `deployment=rawId` pairs and
   stays out of `WORKER_SECRETS`. A `WORKER_SECRETS` name with no
   production value is not synced, and the deploy still runs. When the map is unset, the cron reads
   the data-plane deployments list and uses only items that state a
   `model`. A missing key or endpoint skips Azure. Providers without keys are
   skipped with a recorded warning (OpenRouter needs none; Anthropic's spec
   sync is also keyless). `ARK_API_KEY` is the exception: it is optional and
   only upgrades BytePlus's model catalog from the embedded one to Ark's live
   listing — BytePlus still serves schemas and a catalog without it.
   `GITHUB_TOKEN` is optional too. When set, `api.github.com` requests send
   `Authorization: Bearer` (the Cloudflare AI Gateway catalog listing). A
   classic personal access token with no scopes is enough to leave the
   anonymous 60-requests-per-hour quota that shared Worker egress exhausts.
   `raw.githubusercontent.com` fetches, including the BytePlus Go SDK, stay
   unauthenticated, and both polls still run when the token is absent. Set
   the `BETTER_AUTH_URL` var in `wrangler.jsonc` to the deployed origin
   (agent JWT audiences are origin-bound). `BETTER_AUTH_URL` and
   `VITE_PUBLIC_*` are Source CI variables, not secrets.

   A new provider key is set in both environments, then named in
   `.source/workflows/deploy.ts`:

   ```bash
   src secret set NAME --env development < name.txt
   src secret set NAME --env production < name.txt
   ```

   Local scripts read `development` (`pnpm run secrets:pull`, or
   `--env preview`). Production values are write-only, so nothing on a
   laptop can read them back. The deploy job's `syncWorkerSecrets()` step
   writes the declared production secrets onto the Worker after deploy.
   The production environment has to name that Worker first
   (`src env set production --worker <account id>/modelschemas`). Naming
   it wipes write-only values, so enter the production secrets after that.

4. Deploy and warm:

   ```bash
   pnpm run deploy
   curl https://<worker-url>/v1/status
   curl -X POST https://<worker-url>/v1/admin/sync/openrouter -H "X-Admin-Key: ..."
   ```

Cron triggers start automatically on deploy: `*/15 * * * *` (models poll +
webhook drain), four spec-sync shards (`0/10/20/30 5 * * *`) — each shard
is its own invocation with its own subrequest/CPU budgets, FAL alone in
shard 0, the rest of the registry round-robined across the other three
(`SPEC_SYNC_SHARD_CRONS` in `src/server/ingest/sync.ts`) — a daily
`0 4 * * *` firing for Vercel `/endpoints` price ranges
(`VERCEL_PRICING_EXTRACT_CRON`; rows with `varies_by_provider` only) —
and six hourly
firings `0 6-11 * * *` for the FAL per-endpoint `llms.txt` rate-card
extract (`FAL_PRICING_EXTRACT_CRONS`), each covering ~250 endpoints so the
whole FAL roster is walked in one calendar day. Most Pricing sections are a
single unit rate and compile with no model call; only the multi-rate ones
go to the extract model, once per distinct Pricing-section hash. Force one
shard's worth with `POST /v1/admin/extract/fal`;
`POST /v1/admin/sync/fal` stays spec-only.

The extract model runs through Cloudflare AI Gateway on Unified Billing,
so its cost lands on the Cloudflare bill and needs no provider key: the
Worker's `AI` binding calls the gateway named by the `AI_GATEWAY_ID` var
in `wrangler.jsonc` (TanStack AI `chat()` with the Anthropic adapter over
`cloudflareBindingFetch` from `@tanstack/ai-cloudflare`). Create that gateway in the dashboard (AI →
AI Gateway) and load credits on the account. Without them every
leftover fails and the cursor rewinds, as it does for any extract
error. Re-pick the model with `pnpm run compare-fal --`.

### Continuous deploys (Source CI)

Pushes to `main` deploy through `.source/workflows/deploy.ts` on TanStack
Source. The job runs only as a protected run in the `production` CI
environment: with no branch rule on `main`, or no `CLOUDFLARE_API_TOKEN`
in `production`, it is skipped, not failed. Check `src run list` after a
merge. To deploy `main` again with no new commit, run
`src workflow run deploy`: a rerun of a skipped run stays skipped.

Steps:

- **Check variables:** fails when `CLOUDFLARE_ACCOUNT_ID` or a
  `VITE_PUBLIC_POSTHOG_*` CI variable is unset.
- **Build:** `pnpm run build`
- **Deploy:** `pnpm run deploy:ci` — applies pending D1 migrations
  (`wrangler d1 migrations apply modelschemas --remote`, by database name so
  a binding rename can't retarget it) and then `wrangler deploy`, which
  follows the build-emitted redirect (`.wrangler/deploy/config.json`) to the
  real worker config at `dist/server/wrangler.json`. Deploying the repo-root
  `wrangler.jsonc` directly will not work.
- **Sync Worker secrets:** `syncWorkerSecrets()` writes the job's
  declared production secrets onto the Worker version just deployed.
  `CLOUDFLARE_API_TOKEN` stays the job's token and is not copied. A
  secret with no production value is not synced: the step's log names
  the ones that were.

Only `main` deploys: preview versions would share the production D1
binding, so migrations must never run from another branch.

`pnpm run deploy` remains the manual/emergency path (build + the same
migrate-then-deploy).

A green CI run is not a deploy. Before debugging a production symptom a
merged PR should have fixed, confirm the merge is live:

```bash
CLOUDFLARE_ACCOUNT_ID=<account> pnpm exec wrangler deployments list --name modelschemas | tail
```

The newest `Created:` must postdate the merge. If it does not, the Builds
connection is broken (the move to `TanStack/modelschemas` dropped it —
#553 — and #557 stayed undeployed for two days while every FAL extract kept
failing on the old model id, #552). Reconnect it, or deploy by hand:

```bash
CLOUDFLARE_ACCOUNT_ID=<account> pnpm run deploy
```

`CLOUDFLARE_ACCOUNT_ID` is set because wrangler cannot pick between two
authorised accounts non-interactively. That build reads `VITE_PUBLIC_*`
from `.env.local` (Source `development`). The production values are
write-only, and the CI deploy is what builds with them. A hand deploy
does not run `syncWorkerSecrets()`.

## Releasing on npm

Non-additive API changes are recorded in [docs/api-changes.md](docs/api-changes.md).

Five public packages (`0.1.0` is on the registry; `@modelschemas/rate-card` from its bootstrap; `0.2.0` is the next release):

| Package                        | Directory            |
| ------------------------------ | -------------------- |
| `@modelschemas/client`         | `packages/client`    |
| `@modelschemas/codegen`        | `packages/codegen`   |
| `@modelschemas/rate-card`      | `packages/rate-card` |
| `@modelschemas/vite`           | `packages/vite`      |
| `modelschemas` (CLI, unscoped) | `packages/cli`       |

CI **never** holds an npm token. `.github/workflows/publish.yml` packs
with `pnpm run npm:pack` (pins `workspace:*`), then `npm stage publish`
over GitHub OIDC. A human 2FA-approves each staged version before it is
installable.

### Bootstrap (done 2026-08-21)

`npm trust` and `npm stage publish` require the package to already exist,
so the first version of each name was a laptop `npm publish` with 2FA,
then stage-only trusted publishers. Repeat that only when adding a **new
package name**.

Trusted-publisher config on every package must match. Trusted publishing
is bound to the repo path, so a publisher does not survive a move or a
rename (last: `TanStack/modelschemas` to `TanStack/schemas`, 2026-12): re-run this for every `@modelschemas/*` package
and for unscoped `modelschemas`.

```bash
npm install -g npm@11.19.0  # trust/stage need >= 11.15; npm 12 wants Node 24.15+
npm trust github <name> \
  --file publish.yml \
  --repo TanStack/schemas \
  --env npm \
  --allow-stage-publish
```

Each package: **Settings → Publishing access → Require two-factor
authentication and disallow tokens**. GitHub Environment `npm`: required
reviewer; deployment branches limited to `main` and tags `v*`.

### Ongoing releases

1. A PR that changes a published package adds a changeset
   (`pnpm exec changeset`). The five packages share one version. MAJOR.MINOR
   must equal `RATE_CARD_LANGUAGE` in `packages/rate-card/src/card.ts`
   (a test checks it): a release that changes what a card can say bumps
   both (minor), and a release that does not is a patch.
2. On main, the Publish workflow keeps a **Version Packages** PR open
   that applies the pending changesets (versions + CHANGELOGs). Merge it.
3. That merge's Publish run sees no changesets and a version npm lacks,
   so it runs CI, packs, then (after the `npm` environment approval)
   `npm stage publish`. Inspect the tarball artifacts on the run. Pushing
   a `vX.Y.Z` tag still works as a manual trigger. Approve within 7 days:
   the tarball artifact expires then, and the approved job fails. Cancel
   a run left waiting longer and rerun Publish on main.
4. On [npmjs.com](https://www.npmjs.com) → **Staged Packages**, 2FA-approve
   in the same order as bootstrap. Until you approve, `npm install` cannot
   see the version.

Dry-run the pipeline without staging:

```bash
# Actions → Publish → Run workflow, leave dry_run checked
# or locally:
pnpm run npm:pack -- --pack-dir dist/npm
```

Do not add `NPM_TOKEN` / `NODE_AUTH_TOKEN` to GitHub Secrets. Token
`npm publish` is not used for releases.

## Runbook: a provider sync is failing

1. `GET /v1/status` — the failing provider shows `status: "degraded"` and a
   stale `lastSyncedAt`/`lastPolledAt`.
2. Tail logs during a manual sync (`observability.enabled` is on, so the
   dashboard's Workers Logs works too):

   ```bash
   pnpm exec wrangler tail modelschemas --format pretty
   # in another shell:
   curl -X POST https://<worker-url>/v1/admin/sync/<provider> -H "X-Admin-Key: ..."
   ```

   Cron handlers log structured JSON lines:
   `{"job":"models-poll"|"spec-sync"|"webhooks", outcomes:[{providerId, error?, skipped?, ...}]}`.

3. Interpret the outcome:
   - `skipped: "<provider>: X_API_KEY not set"` → set the secret
     (`wrangler secret put X_API_KEY`) or ignore if intentional.
   - `error: "fetch failed: <url> → 4xx/5xx"` → the upstream spec/models URL
     moved or is down; check `providers.spec_source_url` (seeded from
     `src/db/seed-providers.ts`) against the provider's docs.
   - Anthropic `403 forbidden` or Gemini
     `User location is not supported` on the models poll, or an OpenAI
     `docsFailures` entry `403 Forbidden … hkg1::` → the host refused the
     caller's region. Their listing calls (and Anthropic's and OpenAI's
     docs pages) go through the `US_EGRESS`
     Durable Object (`src/server/providers/us-egress.ts`), created with
     `locationHint: 'enam'`. The hint is best effort and an object never
     moves, so if this persists, change its name (`provider-egress`) so
     a fresh object is created under the hint.
   - Dangling-`$ref` warnings → the upstream spec changed shape; see
     `src/server/ingest/bundle.ts`.
   - `docsFailing` on a `/v1/status` provider (a `docs` marker on the home
     page) → a docs page stopped loading or changed shape. Polls go on and
     `status` stays as it was; the docs-derived facts are frozen at their
     stored values. `sources` and `error` name the page: fix its parser in
     the provider's adapter. The next poll that reports no docs failures
     clears it, including one whose adapter no longer loads docs. A
     skipped listing leaves it.
   - `priceClearsRefused` on a `/v1/status` provider (a `prices` marker) →
     a poll asked to clear `refused` of `priced` stored prices and none was
     cleared. Either the adapter misreads a reshaped listing (fix it), or
     the prices really are gone (null the stale cards by hand in D1). The
     next poll that refuses nothing clears it.
   - `updateStorm` on a `/v1/status` provider (an `updates` marker) → one
     poll wrote `model.updated` for more than half of the live rows, and
     at least 20. The events were written. A new kind of non-fact is the
     usual cause; a real catalog-wide repricing looks the same. The next
     poll under that line clears it.
   - Those records are written and cleared only by a poll whose listing
     loads. While the listing itself fails (`lastPolledAt` stalls) they stay
     as last written, with an old `lastAt`.
   - `completeness.score` null for every provider and
     `completenessComputedAt` null → no score is stored, as after a deploy
     that changes the scorer. The 15-minute poll cron computes it; trigger
     that cron to force a recompute. A failed computation logs
     `{"job":"completeness","error":…}` and keeps the previous scores.
4. One provider failing never sinks the run (per-provider isolation); fix
   and re-trigger with the admin sync endpoint. Schema history is preserved
   across failures — superseded versions stay queryable via
   `?version=<contentHash>`.

## Architecture

See `CLAUDE.md` for the operational map. `PLAN.md` is the completed build
log (not the backlog). Borrows the provider-registry,
activity-grouping, and `$defs`-bundling design from TanStack AI PR #622,
re-implemented as a runtime service (no codegen) on Workers.
