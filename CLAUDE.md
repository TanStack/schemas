# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this project is

A Cloudflare Workers service giving AI agents live access to model schemas:
per-endpoint request/response JSON Schemas and model metadata for 8 monitored
providers (OpenAI, Anthropic, Gemini, xAI Grok, ElevenLabs, OpenRouter, FAL,
BytePlus),
with a D1 read session on public GETs (replicas after #554's US
primary has `read_replication.mode: auto`; the session still hits the
primary until then), Workers Cache on the `CachedReads` entrypoint
(`max-age` matched to the 15-minute poll; versioned schemas cached for a
year; purged after an admin write), and cron-driven auto-refresh.
KV remains for rate-limit counters and docs caches. Design ported from
TanStack AI PR #622 (`@tanstack/ai-schemas`), minus codegen — schemas are
extracted/bundled at runtime and served over HTTP/MCP.

The service is live at https://modelschemas.openstory.workers.dev. `0.1.0`
is on npm (`@modelschemas/*` plus unscoped `modelschemas`). Further
versions: OIDC `npm stage publish` via `.github/workflows/publish.yml` —
README "Releasing on npm".

**`PLAN.md` is a historical build log**, not the backlog. Open it for a
gotcha or decision from phases 0–18. New work is GitHub issues. This file
is the live map.

## Commands

pnpm is the package manager (`packages/*`, `examples/*`). Scripts run on Node 24 or newer (`engines.node`).

```bash
pnpm install              # install + link workspace packages
pnpm run dev              # local D1 migrate, then dev server on http://localhost:3100
pnpm run test             # vitest, unit + workers projects
pnpm run test src/path/to/file.test.ts       # single test file
pnpm run lint       # oxlint --type-aware (no-explicit-any + no-unsafe-* are errors)
pnpm run typecheck        # tsc --noEmit (includes packages/*)
pnpm run format     # oxfmt + oxlint --fix
pnpm run check      # oxfmt --check
pnpm run build      # production build (emits dist/server/wrangler.json)
pnpm run deploy           # build + wrangler deploy
pnpm run npm:pack         # pack public packages to dist/npm (no publish)
```

Database (drizzle-kit generates; wrangler applies):

```bash
pnpm run db:generate          # generate migrations from src/db/schema.ts
pnpm run db:migrate           # apply to wrangler's LOCAL D1
pnpm run db:migrate:remote    # apply to remote D1
pnpm run seed                 # seed the 8 providers (--remote for prod)
```

Generated artifacts (committed; CI fails on drift):

```bash
pnpm run openapi:emit         # src/server/openapi.ts → openapi.json
pnpm run generate:client      # → packages/client/src/generated (hey-api)
pnpm run check:client         # regenerate + git diff --exit-code (CI step)
pnpm run emit-skill    # src/server/skill.ts → skill/modelschemas/SKILL.md
```

A PR that touches `packages/*` (including the generated client) needs a
changeset (`pnpm exec changeset`), or `pnpm exec changeset --empty` when nothing
ships; CI runs `changeset status --since=origin/main` on PRs and fails
without one. `openapi.json` and `SKILL.md` are oxfmt-ignored (byte-stable
emitted artifacts). Lefthook pre-commit runs oxfmt/oxlint/typecheck — never
`--no-verify`. The cloudflare vite plugin is skipped under vitest;
Workers-binding tests (`*.worker.test.ts`) run in workerd via
`@cloudflare/vitest-plugin` (config: `vitest.workers.config.ts`,
migrations auto-applied via TEST_MIGRATIONS).

Local verification flows: `pnpm run agent-roundtrip` (agent-auth
register→execute), `pnpm run client-smoke` (typed client),
`pnpm run cli -- <cmd>` (CLI), `pnpm run rederive -- <provider>`
(re-derive schema content hashes from the upstream spec — no service/db;
shares `classifyAndBundle` with the sync engine), `pnpm run gap:report -- --table`
(per-provider score for the facts `@tanstack/ai-models` needs: chat, image,
video and audio rows on their own fact sets, null-activity rows as a gap,
and an origin-link count (not scored); one
`/v1/models` request plus `/v1/status` for `unresolvedStatedUpstreams`; `docs/source-silent/<provider>.md` lists facts a provider does not
publish; `--check` exits 1 below `--target`). Admin sync:
`curl -X POST localhost:3100/v1/admin/sync/openrouter -H "X-Admin-Key: $ADMIN_KEY"`.

## Architecture

TanStack Start (React 19, SSR) on Cloudflare Workers via the Cloudflare vite
plugin + `wrangler.jsonc`. Tailwind v4. Worker entry is `src/worker.ts`:
rate-limits `/v1/*`, delegates fetch to the Start handler, and runs the
crons (15-min models poll + webhook drain; daily spec sync sharded across
four 05:00–05:30 UTC firings — FAL alone in shard 0, the rest round-robin —
so each shard gets its own invocation budgets; see `SPEC_SYNC_SHARD_CRONS`;
FAL `llms.txt` rate-card extract hourly 06:00–11:00 UTC —
`FAL_PRICING_EXTRACT_CRONS`).

`.source/` holds the TanStack Source CI definitions: `workflows/deploy.ts`
deploys on push to `main` (skipped, not failed, without the `main` branch
rule or the `production` token), and `agent-workflows/monitor.ts` reads
PostHog every 15 minutes and opens one fix PR per recurring ingest failure
(branch `agent/monitor/<provider>-<event>`, which is also the dedupe key:
an open PR, or one opened in the last 24 hours, stops a new fix). Fixes
start only on the :07 tick of an even UTC hour. An upstream cause gets a
PR that adds a JSON entry under `docs/monitor-residuals/`, which
`pending` matches in code (no model reads it). `agent-workflows/fill-gaps.ts`
picks one provider every 3 hours from the gap report and opens one PR
(branch `agent/fill-gaps/<provider>`, also the dedupe key): a fix, a
source-silent line, or `docs/fill-gaps-blocked/<provider>.json`, which
`pick` matches by file name. It fills only the providers in `FILL_HOSTS`
(a job's egress is a fixed list) and holds no secret: the dev server runs
with `LOCAL_BINDINGS_ONLY=1` (no remote BROWSER or AI binding). They import `@tanstack-source/ci`,
which is not installed here, so tsc, oxlint and the lefthook lint skip
`.source/**`; only oxfmt checks it.

Request path: route files in `src/routes/` (server handlers via
`server.handlers`) → service functions in `src/server/` → drizzle/D1 +
KV. Bindings come from `import { env, waitUntil } from 'cloudflare:workers'` —
typed by the committed, wrangler-generated `worker-configuration.d.ts`
(`pnpm run types` regenerates it; rerun after changing wrangler.jsonc or
.env.local since secret names are typed into Env). Workers runtime types are
GLOBAL (KVNamespace, D1Database, …) — do not import from
@cloudflare/workers-types (removed; its types conflict with the generated
ones).

- **BytePlus** publishes no OpenAPI document (`/openapi.json` is a catch-all
  200-empty; the real ones sit behind the console's API Explorer login), so
  its Ark spec is GENERATED at sync time from BytePlus's official Go SDK:
  `fetchSpec` pulls `service/arkruntime/model/*.go` from GitHub,
  `go-struct-parser.ts` turns the `json:"…"`-tagged structs into schemas, and
  `byteplus-ark-build.ts` maps them onto paths and re-applies curated
  descriptions plus the few request fields the SDK omits. `byteplus-spec.ts`
  holds the hand-ported fallback used when that fetch/parse fails, and the
  Seed Speech document, which no SDK covers. The model catalog is live when
  `ARK_API_KEY` is set (Ark `GET /models`), with the embedded catalog filling
  the gaps that listing omits — Seed Speech and unlisted-but-served ids.
  Seed Audio 1.5 is spliced onto the Ark document as docs-derived
  `POST /contents/generations` (the Go SDK has no type for it, so it is
  not an `ARK_ENDPOINTS` entry). TTS 3.0 is
  `POST /text-to-speech/{voice_id}/streaming` on the voice document.
  `connectByActivityPaths` keeps that Ark audio path on the Ark host;
  only the voice paths use the voice host.
- **Gemini video** (#658) is the Interactions API (`POST /v1beta/interactions`),
  which the Discovery document lacks. `gemini-video.ts` builds one endpoint
  per video model at sync time: Google's Interactions OpenAPI request with
  `model` pinned and `response_format.duration` an enum from the model
  page's `Output video 3s-15s` limit. A page that states resolution, fps
  and a token rate instead (#697, Genie 4) is still video on the poll, and
  the spec sync names it as a real-time stream with no fixed-duration
  schema. A page that fails to fetch or parse rejects the video fetch, so
  the sync keeps the stored video endpoints. The endpoint id is the model id and
  the path is shared, so `GET /v1/openapi/gemini` merges them into one
  operation whose body is an `anyOf` of components tagged
  `x-modelschemas-model` (`mergeModelBodies`). The Models API lists these
  models like chat models: the poll calls a row `video` only when its docs
  page states that limit, and keeps the stored activity when the page is
  unread. Veo is shut down on this API (2026-10-22).
- **Gemini decision** (#854): the Models API lists `gemini-decision-1`
  with `createDecision` only, so the row is `decision`. Its page's Output
  cell is `Calibrated probabilities (…)`, read as `output: []`: scores,
  no medium. Only that wording matches; any other unread cell is still
  reported. The Decisions API (`POST /v1beta/decisions`) is not in the
  Discovery document, so the row binds no schema.
- **ElevenLabs routes** (#758): a row names one canonical route
  (`schemaEndpointId`); `models.other_schema_endpoint_ids` holds further
  routes the source states, served together as `schemaEndpointIds`.
  `eleven_v3` gets the text-to-dialogue routes from their `model_id`
  default, speech-to-speech rows bind `v1/voice-changer/{voice_id}`, and
  `scribe_*` rows come from the `model_id` examples on `v1/speech-to-text`.
  `v1/audio-isolation` takes no model id, so it has no row (its price: #120).
- **Ingest** (`src/server/providers/` + `src/server/ingest/`): per-provider
  `ProviderConfig` (fetchSpec/listModels/classify) → `bundle.ts` extracts
  request/response schemas and inlines `$ref` closures under `$defs` →
  `sync.ts` content-hash-diffs into `schema_versions` + `changes`;
  `poll-models.ts` diffs model lists. Keyed providers skip cleanly when the
  secret is absent. `models.pricing` is a RateCard or null: listings compile
  at write (`src/server/rate-card.ts`), and OpenAI/Anthropic/Gemini prices
  are parsed from their pricing pages (`*-pricing.ts`, `openai-model-docs.ts`)
  — every parser fail-closed, a page that parses nothing throws rather than
  nulling stored cards. A card is USD unless its price is wrapped
  as `{ currency: ['CNY', expr] }` (`moonshotai-cn`, `minimax-cn`): the
  wrapper is the one place a currency is stated, and it is not a core op so
  pre-currency evaluators refuse the card. Summaries and estimates name the
  currency; nothing converts or compares across currencies.
  A listing that omits a price keeps the stored card
  and logs `pricing_lost` (reason `parser_miss`, or `parser_miss: <why>`
  when the adapter sets `ModelInfo.pricingMiss`, as OpenAI does); any other omitted fact is written null once the
  usual fills are tried (the bound schema for capabilities and modalities,
  the provider table for the request map). An adapter that knows why says
  so in `ModelInfo.absent` (`FactAbsence` in `types.ts` has the exact
  table): `cleared` writes null quietly (Hugging Face hosts that stopped
  agreeing on a price), `unavailable` keeps the stored value. `cleared` is
  only for a value the source visibly lacks: an unreadable shape throws,
  and the poller refuses a poll that would clear 5 or more stored prices
  and over half of the priced rows the provider lists (`refusesPriceClears`).
  A refused mass clear repeats every poll until the adapter or the bound
  changes, or the stale cards are nulled by hand in D1. Every
  `cachedDocs`/`cachedGoogleDocs` call passes the parser's zod schema as
  `shape` (#752): a stored entry of another shape is a miss reported as
  `ingest_failed` (`providerId: 'docs-cache'`), and a load of another shape
  throws unstored. Raw page text is `DOCS_TEXT`; `ModelInfo` and
  `UnitCardSpec` have shared schemas (`model-info-shape.ts`,
  `unit-card-shape.ts`). A schema that reuses `rateCardSchema` refuses the
  whole page for one bad card. The schema states the shape only: a parse
  whose values change still needs the `DOCS_CACHE_VERSION` bump. Wrap a
  docs load in `tryDocs` (`model-facts.ts`) so its throw marks rows
  `unavailable(...)` and is reported as `docsFailures` instead of failing
  the provider's poll; the listing itself is never wrapped. While a
  provider's docs keep failing, `cache_meta` holds one
  `docs-failing:<providerId>` row saying since when (`docs-failing.ts`); a
  refused mass clear holds a `price-clears-refused:<providerId>` row the
  same way. `GET /v1/status` serves both per provider (`docsFailing`,
  `priceClearsRefused`), the home page marks the row, and neither changes
  `status`. `/v1/status` model counts are live rows only (`counts.deprecated`
  holds the rest), and `completeness` there is the gap-report score:
  `src/lib/completeness.ts` is the one scorer, shared with
  `scripts/gap-report.ts`; the Worker bundles `docs/source-silent/*.md`
  (`source-silent.ts`). The 15-minute cron scores once after the poll
  (`recordCompleteness`, one `cache_meta` row); requests only read it.
  Origin links are not scored: `originLinks` counts rows with `sameAs`
  served, the links `reconcileSameAs` wrote (pinned by
  `origin-link-score.worker.test.ts`). `unresolvedStatedUpstreams` (#755)
  counts live rows that state an upstream whose namespace names a
  catalogued provider and whose link is null. The poll stores it with the
  score (`countUnresolvedStatedUpstreams`); the gap report copies it from
  `/v1/status`. A namespace nobody claims is not counted.
  BytePlus chat, Seedance, and Seedream cards come
  from its public ModelArk pricing doc (`byteplus-pricing.ts`; the console
  pricing view and `arkcli pricing` are login-gated). An id that page
  names nowhere is `cleared` (the "Retiring models" tables left it on
  2026-11-12, #646); one it names but no table prices keeps its card. Seed
  Speech cards come from the voice billing pages
  (`byteplus-speech-pricing.ts`): Seed Audio bills the response's
  `original_duration` and estimates it at the published 120 second
  maximum; `seed-asr` is the "Audio File ASR Fast Mode" rate; TTS 3.0
  (`dola-seed-tts-3.0`) is $20 per million characters (a Chinese
  character counts as two). Seed Audio 1.5
  (`dola-seed-audio-1-5-261128`) is priced from the ModelArk pricing
  markdown (`byteplus-audio-generation.ts`): `usage.duration_ms / 60000`
  times the task rate, with no track-count multiplier. FAL cards come from `extract-fal-pricing.ts`:
  `fal-unit-rate.ts` compiles the common `$X per <unit>` sections with no
  model call, leftovers go to one extract model per distinct Pricing-section
  hash and are copied onto every row sharing it. A card whose one lever is
  usage-bound `megapixels` gets an `estimate` from the row's own
  `image_size` and `num_images` (#760, `fal-megapixel-estimate.ts`): the
  preset sizes and the `ceil(w*h/1024²) × num_images` pattern are read
  from two FAL docs pages on each run, and a page that stops saying so is
  reported and leaves the cards as they are. No estimate when the Pricing
  text also bills inputs or references, and no default for `auto`. A
  usage-bound `minutes` card whose schema has `video_url` and `audio_url`
  with `sync_mode` `cut_off` estimates minutes as the shorter track in
  seconds divided by 60 (#765, `fal-minutes-estimate.ts`), from the
  sentence on sync.so's billing page; other sync modes are not estimated.
  Gemini Omni's `video_output_tokens` is estimated from `duration` and
  `resolution` at the tokens-per-second rates in that model's pricing
  footnote (`gemini-video-estimate.ts`). On that card only, omitted
  `input_tokens` and `output_tokens` default to 0 so a duration-only
  estimate matches the published clip price, and a supplied count still
  wins. A model page that fails, or names no clip for that id, omits the
  card so the stored estimate stays; a failed guide only drops the defaults.
  FAL's
  poll lists `status=deprecated` rows too (#764): still served, so they
  stay rows with `deprecatedAt` set, and the extract prices a deprecated
  row the newest poll listed. Ids no FAL listing names
  (`FAL_UNLISTED_ENDPOINT_IDS`) are looked up by id with no key, since a
  keyed lookup answers them with no metadata. A
  request-bound lever must read its property as the row's input schema
  types and spells it (#766, `fal-lever-shapes.ts`): the extract prompt
  lists each property's type, values and default, a card that disagrees
  is rejected into the repair turn and never copied onto such a row, and
  a stored one is re-extracted though its Pricing text is unchanged. The
  same check (#770) refuses an enum that omits a value the schema lists
  (an unpriced value stays in `values` and out of the table, so pricing
  it refuses), and an enum on a property that takes `{width, height}`:
  that is a `dimensions` input, whose presets and default come from FAL's
  size table and the row's schema (`withSizePresets`), never the model. A priced leftover must
  become a card (one repair turn, same model); a failed one rewinds the
  cursor so the next shard retries it once. The prompt states today's
  date: a promo that has ended is priced at the regular rate the section
  states (none stated: `unverified`, with the promo end, which the check
  verifies is past), and a card that arrives already expired is rejected
  into the repair turn (#552). The model call is TanStack AI
  `chat()` (`@tanstack/ai-anthropic` over `@tanstack/ai-cloudflare`'s `cloudflareBindingFetch`) on the `AI` binding through AI Gateway (`gatewayChat`, Unified
  Billing, gateway id `AI_GATEWAY_ID`, catalog id `anthropic/claude-sonnet-5.5`
  on the wire — `GATEWAY_MODEL_IDS`); `scripts/compare-fal-extract-models.ts`
  scores candidates through the same code with a stand-in binding, and
  `pnpm run fal-extract-smoke --` runs one extract through the REAL
  binding and gateway (Wrangler remote bindings need Node; oven-sh/bun#39247).
  `models.reasoning` (`{ mode, mandatory, efforts? }`; mode is
  adaptive/budget/effort/toggle). `mandatory` has one meaning: `true` the
  source STATES thinking cannot be turned off, `false` it states it can
  (prose, or an off value in the model's OWN schema or level list), `null`
  unstated — a shared schema or a list with no `none` states nothing. A
  `toggle` is never stored with `null`. Full rules on `ModelReasoning` in
  `providers/types.ts`; `reasoningViolation` gates every poll write
  (`keepValidReasoning`: a bad object keeps the prior value and emits
  `ingest_failed`). Older adapters still infer `true` (docs/api-changes.md
  lists them). `models.reasoning` and
  `models.serverTools` (provider tool type ids) come from docs: OpenAI and
  xAI model pages, Gemini model pages + thinking tables, the Anthropic
  Models API + thinking table; Anthropic tools and sampling support
  (`temperature`/`top_p`/`top_k`, `false` where the migration guides say 400) are hand-written tables
  in `anthropic-features.ts` (re-verify on each Claude launch).
- **Stated facts** (`settleStatedFacts` in `poll-models.ts`; contract in
  the `FactAbsence` comment in `providers/types.ts`): `models.capabilities`
  is a yes/no flag map (`src/lib/capabilities.ts`), a boolean map or null
  on every row. Adapters still emit the list of supported flags, plus
  `unsupportedCapabilities` for a stated no; `settleCapabilities` is the one
  place they become the map, and it adds `false` for `exactCapabilities`
  rows from the flags that provider's exact rows list in the same poll. A
  provider's native listing object goes in `providerMetadata`, never in
  `capabilities` (the gate refuses a non-flag value). `models.releasedAt`
  is the provider's own date (`firstSeenAt` still folds it in), kept when
  a listing stops stating it. `knowledgeCutoff` (`YYYY-MM[-DD]`) and
  `openWeights` + `weightsUrl` are null unless the provider states them.
  `models.maker` (#710) is the maker's name as the host's own source
  writes it, never an id prefix; `factSources.maker.path: 'unstated'` is
  a source that lists the id and names none; `path: 'third-party'` is a
  source that says another company makes it and names none (Mistral's
  record tag; `firstParty` false); an unlisted id gets no entry. BytePlus
  reads its model list, then its two release announcement pages
  (`BYTEPLUS_RELEASE_URLS`; a versioned id with a leading `bytedance-`
  is also stored on the catalog id), then `vendor.displayName` on the
  public model-square detail page for an id none of those name
  (`BYTEPLUS_SQUARE_DETAIL`). Seed Speech (`seed-audio-1.0`, `seed-asr`,
  `dola-seed-tts-3.0`) is `unstated` from its voice billing page:
  BytePlus's own product, and that page names no company, so `maker`
  stays null and `firstParty` is true. Seed Audio 1.5
  (`dola-seed-audio-1-5-261128`) takes its maker from the same order;
  the 2026 release announcement names ByteDance. Groq model pages fill `openWeights`
  (`groqPageOpenWeights`). A stored row's first `releasedAt`, `providerMetadata` or `maker`
  is written with no `model.updated`. Migration `0014` is a drizzle custom
  migration that converted the stored lists. A fact the provider's docs do not state can
  still come from a live API check, derivation `probe-verified`, dated
  `verifiedAt`, bound only to the exact model and route observed. Probed
  facts live in D1, never in source (#717): the Worker's own probe cron
  (`PROBE_CRON`, hourly at :07, `src/server/ingest/probe-facts.ts`)
  appends one `probe_observations` row per fact of each request it sent
  (`CHECK_FACTS`; value null when the response stated nothing). Per invocation, under
  `PROBE_REQUEST_BUDGET` (12) and `PROBE_PROVIDER_BUDGET` (4), it first
  confirms a decided but unserved value, then probes a chat row of an
  enabled provider (`chatProbes` in `probes/index.ts`) whose probeable
  fact is empty and unobserved, then re-verifies anything
  `REVERIFY_AFTER_DAYS` (7) old. A value is served only when the two
  newest decided observations, at least `PROBE_RUN_GAP_SECONDS` (one cron
  interval) apart, agree; the poll fills only empty facts from them
  (`loadServedProbeFacts` → `withProbedFacts`). A failed run is reported
  as `ingest_failed` (job `probe`), and so is a failed request
  (`probeFailure`: 401/402/403/429 stop that provider for the run; a
  timeout or 5xx does not). Its row is appended and the check is retried
  on a later firing, last in the plan, never parked for the week. A missing key is a logged skip. Azure (#877) builds its URL from `AZURE_OPENAI_ENDPOINT` (`<endpoint>/openai/v1/chat/completions`, no `api-version`). The wire `model` is a deployment name: `AZURE_OPENAI_DEPLOYMENTS` (`deployment=rawId`) when that value is set, otherwise the data-plane deployments list's `model` field. An item with no `model` is not probed. A missing endpoint skips the same way. The probe sends the `api-key` header, and a 401 is a failure. Azure's `checks` stay empty until a captured 400 is in the probe fixtures. A
  `gateway` entry is never probed. Each provider lists its `checks`: only
  checks a rule reads in its own wording (openai `limits`+`off`, groq
  `limits`+`replay`+`off`, mistral `replay`), so every request is an
  expected 400, never a billed completion. "Probe everything new" means
  every new model of a listed provider. Add a provider in its own PR:
  capture its responses with the dry run below, add a rule and the
  fixture, then list only the checks that decide. Audit with
  `GET /v1/admin/probes/{provider}[?model=]`. A served fact older than 90
  days stays served; `GET /v1/status` counts it on `staleProbes`, from
  the one `cache_meta` row the probe cron stores (`recordStaleProbes`).
  `pnpm run probe -- <provider> <rawId…>` is a read-only local dry run.
  The classifier (`probes/chat-completions.ts`) states `maxOutput`,
  `replayReasoningContent` and `reasoning.mandatory` only from a 400/422
  whose message a rule reads (fixtures of real bodies); a 2xx, auth, 429,
  5xx or unread message records nothing. `reasoning.mandatory` needs the
  provider's `mandatoryRule` opt-in (per-model level list, no other
  reasoning control). The same `off` refusal states `reasoning.efforts`
  (#850): the level list as given, filled on an `effort` row with no
  list (`factSources.efforts`), and planned for such a row unless it
  states `mandatory: false` (it would take `none`, a billed 2xx). No rule writes `contextWindow` yet. No probe
  data is kept as source (#748): an OpenCode Go Gemini row binds
  `models/<id>:generateContent` because the live Go models list states
  `api.generate-content` for that id (`openCodeRouteSpec` drops a
  models.dev id the list no longer names).
- **sameAs links** (issues #199, #719, `src/server/ingest/model-identity.ts`):
  a row links to the row at another provider it is the same model as;
  never a copied fact. A stated link wins: adapters state the upstream
  with `ProviderConfig.upstreamModelIdentity` or per-row `ModelInfo.upstream`
  (llmgateway, vercel, openrouter, azure, perplexity, lovable,
  amazon-bedrock, replicate official rows, google-vertex-anthropic, groq,
  together, novita, huggingface, fireworks from each model's native
  `huggingFaceUrl`, fal from an `endpoint_id` whose first segment is
  not `fal-ai`: `maker/model/…`, #904; `openrouter/router/*` is FAL's
  proxy to the OpenRouter API and states none; not OpenCode, whose AI SDK package column names the
  wire protocol, not the maker). `absent.upstream: 'unavailable'` (a
  failed per-row load) keeps the stored evidence. OpenRouter states a `:variant`
  id's base when both share a `canonical_slug`; the suffix goes in the
  evidence as `variant`. Vercel states a tier row's base by name (#906):
  `openai/gpt-5.5-fast` is "GPT 5.5 (Fast)" beside "GPT 5.5"
  (`vercelTierUpstream`); an id that only ends in `-fast` states nothing.
  A row with stated evidence that resolves to
  nothing is never linked by name. A row with no stated upstream at a
  provider that is not a declared maker may be linked by name (decision
  of 2026-11-21): `originNameKey` (`src/lib/origin-key.ts`, the one
  normaliser) lowercases, drops a provider-id or namespace prefix and
  Bedrock's version, and reads dots as hyphens; it links when every
  candidate (a resolved stated row, or a declared maker's own row,
  `isOwnRow` in `src/server/first-party.ts`) leads to one root and that
  root is a maker's own row, else no link. `factSources.sameAs` is then
  `{ derivation: 'name-inferred', key, candidates }`
  (`models.same_as_inference`). A row whose id is in its host's own
  namespace (`openrouter/auto`, #746) is never linked by name. `models.root_model_id` is the chain's end
  when it is more than one hop away (served as `sameAsRoot`); a loop drops
  the link. `firstParty` is derived on read (`src/server/first-party.ts`)
  from `ProviderConfig.makesOwnModels` (mirrored to
  `providers.makes_own_models`), the links, `maker` and the namespaces:
  `false` on a link or a `maker` naming someone else, `true` only on a
  declared maker's own row (a maker that also hosts other makers' models
  needs the maker source read for the row), else null, even when other
  rows link to it.
  Polls store stated evidence
  (`models.upstream_provider`/`upstream_raw_id`/`upstream_source`), writing
  only what changed. Names gateways use for a provider (`google` → gemini)
  are rows in `provider_model_namespaces`, mirrored from
  `ProviderConfig.modelNamespaces` on each poll by `ensureProviderRow`.
  The match is case-insensitive (`inclusionAI` and `inclusionai` are one
  claim); a spelling that is not a case fold is another row on that provider.
  `reconcileSameAs` runs once per poll run, across all providers, and
  resolves evidence to `same_as_model_id`: exact id, then alias, then
  dots-as-hyphens, each case-insensitive; ambiguous or missing → null;
  then the name tier. Each
  change to the link or its root emits `model.updated`. The catalog serves
  the link, with the evidence as `factSources.sameAs`, only while the
  row's current evidence still names that target. Cloudflare AI Gateway
  states no upstream (no adapter states it until it has its own listing);
  the name tier still applies to its rows like any other provider with no
  stated upstream. Migrations `0012` and `0021` are
  hand-written (in-place `ALTER TABLE`, no rebuild).
- **API** (`src/routes/v1/`): catalog and schema reads (`getDb(env, { replica: true })`,
  ETag/304 and `public, max-age` via `http-cache.ts`), `POST /v1/validate`
  (@cfworker/json-schema), `POST /v1/estimate` (`@modelschemas/rate-card`),
  cursor-paginated `/v1/changes`, subscriptions.
  Errors are always `{ error: { code, message } }` with remediation hints.
- **Spec components from zod**: the RateCard family (`packages/rate-card`)
  and `CompactPricing`, `PricingRange`, `ModelReasoning`, `ChatRequestMap`
  (`src/server/api-schemas.ts`) and `CredentialMethod`, `CredentialSignup`,
  `CredentialRecord`, `CredentialUnrecorded` (`src/server/credentials/schema.ts`) are zod schemas with a `.meta` id; the TS
  types are inferred from them and `openapi.ts` writes every id'd schema
  into `components.schemas`. Change the zod schema, not a hand-written
  component (the rest of `openapi.ts` is still hand-written). A spec change
  to a served row needs the `MODEL_ROW_SHAPE` bump.
- **MCP** (`src/server/mcp.ts`, route `/mcp`): stateless streamable-HTTP
  JSON-RPC wrapping the same service functions.
- **Auth** (`src/lib/auth.ts` factory → lazy runtime instance in
  `src/server/auth.ts`; betterAuth CANNOT construct at module scope in
  workerd): better-auth + agent-auth (capabilities derived from
  `src/server/openapi.ts`, admin ops excluded), api-key fallback, bearer.
  `requireAgent` (`src/server/require-agent.ts`) guards native routes; agent
  JWT jtis are single-use — mint per request. The plugin keeps seen jtis
  in an in-process cache (no `secondaryStorage`), not in D1. Rate limiting
  (`src/server/rate-limit.ts`): KV fixed-window, 60/h anon-IP, 5k/h
  per verified credential. Workers Cache (the `CachedReads` entrypoint in
  `src/worker.ts`) serves catalog and schema GET hits without running the
  worker, so those hits are not counted, with or without `Authorization`
  (the responses are `public`, which is Cloudflare's rule for caching an
  authenticated request). Only misses are counted.
- **Webhooks** (`src/server/webhooks.ts`): checkpointed fan-out of `changes`
  to subscriptions, HMAC-SHA256-signed delivery, exponential backoff,
  auto-pause after 8 failures; drained by the 15-min cron. Destination URLs
  are SSRF-guarded (public https only, no redirects).
- **DB** (`src/db/schema.ts`): better-auth tables + providers/provider_model_namespaces/models/
  endpoints/schema_versions/changes + cache_meta/subscriptions/
  webhook_deliveries. Epoch-second integers for our tables; ids are slugs
  (`provider/path` for endpoints, `provider-rawid-slug` for models).
- **Workspace packages**: `packages/client` (`@modelschemas/client`,
  generated + hand-written auth entry), `packages/codegen`,
  `packages/vite`, `packages/cli` (`modelschemas` bin:
  login/whoami/models/schema/validate/estimate/changes/subscribe),
  `packages/rate-card` (`@modelschemas/rate-card`: pricing schema +
  evaluator + OpenRouter listing compiler; no Workers deps). Its
  `./evaluator` entry (`evaluateCard`) imports no package. Every public
  package's npm tarball is `pnpm run build` output (`dist/` JS + .d.ts);
  `npm-pack` lifts `publishConfig` onto the packed manifest. The CLI
  `bin` is `dist/index.js`. MAJOR.MINOR equals
  `RATE_CARD_LANGUAGE` (`card.ts`). The shared estimate cases
  (`packages/rate-card/src/fixtures/estimate-cases.ts`) run through the package, the packed
  tarball and `POST /v1/estimate`.
- **Path aliases**: `#/*` and `@/*` → `./src/*`; `.ts` import extensions
  allowed. `src/routeTree.gen.ts` is generated by the DEV SERVER (the pinned
  `tsr` CLI emits an old format) — never edit by hand; boot `pnpm run dev`
  after adding routes, then typecheck. No tests under `src/routes/` (the
  router treats them as routes; a `.claude` hook blocks them) — test the
  `src/server`/`src/lib` code the route calls.
- **Env**: `.env.local` holds `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`
  (http://localhost:3100 — JWT audiences are origin-bound), `ADMIN_KEY`,
  optional provider keys (`pnpm run secrets:pull` from Source
  `development`). A new provider key is `src secret set NAME --env
  development` and `--env production`, plus its name in
  `.source/workflows/deploy.ts`. Production Worker secrets reach the
  Worker through `syncWorkerSecrets()` on that deploy. README has the
  full production-setup + runbook.

Credential records (#837) live in `src/server/credentials/records/<id>.ts`,
one file per provider, and are served at
`GET /v1/providers/{p}/credentials` (MCP `get_provider_credentials`).
A known provider with no file is `{ recorded: false }`. `signup` replaces
`signupUrl` (#897): how the account is created, or null when the source
says nothing. `staleCredentials` on `/v1/status` counts methods and that
signup when `verifiedAt` is older than 90 days and does not change
`status`. Human-only gates, including email verification and accepting
the terms, are handed back to the person.

API map: `GET /v1` (index) · `/v1/status` · `/v1/providers[/{p}[/models|/credentials]]` ·
`/v1/models[?activity,provider,capability,q,pricing]` · `/v1/models/{p}/{id}` ·
`/v1/schemas/{p}[/{activity}[/{endpointId}?kind,version]]` ·
`POST /v1/validate` · `POST /v1/estimate` · `/v1/changes` · `POST /v1/agents/register-key` ·
`/v1/agents/me` · `/v1/subscriptions` · `POST /v1/admin/sync/{p}` · `POST /v1/admin/extract/fal` ·
`/v1/admin/export` · `/openapi.json` · `/llms.txt` · `/skill` · `/docs` · `/mcp` ·
`/.well-known/agent-configuration`.
