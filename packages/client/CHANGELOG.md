# @modelschemas/client

## 0.2.8

### Patch Changes

- 8a0f1d2: `GET /v1/providers/{provider}/credentials` replaces `signupUrl` with `signup` (`CredentialSignup` or null): how an agent creates the account. `staleCredentials` counts a stale signup the same way as a method. See docs/api-changes.md.

## 0.2.7

### Patch Changes

- f5236af: Point `repository` and `bugs` at `TanStack/schemas`, the repo's new name. npm provenance checks `repository.url` against the publishing repo.

## 0.2.6

### Patch Changes

- 2527211: A rate-card `count` input treats one object as 1 and null as 0, so an xAI image edit can count `image` or `images`. Grok Imagine cards add the models-page per-input-image fee, and `quality: auto` bills medium when source images are present.
- 5b6c34a: `GET /v1/providers/{provider}/credentials` records how an agent obtains that provider's API key. A known provider with no record returns `recorded: false`. `GET /v1/status` adds optional `staleCredentials` when a method is older than 90 days.

## 0.2.5

### Patch Changes

- 751d289: `Model` gains `aliasOf`: the `rawId` of the row at the same provider an alias resolves to, as the provider states it. `ModelFactSources` gains `aliases` and `aliasOf`.
- be10dfc: `Model.maker` docs: BytePlus also reads `vendor.displayName` on its public model-square page when the model list and the release announcements name no maker.
- 254279b: `completeness` on `GET /v1/status` scores every live model, not only chat. `chat` is replaced by `rows`, and the entry gains `activities` (score per activity, plus `unclassified`) and `originLink` (`{ have, need }`). See docs/api-changes.md.
- af32bd8: `Model` gains `sameAsRoot`, the row its `sameAs` chain ends at, and `firstParty`, whether the provider is the maker of the model. `ModelFactSources` gains `firstParty` (`FirstPartySource`). `FactSource` gains `derivation: 'name-inferred'` with `key` and `candidates` for a `sameAs` drawn from a matching id, and `variant` for a stated variant id (OpenRouter's `:batch`).
- b950d9d: `Model.maker` docs: `factSources.maker.path` can be `third-party` (maker null, another company's model the host does not name; `firstParty` is false), and BytePlus makers also come from its release announcements.
- 16ddb12: `Model` gains `maker`: who made the model, as its provider names it (Groq `owned_by`, the BytePlus model list's Provider column, Mistral's "third-party ... model from X", the Gemma 4 card's Authors line). `ModelFactSources` gains `maker`.
- 48fd4eb: `Activity` gains `decision`: typed-question models served over `POST /v1/systemone`. The first provider with them is Ollaya (`GET /v1/openapi/ollaya`).
- 69375ee: `trainsOnRequestData` and `provenance.derivation` descriptions no longer mention hand-written probe records: none is left (#748).
- 044efb3: OpenCode Go `trainsOnRequestData` is the models list `go.training` boolean. The Go docs privacy table now states retention only, and a retention period is not a no.
- d92f37c: `completeness` on `GET /v1/status` no longer scores origin links: `originLink` (`{ have, need }`) is replaced by `originLinks`, the number of live models with `sameAs` set, which is not part of `score`. See docs/api-changes.md.
- 0b49e0a: `Activity` gains `search`: web search endpoints that take no model. The first is Perplexity's `POST /search` (`GET /v1/openapi/perplexity`).
- a1a8a23: Install instructions use pnpm. The OpenAPI document tells maintainers to re-run probes with `pnpm run probe`.
- c9a50a4: `ModelFactSources` gains `reasoningMandatory`: the source of `reasoning.mandatory` when a `probe-verified` record filled it. `maxOutput`, `contextWindow` and `requestMapFields.replayReasoningContent` can now carry a `probe-verified` source with `verifiedAt` too.
- b0869a7: Adds `listProbeObservations` (`GET /v1/admin/probes/{provider}`, admin only, read-only): the Worker's live probe observations with their evidence and whether each is served. The `staleProbes` and schema `probe-verified` descriptions now say probed facts are re-verified by the Worker, not by a committed record.
- 4a0301c: `Model` gains `schemaEndpointIds`: every route the model runs on, `schemaEndpointId` first. ElevenLabs `eleven_v3` names the text-to-dialogue routes after its text-to-speech route.
- 13ddb28: Document that a null `serverTools` can carry a source-silent `factSources.serverTools` entry when the provider page that states tools for the model names none.
- 3f2e6ad: `completeness` on `GET /v1/status` gains `unresolvedStatedUpstreams`: live models that state an upstream whose namespace names a catalogued provider and whose link is null. Not part of `score`. See docs/api-changes.md.
- 80d7daf: Add `world` to the activity enum for World Labs Marble world generation.

## 0.2.4

### Patch Changes

- f0d8773: Cite the OpenCode Go console page that replaced `/docs/go/` in the generated client descriptions.

## 0.2.3

### Patch Changes

- 57f76fc: `GET /v1/openapi/{provider}` no longer caps a provider-grained document at 40 paths (#560). ElevenLabs is served again, and the whole `music-generation` tag is classified.
- 64fba2b: `GET /v1/openapi/fal` with no selector is one queue document: `POST /{endpoint_id}` and `GET /{endpoint_id}/requests/{request_id}`, with every live model in the `endpoint_id` enum and untyped bodies. `?activity=` narrows the enum and inlines each model's own body schema. Adds `GET /v1/providers/{provider}`: one provider's status, counts, and live model counts per activity.

## 0.2.2

### Patch Changes

- efd04aa: The OpenAPI `RateCard` schemas are now written from the rate-card zod schema (named `RateCard`, `RateCardInput`, `RateCardExpr`, `RateCardTable`, `RateCardPrice`, …), so the client's generated `RateCard` has typed `price` and `tables` and `getModel`'s `pricing` goes to `evaluateCard` after `'price' in pricing`, with no cast. The generated `RateCardInput` is now a union by `kind`, and `RateCardSource`/`RateCardExample` gain descriptions. `rateCardSchema` carries `.meta` ids; validation is unchanged.

  `CompactPricing`, `PricingRange`, `ModelReasoning` and `ChatRequestMap` are written from the same zod schemas the server builds them with. `ChatRequestMap.thinking.off` is now typed as an object or null (it was `unknown`); `ModelReasoning` and `PriceBounds` are named types. No served value changes, but the spec now closes these components and the rest of the RateCard family to extra fields (`additionalProperties: false`), as zod writes it for an output schema; a validator built from the spec rejects a field the server adds later.

- 653ed60: `Model` gains `requiredRequestHeaders` and `trainsOnRequestData`, and `FactSource` gains `verifiedAt` for a probe-verified fact. `GET /v1/status` gains `staleProbes`.
- 667b1d7: OpenCode Go required headers are the client-supplied half of the provider connect profile. `trainsOnRequestData` is true when that model's Go privacy row says Yes.
- 1780348: Format the generated client with oxfmt. No API change.
- 0dbb5aa: Vercel rows whose price varies by route store a `pricingRange` (#451).
  Each route is a Vercel `provider_name` with its compiled card inline, not
  a catalog row. `estimateCost` prices those inline cards and names min and
  max by provider. Endpoints with `status` other than 0 are omitted and
  named on `factSources.pricingRange`. Model row shape is v4.

## 0.2.1

### Patch Changes

- 589f284: Publish built JavaScript. Each package ships `dist/*.js` and `dist/*.d.ts`.
  `exports` and `main` point at `dist/`, and the CLI bin is the built file
  with a Node shebang. Plain Node can import the libraries and run
  `modelschemas --help` with no TypeScript loader.
- bcbe8d0: Estimate one price per value of a missing choice input (#450).
  `estimateCost` now returns
  `EstimateResult | EstimateRangeResult | EstimateByInputResult`: when the
  call omits exactly one required enum or boolean input with no default
  (BytePlus `pricing_period`), `{ currency, byInput: { input, values } }`
  holds one result per allowed value. `RateCardError` gains `input`, the
  card input the caller did not supply, on `bad-input` "required" and
  `estimate-unavailable`.
- 3153d38: `Model` gains `deprecation` (the provider's deprecations page entry: `deprecatedAt`, `retiresAt`, `replacedBy`, `sourceUrl`), and the change feed gains `model.deprecated`.
- bb2ae17: Type the model row. `listModels`, `listProviderModels`, `getModel` and the
  admin export now return typed rows (`Model`, `ModelList`,
  `ProviderModelList`, `ModelDetail`, `ExportModel`) instead of
  `{ [key: string]: unknown }`: every field is required except `factSources`
  (omitted with `provenance=0`), with `modalities`, `factSources`, `_links`
  and detail `discrepancies` spelled out. Adds the `catalog.shape_changed`
  change type: the feed announces each new row shape version.
- b530d22: Regenerate with `@hey-api/openapi-ts` 0.99.0. SDK functions now declare their return types (`RequestResult<…>`). The generated default `client` defaults to `baseUrl: '/'`; `createModelschemasClient({ baseUrl })` is unchanged.
- 589f284: **Breaking:** `rateCardSchema` moved from the `@modelschemas/rate-card`
  root to `@modelschemas/rate-card/schema`. The root no longer needs `zod`;
  install it only to import `./schema`.

  **Breaking:** the CLI, codegen, and vite declare `engines.node >= 22.18.0`.
  The CLI needs `import.meta.main`; on Node 20 it exited without running.

  client, codegen, and vite are `sideEffects: false`, and every package
  exports `./package.json`.

- 7210a10: Price ranges for routed model ids (#406). Model rows gain `pricingRange`
  (`PricingRange | null`) and `factSources.pricingRange`: a routed id whose
  routes bill different prices has `pricing: null` and a min/max per million
  over its routes' published cards, each route named by its own row. It is a
  bound, never the billed price. `estimateCost` now returns
  `EstimateResult | EstimateRangeResult`: on such a row,
  `{ currency, min, max, routes }`, with `min` and `max` naming their route.
