import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  dashscopeCompatCovers,
  parseDashscopeCompat,
  parseDashscopeCompatScope,
} from './dashscope-compat.ts'

/**
 * Request-parameter rows from
 * compatibility-of-openai-with-dashscope.md, checked 2026-10-08.
 * top_p says "keeps only the smallest set" and is not model-restricted.
 * The Supported models line is the page's own compat scope.
 */
const COMPAT_FIXTURE = `
Supported models: Qwen large language models (commercial and open-source editions), Qwen-VL, Qwen-Coder, Qwen-Omni, Qwen-Math, DeepSeek, Kimi, GLM, MiniMax.
Qwen-Audio does not support the OpenAI compatible protocol.

## Request parameters

The request parameters are aligned with the OpenAI interface.

<table><tbody>
<tr><td><p>model</p></td><td><p>string</p></td><td><p>-</p></td><td><p>The model to use.</p></td></tr>
<tr><td><p>messages</p></td><td><p>array</p></td><td><p>-</p></td><td><p>Valid roles: system, user, assistant. Only messages[0] supports the system role.</p></td></tr>
<tr><td><p>top_p</p></td><td><p>float</p></td><td><p>-</p></td><td><p>For example, a value of 0.8 keeps only the smallest set of tokens whose cumulative probability is at least 0.8.</p></td></tr>
<tr><td><p>temperature</p></td><td><p>float</p></td><td><p>-</p></td><td><p>Controls the randomness and diversity of model responses.</p></td></tr>
<tr><td><p>presence_penalty</p></td><td><p>float</p></td><td><p>-</p></td><td><p>Supported only on Qwen commercial models and open-source models qwen1.5 and later.</p></td></tr>
<tr><td><p>n</p></td><td><p>integer</p></td><td><p>-</p></td><td><p>Currently supported only on qwen-plus.</p></td></tr>
<tr><td><p>max_tokens</p></td><td><p>integer</p></td><td><p>-</p></td><td><p>The maximum number of tokens the model can generate.</p></td></tr>
<tr><td><p>seed</p></td><td><p>integer</p></td><td><p>-</p></td><td><p>The random seed for generation.</p></td></tr>
<tr><td><p>stop</p></td><td><p>string or array</p></td><td><p>-</p></td><td><p>Controls precise stopping of content generation.</p></td></tr>
<tr><td><p>tools</p></td><td><p>array</p></td><td><p>-</p></td><td><p>Currently supported models: qwen-turbo, qwen-plus, and qwen-max.</p></td></tr>
</tbody></table>

## Response parameters
`

describe('parseDashscopeCompat', () => {
  it('maps unrestricted request parameters and leaves developer off', async () => {
    const facts = await parseDashscopeCompat(COMPAT_FIXTURE)
    expect(facts.flags).toEqual([
      'top_p',
      'temperature',
      'max_tokens',
      'seed',
      'stop',
    ])
    expect(facts.requestMap).toEqual({
      thinking: null,
      maxTokensField: 'max_tokens',
      developerRole: false,
      replayReasoningContent: null,
      store: null,
      strictTools: null,
      sessionAffinity: null,
      cacheControl: null,
      toolStream: null,
      reasoningEffort: null,
    })
    expect(facts.sourceHash).toMatch(/^[0-9a-f]{64}$/)
    expect(facts.scope).toEqual({
      qwenLlm: true,
      qwenKinds: ['vl', 'coder', 'omni', 'math'],
      families: ['deepseek', 'kimi', 'glm', 'minimax'],
      deny: ['audio'],
    })
    const scope = parseDashscopeCompatScope(COMPAT_FIXTURE)
    for (const id of [
      'qwen-plus',
      'qwen3-omni-flash',
      'deepseek-v4.1-flash',
      'glm-5',
      'kimi-k2',
      'minimax-m2',
    ]) {
      expect(dashscopeCompatCovers(id, scope)).toBe(true)
    }
    expect(dashscopeCompatCovers('decision-model-preview', scope)).toBe(false)
    expect(dashscopeCompatCovers('qwen-audio-turbo', scope)).toBe(false)
    expect(dashscopeCompatCovers('qwen2-audio-instruct', scope)).toBe(false)
  })

  it('reads the live page, whose request heading is Input Parameter Configuration', async () => {
    // compatibility-of-openai-with-dashscope.md, fetched 2026-12-08.
    const live = readFileSync(
      new URL(
        './fixtures/dashscope/compatibility-of-openai-with-dashscope.md.txt',
        import.meta.url,
      ),
      'utf8',
    )
    expect(live).toContain('### Input Parameter Configuration')
    expect(live).toContain('<td style={{ verticalAlign: "top" }}>')
    const facts = await parseDashscopeCompat(live)
    expect(facts.flags).toEqual([
      'top_p',
      'temperature',
      'max_tokens',
      'seed',
      'stop',
    ])
    expect(facts.requestMap.maxTokensField).toBe('max_tokens')
    expect(facts.requestMap.developerRole).toBe(false)
    expect(facts.scope).toEqual({
      qwenLlm: true,
      qwenKinds: ['vl', 'coder', 'omni'],
      families: ['deepseek', 'kimi', 'glm', 'minimax'],
      deny: [],
    })
    expect(dashscopeCompatCovers('qwen-audio-turbo', facts.scope)).toBe(false)
    expect(dashscopeCompatCovers('qwen2-audio-instruct', facts.scope)).toBe(
      false,
    )
    expect(dashscopeCompatCovers('qwen-plus', facts.scope)).toBe(true)
  })

  it('covers qwen-audio only when the supported list names Qwen-Audio', () => {
    const unnamed = parseDashscopeCompatScope(
      'Supported models: Qwen large language models (commercial and open-source versions), Qwen-VL.',
    )
    expect(unnamed.qwenKinds).not.toContain('audio')
    expect(unnamed.deny).toEqual([])
    expect(dashscopeCompatCovers('qwen-audio-turbo', unnamed)).toBe(false)
    expect(dashscopeCompatCovers('qwen2-audio-instruct', unnamed)).toBe(false)
    expect(dashscopeCompatCovers('qwen-plus', unnamed)).toBe(true)
    const named = parseDashscopeCompatScope(
      'Supported models: Qwen large language models, Qwen-Audio, Qwen-VL.',
    )
    expect(named.qwenKinds).toContain('audio')
    expect(dashscopeCompatCovers('qwen-audio-turbo', named)).toBe(true)
    expect(dashscopeCompatCovers('qwen2-audio-instruct', named)).toBe(true)
  })

  it('throws when the request table is missing', async () => {
    await expect(parseDashscopeCompat('# no table')).rejects.toThrow(
      /parsed 0 request parameters|no request-parameter section/,
    )
  })

  it('reads the same facts from the rendered page', async () => {
    const page = `<!DOCTYPE html><html><head><title>Call Qwen models via OpenAI API</title></head><body>
<h1 class="page-title">Alibaba Cloud Model Studio:Call Qwen models via OpenAI API</h1>
<article class="product-description markdown-body">${COMPAT_FIXTURE.replace(
      /^## (.+)$/gm,
      '<h3 id="x">$1 <span id="y"></span></h3>',
    )
      .split('\n\n')
      .map((block) => (block.startsWith('<') ? block : `<p>${block}</p>`))
      .join('')}</article></body></html>`
    const fromPage = await parseDashscopeCompat(page)
    const fromMarkdown = await parseDashscopeCompat(COMPAT_FIXTURE)
    expect(fromPage.flags).toEqual(fromMarkdown.flags)
    expect(fromPage.requestMap).toEqual(fromMarkdown.requestMap)
    expect(fromPage.scope).toEqual(fromMarkdown.scope)
  })

  it('names an HTML page as HTML, with its title', async () => {
    await expect(
      parseDashscopeCompat(
        '<!DOCTYPE html><html><head><title>Just a moment</title></head></html>',
      ),
    ).rejects.toThrow(/response is HTML, not markdown \(title: Just a moment\)/)
  })
})
