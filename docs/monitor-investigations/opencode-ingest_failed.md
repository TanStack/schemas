# opencode / ingest_failed: GPT-Transcribe has an endpoint but no price row

Status: **not fixed, needs the upstream page.** The monitor job could not
fetch the source (its network blocks raw.githubusercontent.com, github.com,
cdn.jsdelivr.net, opencode.ai and models.dev), so neither a parser change
nor a residual could be backed by the exact upstream text.

## Where it throws

`parseOpenCodePricing` (`src/server/providers/opencode-pricing.ts`) takes
the model set from the page's `## Endpoints` table and requires every name
to appear in one of: `## Pricing` (tokens), `### Image pricing`,
`### Embedding pricing`, `### Video pricing`, or an unverified image row.
GPT-Transcribe has an Endpoints row and none of those.

## Impact

The load is wrapped in `tryDocs` (`adapters/opencode.ts`), so the poll marks
pricing `unavailable` and keeps every stored OpenCode card. Nothing is
cleared. The failure repeats on every poll until this is resolved.

## Next step (needs network)

Fetch
https://raw.githubusercontent.com/anomalyco/opencode/dev/services/site/src/docs/content/console/models.mdx
and find the GPT-Transcribe row.

- If the page prices it in a new table (for example an audio or
  transcription table, per minute): add that table to
  `parseOpenCodePricing` fail-closed, the way Video pricing is handled
  (header check, unreadable-row throw, priced-twice check, and a
  `minutes`/`seconds` usage lever with no default), and add a test with
  the exact upstream table text.
- If the page states no price for it: add an entry to
  `docs/monitor-residuals/opencode-ingest_failed.json` with
  `errorIncludes: "GPT-Transcribe has an endpoint but no price row"`,
  and delete this note.

## Recurrences

- 2026-12-18 16:07–22:04 UTC: 30 failures over 25 polls, same error
  text (no `unread Pricing subsections` suffix, because production still
  runs `main` without this branch). The fix job again could not reach the
  page (egress to raw.githubusercontent.com, github.com, api.github.com,
  opencode.ai and cdn.jsdelivr.net blocked). No residual was added: whether
  the cause is upstream is still unknown.
