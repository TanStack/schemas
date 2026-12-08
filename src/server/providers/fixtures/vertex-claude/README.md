# Vertex Claude native fixtures

Captured 2026-10-09 from Google:

- `sonnet-4-6.html.txt`: native article (style tags omitted) from https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/partner-models/claude/sonnet-4-6
- `global-pricing.html.txt`: native Global tab button and Claude price table, with a minimal containing panel tag preserving its native tab id, from https://cloud.google.com/gemini-enterprise-agent-platform/generative-ai/pricing (since 2026-10-28 the Claude table is served at https://cloud.google.com/model-garden/partner-models/pricing with the same markup)
- `use-claude.html.txt` (captured 2026-11-21): native article (style tags omitted) from https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/partner-models/claude/use-claude, whose "HTTP method and URL" states the `:rawPredict` route
- `catalog.html.txt` (captured 2026-12-08): native article (style tags omitted) from https://docs.cloud.google.com/gemini/platform/models/partner-models/claude. The old catalog URL 301s here, and the model cards are linked under `/gemini/platform/models/` (#865)

Facts, identifiers and prices are provider text; production fetches live documentation.
