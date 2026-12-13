import { blankRequestMap } from '../request-map.ts'
import type { ChatRequestMap } from '../request-map.ts'
import { reasoningViolation } from '../types.ts'
import type { FactSource, ModelInfo } from '../types.ts'
import { AZURE_CHAT_PATH } from './azure.ts'
import type { ChatCompletionsProbe } from './chat-completions.ts'
import type { ServedProbeFact } from './types.ts'

/**
 * Secret name assumed for the LLM Gateway key (not final). The probe reads
 * it from here only; llmgateway stays a disabled gateway either way.
 */
export const LLMGATEWAY_KEY_SECRET = 'LLMGATEWAY_API_KEY'

/**
 * Providers on the generic `chat/completions` probe (issue #717). `url` is
 * the adapter's API server plus the chat route its rows bind
 * (`generationEndpointId`); the probe applies only to rows bound to
 * exactly `route`. Set `mandatoryRule` only for a provider whose
 * `reasoning_effort` level list is per model and is the model's only
 * reasoning control. A missing key is a logged skip.
 *
 * `checks` lists only the checks a rule reads in that provider's own
 * wording (a captured fixture shows it), so every request is an expected
 * 400. "Probe everything new" means every new model of a provider listed
 * here. To add a provider: capture its responses with the read-only
 * `pnpm run probe -- <provider> <rawId>` (add its entry first with the
 * checks to try), add a rule to `classifyProbeResponse` and the body to
 * `fixtures/probe-responses.json`, then list only the checks that decide.
 * Never list a check its provider answers with a 2xx: that is a billed
 * completion no rule can read.
 *
 * Azure (#877) has no fixed host. `endpointEnv` is the resource base
 * and the request URL is that origin plus `chatPath` (the v1 route,
 * no `api-version`). The wire `model` is a deployment name, never the
 * catalog id. `deploymentsEnv` (`deployment=rawId` pairs) is the map
 * when set; otherwise the data-plane deployments list's `model` field.
 * An item that states no `model` is not probed. Requests send the
 * `api-key` header; a 401 is a failure. A missing key or
 * endpoint is a logged skip. `checks` stays empty until a captured 400
 * is in `fixtures/probe-responses.json`: the dry run tries `limits`,
 * `replay` and `off` while the list is empty, and the cron sends none.
 *
 * Not here: providers whose captured responses no rule reads yet (the
 * fixtures show Fireworks, Together and xAI answer `limits` with a 200),
 * perplexity (rows bind `v1/agent`). Gateways and
 * resellers are not listed; llmgateway is listed only to name its secret
 * and stays off as a `gateway`.
 */
export const chatProbes: Array<ChatCompletionsProbe> = [
  {
    provider: 'openai',
    url: 'https://api.openai.com/v1/chat/completions',
    route: 'chat/completions',
    keyEnv: 'OPENAI_API_KEY',
    // "'reasoning_effort' does not support 'none' with this model.
    // Supported values are: …" is OpenAI's own per-model list.
    mandatoryRule: 'openai',
    // `replay` is a 200 on OpenAI (fixture openai-replay-gpt-4o-mini).
    checks: ['limits', 'off'],
    tokensParam: 'max_completion_tokens',
  },
  {
    provider: 'groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    route: 'openai/v1/chat/completions',
    keyEnv: 'GROQ_API_KEY',
    // Groq's level list is per model (qwen3 takes `none`, gpt-oss does
    // not), and `reasoning_effort` is the gpt-oss models' only control.
    mandatoryRule: 'groq',
    checks: ['limits', 'replay', 'off'],
  },
  {
    provider: 'mistral',
    url: 'https://api.mistral.ai/v1/chat/completions',
    route: 'v1/chat/completions',
    keyEnv: 'MISTRAL_API_KEY',
    // `limits` is a 200 on Mistral (fixture mistral-limits-codestral-2508);
    // `replay` is a pydantic 422 the replay rule reads.
    checks: ['replay'],
  },
  {
    provider: 'llmgateway',
    url: 'https://api.llmgateway.io/v1/chat/completions',
    route: 'v1/chat/completions',
    keyEnv: LLMGATEWAY_KEY_SECRET,
    // No captured response shows a 400 in LLM Gateway's own wording rather
    // than one forwarded from the upstream; until one does, it stays off.
    gateway: true,
    checks: [],
  },
  {
    provider: 'azure',
    // Public template. The resource name is not part of a served fact.
    url: `https://{resource}.openai.azure.com${AZURE_CHAT_PATH}`,
    endpointEnv: 'AZURE_OPENAI_ENDPOINT',
    chatPath: AZURE_CHAT_PATH,
    route: 'chat/completions',
    keyEnv: 'AZURE_OPENAI_API_KEY',
    // Resource-key auth. Bearer is an Entra token, which this probe does not hold.
    keyHeader: 'api-key',
    deploymentsEnv: 'AZURE_OPENAI_DEPLOYMENTS',
    deploymentList: true,
    // The v1 document caps output with this field, as OpenAI does.
    tokensParam: 'max_completion_tokens',
    checks: [],
  },
]

export function chatProbeFor(provider: string): ChatCompletionsProbe | null {
  return chatProbes.find((probe) => probe.provider === provider) ?? null
}

function probedSource(fact: ServedProbeFact): FactSource {
  return {
    derivation: 'probe-verified',
    verifiedAt: fact.verifiedAt,
    sourceUrl: fact.sourceUrl,
  }
}

/**
 * Fills a row's empty facts from served probe facts naming this exact
 * model and the route the row binds. A stated value is never replaced: a
 * probe fills a gap. `requestMap` is the map the row would store.
 */
export function withProbedFacts(
  info: ModelInfo,
  provider: string,
  route: string | null,
  requestMap: ChatRequestMap | null,
  served: Array<ServedProbeFact>,
): ModelInfo {
  const mine = served.filter(
    (fact) =>
      fact.provider === provider &&
      fact.model === info.rawId &&
      fact.route === route,
  )
  if (mine.length === 0) return info
  const next: ModelInfo = { ...info, factSources: { ...info.factSources } }
  const sources = next.factSources!
  for (const record of mine) {
    const { fact, value } = record
    if (fact === 'maxOutput' || fact === 'contextWindow') {
      if (typeof value !== 'number' || next[fact] != null) continue
      if (next.absent?.[fact]) continue
      next[fact] = value
      sources[fact] = probedSource(record)
    } else if (fact === 'replayReasoningContent') {
      const map = requestMap ?? blankRequestMap({})
      if (typeof value !== 'boolean' || map.replayReasoningContent !== null) {
        continue
      }
      next.requestMap = { ...map, replayReasoningContent: value }
      sources.requestMapFields = {
        ...sources.requestMapFields,
        replayReasoningContent: probedSource(record),
      }
    } else if (fact === 'reasoning.efforts') {
      // The level list the refusal gave, only where the row has none.
      const reasoning = next.reasoning
      if (!Array.isArray(value) || reasoning?.mode !== 'effort') continue
      if (reasoning.efforts?.length) continue
      const filled = { ...reasoning, efforts: value }
      if (reasoningViolation(filled)) continue
      next.reasoning = filled
      sources.efforts = probedSource(record)
    } else {
      // A refused `reasoning_effort: none` speaks only to an effort row.
      const reasoning = next.reasoning
      if (value !== true || reasoning?.mode !== 'effort') continue
      if (reasoning.mandatory !== null) continue
      const filled = { ...reasoning, mandatory: true }
      if (reasoningViolation(filled)) continue
      next.reasoning = filled
      sources.reasoningMandatory = probedSource(record)
    }
  }
  return next
}
