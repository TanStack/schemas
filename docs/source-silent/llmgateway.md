# llmgateway source silence

`GET /v1/models` states `context_length` on a route. These rows omit it on the model and on every route, and the docs describe context as a per-deployment field of that same list (#875).

- `llmgateway/auto`: contextWindow — the models list omits `context_length` for this router and its only route, https://api.llmgateway.io/v1/models, checked 2026-12-09
- `llmgateway/custom`: contextWindow — the models list omits `context_length` for this router and its only route, https://api.llmgateway.io/v1/models, checked 2026-12-09
- `llmgateway/smart`: contextWindow — the models list omits `context_length` for this router and its only route, https://api.llmgateway.io/v1/models, checked 2026-12-09
- `llmgateway/gpt-live-transcribe`: contextWindow — the models list omits `context_length` for this id and both of its routes, https://api.llmgateway.io/v1/models, checked 2026-12-09
- `llmgateway/openai/gpt-live-transcribe`: contextWindow — the openai route omits `context_length`, https://api.llmgateway.io/v1/models, checked 2026-12-09
- `llmgateway/azure/gpt-live-transcribe`: contextWindow — the azure route omits `context_length`, https://api.llmgateway.io/v1/models, checked 2026-12-09
- `llmgateway/gpt-transcribe`: contextWindow — the models list omits `context_length` for this id and both of its routes, https://api.llmgateway.io/v1/models, checked 2026-12-09
- `llmgateway/openai/gpt-transcribe`: contextWindow — the openai route omits `context_length`, https://api.llmgateway.io/v1/models, checked 2026-12-09
- `llmgateway/azure/gpt-transcribe`: contextWindow — the azure route omits `context_length`, https://api.llmgateway.io/v1/models, checked 2026-12-09
- `llmgateway/grok-voice-3-0`: contextWindow — the models list omits `context_length` for this id and its route, https://api.llmgateway.io/v1/models, checked 2026-12-09
- `llmgateway/xai/grok-voice-3-0`: contextWindow — the xai route omits `context_length`, https://api.llmgateway.io/v1/models, checked 2026-12-09
- `llmgateway/scribe-v3-live`: contextWindow — the models list omits `context_length` for this id and its route, https://api.llmgateway.io/v1/models, checked 2026-12-09
- `llmgateway/elevenlabs/scribe-v3-live`: contextWindow — the elevenlabs route omits `context_length`, https://api.llmgateway.io/v1/models, checked 2026-12-09
