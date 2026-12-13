import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { dashscopeCompatCovers } from './dashscope-compat.ts'
import {
  dashscopeCnPageNames,
  dashscopeFamilyMatches,
  parseDashscopeCnSupplierRoute,
  parseDashscopeCnCompat,
  parseDashscopeCnDeepResearch,
  parseDashscopeCnRealtime,
} from './dashscope-cn-compat.ts'

// help.aliyun.com/zh/model-studio/*.md, captured 2026-11-21. realtime.md
// and qwen-deep-research.md are trimmed to their opening sections.
const fixture = (name: string) =>
  readFileSync(
    new URL(`./fixtures/dashscope-cn/${name}`, import.meta.url),
    'utf8',
  )
const page = fixture('compatibility-of-openai-with-dashscope.md.txt')

describe('parseDashscopeCnCompat (issue #716)', () => {
  it('reads the Beijing chat endpoint and the supported models line', () => {
    expect(parseDashscopeCnCompat(page)).toEqual({
      route: 'compatible-mode/v1/chat/completions',
      scope: {
        qwenLlm: true,
        qwenKinds: ['vl', 'coder', 'omni', 'math'],
        families: ['deepseek', 'kimi', 'glm', 'minimax'],
        deny: ['audio'],
        thirdParty: ['deepseek', 'kimi', 'minimax'],
      },
    })
  })
  it('covers a supplier-namespaced id only for a family with a third-party supplier', () => {
    const { scope } = parseDashscopeCnCompat(page)
    expect(dashscopeCompatCovers('siliconflow/deepseek-v3.2', scope)).toBe(true)
    expect(dashscopeCompatCovers('vanchin/deepseek-v4-pro', scope)).toBe(true)
    // GLM is 阿里云直供 only; StepFun is not on the line.
    expect(dashscopeCompatCovers('ZHIPU/GLM-5.3', scope)).toBe(false)
    expect(dashscopeCompatCovers('stepfun/step-5', scope)).toBe(false)
  })
  it('throws when the Beijing endpoint is gone', () => {
    expect(() =>
      parseDashscopeCnCompat(page.replaceAll('北京：POST', '北京：GET')),
    ).toThrow(/Beijing chat endpoint/)
  })
  it('reads the families realtime.md and qwen-deep-research.md put on another protocol', () => {
    const realtime = fixture('realtime.md.txt')
    const deep = fixture('qwen-deep-research.md.txt')
    expect(parseDashscopeCnRealtime(realtime)).toEqual(['omni', 'realtime'])
    expect(parseDashscopeCnDeepResearch(deep)).toEqual(['deep', 'research'])
    expect(
      dashscopeFamilyMatches('qwen3.8-omni-flash-realtime', [
        'omni',
        'realtime',
      ]),
    ).toBe(true)
    expect(
      dashscopeFamilyMatches('qwen3-omni-flash', ['omni', 'realtime']),
    ).toBe(false)
    expect(
      dashscopeFamilyMatches('qwen-deep-research-2025-12-15', [
        'deep',
        'research',
      ]),
    ).toBe(true)
  })
  it('throws when an exclusion page changes its protocol statement', () => {
    expect(() =>
      parseDashscopeCnRealtime(
        fixture('realtime.md.txt').replace(
          '通过 WebSocket、WebRTC 使用',
          '使用',
        ),
      ),
    ).toThrow(/WebSocket\/WebRTC/)
    expect(() =>
      parseDashscopeCnDeepResearch(
        fixture('qwen-deep-research.md.txt').replace(
          '也不支持 OpenAI 兼容接口调用',
          '也支持 OpenAI 兼容接口调用',
        ),
      ),
    ).toThrow(/OpenAI interface/)
  })
  it('throws on a supported models item it cannot read', () => {
    expect(() =>
      parseDashscopeCnCompat(
        page.replace('、MiniMax（', '、全部第三方模型、MiniMax（'),
      ),
    ).toThrow(/unreadable supported models line/)
  })
})

// Supplier calling guides, captured 2026-12-12.
describe('supplier pages (issue #716)', () => {
  it('reads the Beijing chat endpoint and matches only an exact id', () => {
    const glm = fixture('glm-zhipu.md.txt')
    expect(parseDashscopeCnSupplierRoute(glm)).toBe(
      'compatible-mode/v1/chat/completions',
    )
    expect(dashscopeCnPageNames(glm, 'ZHIPU/GLM-5')).toBe(true)
    expect(dashscopeCnPageNames(glm, 'ZHIPU/GLM-5.3-Flash')).toBe(true)
    expect(dashscopeCnPageNames(glm, 'GLM-5.3')).toBe(false)
    expect(dashscopeCnPageNames('用 a/b-5.3。', 'a/b-5')).toBe(false)
    expect(dashscopeCnPageNames('用 a/b-5。', 'a/b-5')).toBe(true)
    expect(dashscopeCnPageNames('用 a/b-5.', 'a/b-5')).toBe(true)
  })
  it('throws on a page with no Beijing chat endpoint, or two', () => {
    expect(() => parseDashscopeCnSupplierRoute('# 其他页面')).toThrow(
      /Beijing chat endpoint/,
    )
    const host = 'https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com'
    expect(() =>
      parseDashscopeCnSupplierRoute(
        `${host}/compatible-mode/v1/chat/completions ${host}/v2/chat/completions`,
      ),
    ).toThrow(/Beijing chat endpoint/)
  })
})
