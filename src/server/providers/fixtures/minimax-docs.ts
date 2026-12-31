// Excerpts of platform.minimax.io docs pages, fetched 2026-12-08.

/** api-reference/text-anthropic-api.md: Supported Models through Messages Field Support. */
export const MINIMAX_SDK_PAGE = [
  '## Supported Models',
  '',
  'When using the Anthropic SDK, the following models are supported.',
  '',
  '| Model Name | Context Window | Description |',
  '| :- | :- | :- |',
  '| MiniMax-M4 | 1,000,000 | **2.74T natively multimodal open-weight flagship with a 1M token context window and major advances in long-horizon coding.** |',
  '| MiniMax-M3.1-Flash | 1,000,000 | **Frontier multimodal coding model with 1M context window and tunable thinking depth** |',
  '| MiniMax-M3 | 1,000,000 | **Frontier multimodal coding model with 1M context window** |',
  '',
  '## Compatibility',
  '',
  '### Supported Parameters',
  '',
  'When using the Anthropic SDK, we support the following input parameters:',
  '',
  '| Parameter | Support Status | Description |',
  '| :- | :- | :- |',
  '| `model` | Supported | Model ID |',
  '| `messages` | Supported | Supports text, image, video, tool use, tool result, and thinking blocks |',
  '| `max_tokens` | Supported | Maximum number of tokens to generate. Thinking tokens count toward it too, so a value that is too small yields `stop_reason: "max_tokens"` with no text output |',
  '| `stream` | Supported | Streaming response |',
  '| `system` | Supported | System prompt |',
  '| `tool_choice` | Partial support | Tool selection strategy; only `auto` is supported |',
  '| `tools` | Supported | Tool definitions |',
  '| `metadata` | Supported | Metadata |',
  '| `thinking` | Supported | • `MiniMax-M4`, `MiniMax-M3.1-Flash`: always think; sending `disabled` returns `400` • `MiniMax-M3`: thinking is off by default and can be enabled with `adaptive` |',
  '| `output_config.effort` | Partial support | Tunes thinking depth; accepts `low`, `medium`, `high`, `xhigh`, and `max` • `MiniMax-M4`, `MiniMax-M3.1-Flash`: both default to `max` when omitted • `MiniMax-M3`: does not support tuning thinking depth and ignores this field |',
  '| `temperature` | Ignored | Fixed at 1; any value passed has no effect |',
  '| `top_p` | Ignored | Fixed at 0.95; any value passed has no effect. If passed, the value must be within (0, 1] |',
  '| `top_k` | Ignored | This parameter will be ignored |',
  '| `stop_sequences` | Ignored | This parameter will be ignored |',
  '| `mcp_servers` | Ignored | This parameter will be ignored |',
  '| `context_management` | Ignored | This parameter will be ignored |',
  '| `container` | Ignored | This parameter will be ignored |',
  '',
  '### Thinking Control',
  '',
  'The `thinking` parameter controls whether the model can emit `thinking` content blocks. Behavior differs per model:',
  '',
  '| Model | `thinking` omitted | `{"type": "adaptive"}` | `{"type": "disabled"}` |',
  '| :- | :- | :- | :- |',
  '| `MiniMax-M4`, `MiniMax-M3.1-Flash` | Thinking on | Thinking on | **Returns `400`** — thinking cannot be disabled |',
  '| `MiniMax-M3` | Thinking off | Thinking on | Thinking stays off |',
  '',
  '> [!NOTE]',
  '>',
  '> The error returned for `thinking: {"type": "disabled"}`:',
  '>',
  '> ```text theme={null}',
  '> model "MiniMax-M4" requires adaptive thinking; thinking.type="disabled" (including reasoning.effort=none) is not allowed (2013)',
  '> ```',
  '',
  'When a response includes `thinking` blocks, preserve them unchanged in later turns, especially in tool-use conversations.',
  '',
  '### Thinking Depth Control (MiniMax-M4 / MiniMax-M3.1-Flash)',
  '',
  '`MiniMax-M4` and `MiniMax-M3.1-Flash` support tuning thinking depth through `output_config.effort`, from `low` through `medium`, `high`, `xhigh`, to `max`; both default to `max` when omitted. Higher levels make the model think more thoroughly, producing more thinking tokens at higher latency.',
  '',
  '`MiniMax-M3` does not support tuning thinking depth and ignores `output_config.effort`.',
  '',
  '`none` is not supported and returns `400`.',
  '',
  '```bash curl theme={null}',
  'curl https://api.minimax.io/anthropic/v1/messages \\',
  '  -H "Authorization: Bearer <MINIMAX_API_KEY>" \\',
  '  -H "Content-Type: application/json" \\',
  "  -d '{",
  '    "model": "MiniMax-M4",',
  '    "max_tokens": 2048,',
  '    "output_config": { "effort": "max" },',
  '    "messages": [{ "role": "user", "content": "Hi, how are you?" }]',
  "  }'",
  '```',
  '',
  '### Messages Field Support',
  '',
  '| Field Type | Support Status | Description |',
  '| :- | :- | :- |',
  '| `type="text"` | Supported | Text messages |',
  '| `type="image"` | Supported | Image input via URL or base64. Supports JPEG, PNG, GIF, WEBP |',
  '| `type="video"` | Supported | Video input via URL, base64, or `mm_file://{file_id}`. Supports MP4, AVI, MOV, MKV |',
  '| `type="tool_use"` | Supported | Tool calls |',
  '| `type="tool_result"` | Supported | Tool call results |',
  '| `type="thinking"` | Supported | Reasoning content. Return the block unchanged in multi-turn thinking conversations |',
].join('\n')

/**
 * guides/pricing-paygo.md: the LLM section and the start of Audio. The
 * price cells are written as the HTML page's compiled MDX has them since
 * 2026-10-21 (#399): the unit in the header, a bare `$0.30` in the cell.
 */
export const MINIMAX_PRICING_PAGE = [
  '# Pay as You Go',
  '',
  '## LLM',
  '',
  '[Recharge Now](https://platform.minimax.io/user-center/payment/balance)',
  '',
  '<Tabs>',
  '  <Tab title="Standard">',
  '    | **Model** | **Input**<br />$ / M tokens | **Output**<br />$ / M tokens | **Prompt caching Read**<br />$ / M tokens |',
  '    | :- | :- | :- | :- |',
  '    | **MiniMax-M3**<br />≤ 512k input tokens <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">Permanent 50% off</span> | ~~$0.60~~ $0.30 | ~~$2.40~~ $1.20 | ~~$0.12~~ $0.06 |',
  '    | **MiniMax-M3**<br />> 512k input tokens\\* <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">Permanent 50% off</span> | ~~$1.20~~ $0.60 | ~~$4.80~~ $2.40 | ~~$0.24~~ $0.12 |',
  '  </Tab>',
  '',
  '  <Tab title="Priority*">',
  '    | **Model** | **Input**<br />$ / M tokens | **Output**<br />$ / M tokens | **Prompt caching Read**<br />$ / M tokens |',
  '    | :- | :- | :- | :- |',
  '    | **MiniMax-M3**<br />≤ 512k input tokens <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">Permanent 50% off</span> | ~~$0.90~~ $0.45 | ~~$3.60~~ $1.80 | ~~$0.18~~ $0.09 |',
  '    | **MiniMax-M3**<br />> 512k input tokens <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">Permanent 50% off</span> | ~~$1.80~~ $0.90 | ~~$7.20~~ $3.60 | ~~$0.36~~ $0.18 |',
  '',
  '    \\* Priority provides priority admission for faster response times and improved request reliability. Set `service_tier` to `priority` to enable it. Pricing is 1.5x standard.',
  '  </Tab>',
  '</Tabs>',
  '',
  '| **Model** | **Input**<br />$ / M tokens | **Output**<br />$ / M tokens | **Prompt caching Read**<br />$ / M tokens | **Prompt caching Write**<br />$ / M tokens |',
  '| :- | :- | :- | :- | :- |',
  '| **MiniMax-M2.7** | $0.3 | $1.2 | $0.06 | $0.375 |',
  '| **MiniMax-M2.7-highspeed** | $0.6 | $2.4 | $0.06 | $0.375 |',
  '',
  '<Accordion title="Legacy Models">',
  '  | **Model** | **Input**<br />$ / M tokens | **Output**<br />$ / M tokens | **Prompt caching Read**<br />$ / M tokens | **Prompt caching Write**<br />$ / M tokens |',
  '  | :- | :- | :- | :- | :- |',
  '  | **MiniMax-M2.5** | $0.3 | $1.2 | $0.03 | $0.375 |',
  '  | **MiniMax-M2.5-highspeed** | $0.6 | $2.4 | $0.03 | $0.375 |',
  '  | **MiniMax-M2.1** | $0.3 | $1.2 | $0.03 | $0.375 |',
  '  | **MiniMax-M2.1-highspeed** | $0.6 | $2.4 | $0.03 | $0.375 |',
  '  | **MiniMax-M2** | $0.3 | $1.2 | $0.03 | $0.375 |',
  '</Accordion>',
  '',
  '<Info>',
  '  Note:',
  '',
  '  1. The billing item is token count; the token-to-character ratio varies slightly depending on the usage scenario, subject to actual consumption',
  '  2. Token to English word ratio (estimate): approximately 750 English words consume 1000 tokens',
  '</Info>',
  '',
  '## Audio',
  '',
  '[Recharge Now](https://platform.minimax.io/user-center/payment/balance)',
  '',
  '**Automatic Speech Recognition (ASR)**',
  '',
  '| **API** | **Endpoint** | **Description** | **Price** |',
  '| :- | :- | :- | :- |',
  '| Speech Recognition | Speech-to-Text | Audio-to-text transcription with streaming, speaker diarization, and subtitle (srt/vtt) export. | \\$0.38 / hour |',
].join('\n')

/** `max_completion_tokens.description` in openapi-chat-openai.json. */
export const MINIMAX_MAX_COMPLETION_TOKENS =
  'Specifies the upper limit for generated content length, in tokens.\n- `MiniMax-M4`: recommended value 131072 (128K), maximum 262144 (256K).\n- `MiniMax-M3.1-Flash`, `MiniMax-M3`: recommended value 131072 (128K), maximum 524288 (512K).\n\nIf generation stops due to `length`, try increasing this value.'

// Excerpts of platform.minimaxi.com docs pages, fetched 2026-12-08.

/** api-reference/text-anthropic-api.md: 支持的模型 through Messages 字段支持. */
export const MINIMAX_CN_SDK_PAGE = [
  '## 支持的模型',
  '',
  '使用 Anthropic SDK 时，支持以下模型。',
  '',
  '| 模型名称 | 上下文窗口 | 模型介绍 |',
  '| :- | :-: | :- |',
  '| MiniMax-M4 | 1,000,000 | **2.74T 总参数原生多模态开源旗舰模型，支持 1M 上下文，长程编码能力全面进阶** |',
  '| MiniMax-M3.1-Flash | 1,000,000 | **原生多模态、1M 上下文的 Frontier Coding 模型，思考深度可调** |',
  '| MiniMax-M3 | 1,000,000 | **原生多模态、1M 上下文的 Frontier Coding 模型** |',
  '',
  '## 兼容性说明',
  '',
  '### 支持的参数',
  '',
  '在使用 Anthropic SDK 接入时，我们支持以下输入参数：',
  '',
  '| 参数 | 支持状态 | 说明 |',
  '| :- | :- | :- |',
  '| `model` | 支持 | 模型 ID |',
  '| `messages` | 支持 | 支持文本、图片、视频、工具调用、工具结果和 thinking 内容块 |',
  '| `max_tokens` | 支持 | 最大生成 token 数。思考 token 也计入此上限，设置过小会导致 `stop_reason` 为 `max_tokens` 且无文本输出 |',
  '| `stream` | 支持 | 流式响应 |',
  '| `system` | 支持 | 系统提示词 |',
  '| `tool_choice` | 部分支持 | 工具选择策略，仅支持 `auto` |',
  '| `tools` | 支持 | 工具定义 |',
  '| `thinking` | 支持 | • `MiniMax-M4`、`MiniMax-M3.1-Flash`：强制开启 thinking，传入 `disabled` 会返回 `400` • `MiniMax-M3`：默认关闭 thinking，可通过 `adaptive` 开启 |',
  '| `output_config.effort` | 部分支持 | 调节思考深度，可取 `low`、`medium`、`high`、`xhigh`、`max` • `MiniMax-M4`、`MiniMax-M3.1-Flash`：省略时均默认为 `max` • `MiniMax-M3`：不支持调节思考深度，该字段会被忽略 |',
  '| `metadata` | 支持 | 元信息 |',
  '| `temperature` | 忽略 | 固定为 1，传入的值不会生效 |',
  '| `top_p` | 忽略 | 固定为 0.95，传入的值不会生效。若传入，取值需在 (0, 1] 范围内 |',
  '| `top_k` | 忽略 | 该参数会被忽略 |',
  '| `stop_sequences` | 忽略 | 该参数会被忽略 |',
  '| `mcp_servers` | 忽略 | 该参数会被忽略 |',
  '| `context_management` | 忽略 | 该参数会被忽略 |',
  '| `container` | 忽略 | 该参数会被忽略 |',
  '',
  '### Thinking 控制',
  '',
  '`thinking` 参数用于控制模型是否可以输出 `thinking` 内容块。不同模型的行为不同：',
  '',
  '| 模型 | 省略 `thinking` | `{"type": "adaptive"}` | `{"type": "disabled"}` |',
  '| :- | :- | :- | :- |',
  '| `MiniMax-M4`、`MiniMax-M3.1-Flash` | 开启 thinking | 开启 thinking | **返回 `400`**，thinking 无法关闭 |',
  '| `MiniMax-M3` | 关闭 thinking | 开启 thinking | 保持 thinking 关闭 |',
  '',
  '> [!NOTE]',
  '>',
  '> 传入 `thinking: {"type": "disabled"}` 时返回的错误信息：',
  '>',
  '> ```text theme={null}',
  '> model "MiniMax-M4" requires adaptive thinking; thinking.type="disabled" (including reasoning.effort=none) is not allowed (2013)',
  '> ```',
  '',
  '当响应包含 `thinking` 内容块时，后续轮次中应原样保留这些内容块，尤其是在工具调用对话中。',
  '',
  '### 思考深度控制（MiniMax-M4 / MiniMax-M3.1-Flash）',
  '',
  '`MiniMax-M4` 和 `MiniMax-M3.1-Flash` 支持通过 `output_config.effort` 调节思考深度，档位从低到高为 `low`、`medium`、`high`、`xhigh`、`max`，省略时均默认为 `max`。档位越高，模型思考越充分，输出的 thinking token 和响应耗时也越多。',
  '',
  '`MiniMax-M3` 不支持调节思考深度，传入 `output_config.effort` 会被忽略。',
  '',
  '`none` 不支持，会返回 `400`。',
  '',
  '```bash curl theme={null}',
  'curl https://api.minimax.cn/anthropic/v1/messages \\',
  '  -H "Authorization: Bearer <MINIMAX_API_KEY>" \\',
  '  -H "Content-Type: application/json" \\',
  "  -d '{",
  '    "model": "MiniMax-M4",',
  '    "max_tokens": 2048,',
  '    "output_config": { "effort": "max" },',
  '    "messages": [{ "role": "user", "content": "Hi, how are you?" }]',
  "  }'",
  '```',
  '',
  '### Messages 字段支持',
  '',
  '| 字段类型 | 支持状态 | 说明 |',
  '| :- | :- | :- |',
  '| `type="text"` | 支持 | 文本消息 |',
  '| `type="image"` | 支持 | 通过 URL 或 base64 输入图片，支持 JPEG、PNG、GIF、WEBP |',
  '| `type="video"` | 支持 | 通过 URL、base64 或 `mm_file://{file_id}` 输入视频，支持 MP4、AVI、MOV、MKV |',
  '| `type="tool_use"` | 支持 | 工具调用 |',
  '| `type="tool_result"` | 支持 | 工具调用结果 |',
  '| `type="thinking"` | 支持 | 推理内容。多轮 thinking 对话中需要原样回带 |',
].join('\n')

/** `max_completion_tokens.description` in the China openapi-chat-openai.json. */
export const MINIMAX_CN_MAX_COMPLETION_TOKENS =
  '指定生成内容长度的上限（Token 数）。\n- `MiniMax-M4`：推荐值为 131072（128K），上限为 262144（256K）。\n- `MiniMax-M3.1-Flash`、`MiniMax-M3`：推荐值为 131072（128K），上限为 524288（512K）。\n\n如果生成因 `length` 原因中断，请尝试调高此值。'

/** platform.minimaxi.com/docs/guides/pricing-paygo.md through `## 语音` (2026-10-07). Prices are yuan. */
export const MINIMAX_CN_PRICING_PAGE = [
  '# 按量计费',
  '',
  '> MiniMax按量计费定价',
  '',
  '按量计费使用开放平台普通 API Key，并按实际用量消耗账户余额。积分是通过订阅 Key 使用的独立预付余额，资源覆盖范围与 Token Plan 相同。积分定价和使用规则请参考 [Token Plan 定价](/docs/guides/pricing-token-plan)。',
  '',
  '## 语言模型',
  '',
  '[立即充值](https://platform.minimax.cn/user-center/payment/balance)',
  '',
  '<Tabs>',
  '  <Tab title="标准">',
  '    | **模型** | **输入价格**<br /> 元/百万 tokens | **输出价格**<br /> 元/百万 tokens | **缓存读取**<br /> 元/百万 tokens |',
  '    | :- | :-: | :-: | :-: |',
  '    | **MiniMax-M3**<br />≤ 512k 输入 tokens <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">永久五折</span> | ~~4.20~~ 2.10 | ~~16.80~~ 8.40 | ~~0.84~~ 0.42 |',
  '    | **MiniMax-M3**<br />> 512k 输入 tokens\\* <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">永久五折</span> | ~~8.40~~ 4.20 | ~~33.60~~ 16.80 | ~~1.68~~ 0.84 |',
  '  </Tab>',
  '',
  '  <Tab title="优先*">',
  '    | **模型** | **输入价格**<br /> 元/百万 tokens | **输出价格**<br /> 元/百万 tokens | **缓存读取**<br /> 元/百万 tokens |',
  '    | :- | :-: | :-: | :-: |',
  '    | **MiniMax-M3**<br />≤ 512k 输入 tokens <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">永久五折</span> | ~~6.30~~ 3.15 | ~~25.20~~ 12.60 | ~~1.26~~ 0.63 |',
  '    | **MiniMax-M3**<br />> 512k 输入 tokens <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">永久五折</span> | ~~12.60~~ 6.30 | ~~50.40~~ 25.20 | ~~2.52~~ 1.26 |',
  '',
  '    \\* 优先服务可让请求获得优先准入，从而更快响应并降低失败率。调用时将 `service_tier` 设为 `priority` 即可启用。该层级按标准价格的 1.5 倍计费。',
  '  </Tab>',
  '</Tabs>',
  '',
  '| **模型** | **输入价格**<br /> 元/百万 tokens | **输出价格**<br /> 元/百万 tokens | **缓存读取**<br /> 元/百万 tokens | **缓存写入**<br /> 元/百万 tokens |',
  '| :- | :-: | :-: | :-: | :-: |',
  '| **MiniMax-M2.7** | 2.1 | 8.4 | 0.42 | 2.625 |',
  '| **MiniMax-M2.7-highspeed** | 4.2 | 16.8 | 0.42 | 2.625 |',
  '',
  '<Accordion title="历史模型">',
  '  | **模型** | **输入价格**<br /> 元/百万 tokens | **输出价格**<br /> 元/百万 tokens | **缓存读取**<br /> 元/百万 tokens | **缓存写入**<br /> 元/百万 tokens |',
  '  | :- | :-: | :-: | :-: | :-: |',
  '  | **MiniMax-M2.5** | 2.1 | 8.4 | 0.21 | 2.625 |',
  '  | **MiniMax-M2.5-highspeed** | 4.2 | 16.8 | 0.21 | 2.625 |',
  '  | **MiniMax-M2.1** | 2.1 | 8.4 | 0.21 | 2.625 |',
  '  | **MiniMax-M2.1-highspeed** | 4.2 | 16.8 | 0.21 | 2.625 |',
  '  | **MiniMax-M2** | 2.1 | 8.4 | 0.21 | 2.625 |',
  '</Accordion>',
  '',
  '<Info>',
  '  请注意：',
  '',
  '  1. 计费项是token数；tokens字符比值根据使用场景的不同略有浮动，以实际消耗为准，字符数包括标点等',
  '  2. Token与字符比（估算）：1600 中文字符约消耗 1000 tokens',
  '</Info>',
  '',
  '## 语音',
].join('\n')

/**
 * The pricing overview's MDX as platform.minimax.io/docs/pricing/overview.md
 * served it on 2026-10-14, before that export flattened tabs (#379), with
 * the price cells in the 2026-10-21 wording (unit in the header): the
 * title, the opening `<div>`, then the LLM section through the first table
 * of Audio.
 * The navigation block between them is left out. Each `## ` section sits
 * indented in a `<section>`.
 */
export const MINIMAX_PRICING_OVERVIEW_PAGE = [
  '# Pricing Overview',
  '',
  '<div id="pricing-document" data-pricing-language="en" data-pricing-overview-title="Pricing Overview" data-pricing-overview-group="Product Pricing">',
  '  <section id="models/text" className="pricing-section" data-pricing-title="LLM">',
  '    ## LLM',
  '',
  '    [Recharge Now](https://platform.minimax.io/user-center/payment/balance)',
  '',
  '    <Tabs>',
  '      <Tab title="Standard">',
  '        | **Model** | **Input**<br />$ / M tokens | **Output**<br />$ / M tokens | **Prompt caching Read**<br />$ / M tokens |',
  '        | :- | :- | :- | :- |',
  '        | **MiniMax-M3**<br />≤ 512k input tokens <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">Permanent 50% off</span> | ~~$0.60~~ $0.30 | ~~$2.40~~ $1.20 | ~~$0.12~~ $0.06 |',
  '        | **MiniMax-M3**<br />> 512k input tokens\\* <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">Permanent 50% off</span> | ~~$1.20~~ $0.60 | ~~$4.80~~ $2.40 | ~~$0.24~~ $0.12 |',
  '      </Tab>',
  '',
  '      <Tab title="Priority*">',
  '        | **Model** | **Input**<br />$ / M tokens | **Output**<br />$ / M tokens | **Prompt caching Read**<br />$ / M tokens |',
  '        | :- | :- | :- | :- |',
  '        | **MiniMax-M3**<br />≤ 512k input tokens <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">Permanent 50% off</span> | ~~$0.90~~ $0.45 | ~~$3.60~~ $1.80 | ~~$0.18~~ $0.09 |',
  '        | **MiniMax-M3**<br />> 512k input tokens <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">Permanent 50% off</span> | ~~$1.80~~ $0.90 | ~~$7.20~~ $3.60 | ~~$0.36~~ $0.18 |',
  '',
  '        \\* Priority provides priority admission for faster response times and improved request reliability. Set `service_tier` to `priority` to enable it. Pricing is 1.5x standard.',
  '      </Tab>',
  '    </Tabs>',
  '',
  '    | **Model** | **Input**<br />$ / M tokens | **Output**<br />$ / M tokens | **Prompt caching Read**<br />$ / M tokens | **Prompt caching Write**<br />$ / M tokens |',
  '    | :- | :- | :- | :- | :- |',
  '    | **MiniMax-M2.7** | $0.3 | $1.2 | $0.06 | $0.375 |',
  '    | **MiniMax-M2.7-highspeed** | $0.6 | $2.4 | $0.06 | $0.375 |',
  '',
  '    <Accordion title="Legacy Models">',
  '      | **Model** | **Input**<br />$ / M tokens | **Output**<br />$ / M tokens | **Prompt caching Read**<br />$ / M tokens | **Prompt caching Write**<br />$ / M tokens |',
  '      | :- | :- | :- | :- | :- |',
  '      | **MiniMax-M2.5** | $0.3 | $1.2 | $0.03 | $0.375 |',
  '      | **MiniMax-M2.5-highspeed** | $0.6 | $2.4 | $0.03 | $0.375 |',
  '      | **MiniMax-M2.1** | $0.3 | $1.2 | $0.03 | $0.375 |',
  '      | **MiniMax-M2.1-highspeed** | $0.6 | $2.4 | $0.03 | $0.375 |',
  '      | **MiniMax-M2** | $0.3 | $1.2 | $0.03 | $0.375 |',
  '    </Accordion>',
  '',
  '    <Info>',
  '      Note:',
  '',
  '      1. The billing item is token count; the token-to-character ratio varies slightly depending on the usage scenario, subject to actual consumption',
  '      2. Token to English word ratio (estimate): approximately 750 English words consume 1000 tokens',
  '    </Info>',
  '  </section>',
  '',
  '  <section id="models/speech" className="pricing-section" data-pricing-title="Audio">',
  '    ## Audio',
  '',
  '    [Recharge Now](https://platform.minimax.io/user-center/payment/balance)',
  '',
  '    **Automatic Speech Recognition (ASR)**',
  '',
  '    | **API** | **Endpoint** | **Description** | **Price** |',
  '    | :- | :- | :- | :- |',
  '    | Speech Recognition | Speech-to-Text | Audio-to-text transcription with streaming, speaker diarization, and subtitle (srt/vtt) export. | \\$0.38 / hour |',
].join('\n')

/**
 * The China pricing overview's MDX as platform.minimax.cn/docs/pricing/
 * overview.md served it (2026-10-14), the redirect target of
 * platform.minimaxi.com. Cut as `MINIMAX_PRICING_OVERVIEW_PAGE`, through
 * the first table of `## 语音`. Prices are yuan.
 */
export const MINIMAX_CN_PRICING_OVERVIEW_PAGE = [
  '# 定价概览',
  '',
  '<div id="pricing-document" data-pricing-language="zh" data-pricing-overview-title="定价概览" data-pricing-overview-group="产品定价">',
  '  <section id="models/text" className="pricing-section" data-pricing-title="语言模型">',
  '    ## 语言模型',
  '',
  '    [立即充值](https://platform.minimax.cn/user-center/payment/balance)',
  '',
  '    <Tabs>',
  '      <Tab title="标准">',
  '        | **模型** | **输入价格**<br /> 元/百万 tokens | **输出价格**<br /> 元/百万 tokens | **缓存读取**<br /> 元/百万 tokens |',
  '        | :- | :-: | :-: | :-: |',
  '        | **MiniMax-M3**<br />≤ 512k 输入 tokens <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">永久五折</span> | ~~4.20~~ 2.10 | ~~16.80~~ 8.40 | ~~0.84~~ 0.42 |',
  '        | **MiniMax-M3**<br />> 512k 输入 tokens\\* <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">永久五折</span> | ~~8.40~~ 4.20 | ~~33.60~~ 16.80 | ~~1.68~~ 0.84 |',
  '      </Tab>',
  '',
  '      <Tab title="优先*">',
  '        | **模型** | **输入价格**<br /> 元/百万 tokens | **输出价格**<br /> 元/百万 tokens | **缓存读取**<br /> 元/百万 tokens |',
  '        | :- | :-: | :-: | :-: |',
  '        | **MiniMax-M3**<br />≤ 512k 输入 tokens <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">永久五折</span> | ~~6.30~~ 3.15 | ~~25.20~~ 12.60 | ~~1.26~~ 0.63 |',
  '        | **MiniMax-M3**<br />> 512k 输入 tokens <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">永久五折</span> | ~~12.60~~ 6.30 | ~~50.40~~ 25.20 | ~~2.52~~ 1.26 |',
  '',
  '        \\* 优先服务可让请求获得优先准入，从而更快响应并降低失败率。调用时将 `service_tier` 设为 `priority` 即可启用。该层级按标准价格的 1.5 倍计费。',
  '      </Tab>',
  '    </Tabs>',
  '',
  '    | **模型** | **输入价格**<br /> 元/百万 tokens | **输出价格**<br /> 元/百万 tokens | **缓存读取**<br /> 元/百万 tokens | **缓存写入**<br /> 元/百万 tokens |',
  '    | :- | :-: | :-: | :-: | :-: |',
  '    | **MiniMax-M2.7** | 2.1 | 8.4 | 0.42 | 2.625 |',
  '    | **MiniMax-M2.7-highspeed** | 4.2 | 16.8 | 0.42 | 2.625 |',
  '',
  '    <Accordion title="历史模型">',
  '      | **模型** | **输入价格**<br /> 元/百万 tokens | **输出价格**<br /> 元/百万 tokens | **缓存读取**<br /> 元/百万 tokens | **缓存写入**<br /> 元/百万 tokens |',
  '      | :- | :-: | :-: | :-: | :-: |',
  '      | **MiniMax-M2.5** | 2.1 | 8.4 | 0.21 | 2.625 |',
  '      | **MiniMax-M2.5-highspeed** | 4.2 | 16.8 | 0.21 | 2.625 |',
  '      | **MiniMax-M2.1** | 2.1 | 8.4 | 0.21 | 2.625 |',
  '      | **MiniMax-M2.1-highspeed** | 4.2 | 16.8 | 0.21 | 2.625 |',
  '      | **MiniMax-M2** | 2.1 | 8.4 | 0.21 | 2.625 |',
  '    </Accordion>',
  '',
  '    <Info>',
  '      请注意：',
  '',
  '      1. 计费项是token数；tokens字符比值根据使用场景的不同略有浮动，以实际消耗为准，字符数包括标点等',
  '      2. Token与字符比（估算）：1600 中文字符约消耗 1000 tokens',
  '    </Info>',
  '  </section>',
  '',
  '  <section id="models/speech" className="pricing-section" data-pricing-title="语音">',
  '    ## 语音',
  '',
  '    [立即充值](https://platform.minimax.cn/user-center/payment/balance)',
  '',
  '    **语音识别（ASR）**',
  '',
  '    | **计费项** | **接口** | **接口说明** | **单价**<br />元/小时 |',
  '    | :- | :- | :- | :-: |',
  '    | 语音识别 | Speech-to-Text | 音频转文本，支持流式返回、说话人分离与字幕（srt/vtt）导出。 | 2.50 |',
].join('\n')

/**
 * The `## LLM` `<section>` of platform.minimax.io/docs/pricing/overview's
 * compiled MDX (the HTML page's RSC payload), as served 2026-10-21: the
 * M3.1-Flash table, then the Standard and Priority tabs for M3.
 */
export const MINIMAX_PRICING_LLM_MDX =
  '_jsxs(`section`,{id:`models/text`,className:`pricing-section`,"data-pricing-title":`LLM`,children:[_jsx(Heading,{level:`2`,id:`llm`,children:`LLM`}),_jsx(_components.p,{children:_jsx(_components.a,{href:`https://platform.minimax.io/user-center/payment/balance`,children:`Recharge Now`})}),_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`Model`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Input`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Output`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Prompt caching Read`}),_jsx(`br`,{}),`$ / M tokens`]})]})}),_jsx(_components.tbody,{children:_jsxs(_components.tr,{children:[_jsx(_components.td,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`MiniMax-M3.1-Flash`})}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.15`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.60`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.015`})]})})]}),_jsxs(Tabs,{children:[_jsx(Tab,{title:`Standard`,id:`standard`,children:_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`Model`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Input`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Output`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Prompt caching Read`}),_jsx(`br`,{}),`$ / M tokens`]})]})}),_jsxs(_components.tbody,{children:[_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`≤ 512k input tokens`,_jsx(`br`,{}),_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`Permanent 50% off`})]}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$0.60`}),` $0.30`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$2.40`}),` $1.20`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$0.12`}),` $0.06`]})})]}),_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`> 512k input tokens*`,_jsx(`br`,{}),_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`Permanent 50% off`})]}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$1.20`}),` $0.60`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$4.80`}),` $2.40`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$0.24`}),` $0.12`]})})]})]})]})}),_jsxs(Tab,{title:`Priority*`,id:`priority`,children:[_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`Model`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Input`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Output`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Prompt caching Read`}),_jsx(`br`,{}),`$ / M tokens`]})]})}),_jsxs(_components.tbody,{children:[_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`≤ 512k input tokens`,_jsx(`br`,{}),_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`Permanent 50% off`})]}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$0.90`}),` $0.45`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$3.60`}),` $1.80`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$0.18`}),` $0.09`]})})]}),_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`> 512k input tokens`,_jsx(`br`,{}),_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`Permanent 50% off`})]}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$1.80`}),` $0.90`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$7.20`}),` $3.60`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$0.36`}),` $0.18`]})})]})]})]}),_jsxs(_components.p,{children:[`* Priority provides priority admission for faster response times and improved request reliability. Set `,_jsx(_components.code,{children:`service_tier`}),` to `,_jsx(_components.code,{children:`priority`}),` to enable it. Pricing is 1.5x standard.`]})]})]}),_jsxs(Info,{children:[_jsx(_components.p,{children:`Note:`}),_jsxs(_components.ol,{children:[`\n`,_jsx(_components.li,{children:`The billing item is token count; the token-to-character ratio varies slightly depending on the usage scenario, subject to actual consumption`}),`\n`,_jsx(_components.li,{children:`Token to English word ratio (estimate): approximately 750 English words consume 1000 tokens`}),`\n`]})]})]})'

/** The China page's `## 语言模型` section, cut the same way (2026-10-21). */
export const MINIMAX_CN_PRICING_LLM_MDX =
  '_jsxs(`section`,{id:`models/text`,className:`pricing-section`,"data-pricing-title":`语言模型`,children:[_jsx(Heading,{level:`2`,id:`语言模型`,children:`语言模型`}),_jsx(_components.p,{children:_jsx(_components.a,{href:`https://platform.minimax.cn/user-center/payment/balance`,children:`立即充值`})}),_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`模型`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输入价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输出价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`缓存读取`}),_jsx(`br`,{}),` 元/百万 tokens`]})]})}),_jsx(_components.tbody,{children:_jsxs(_components.tr,{children:[_jsx(_components.td,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`MiniMax-M3.1-Flash`})}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`1.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`4.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`0.10`})]})})]}),_jsxs(Tabs,{children:[_jsx(Tab,{title:`标准`,id:`%E6%A0%87%E5%87%86`,children:_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`模型`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输入价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输出价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`缓存读取`}),_jsx(`br`,{}),` 元/百万 tokens`]})]})}),_jsxs(_components.tbody,{children:[_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`≤ 512k 输入 tokens `,_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`永久五折`})]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`4.20`}),` 2.10`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`16.80`}),` 8.40`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`0.84`}),` 0.42`]})]}),_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`> 512k 输入 tokens* `,_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`永久五折`})]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`8.40`}),` 4.20`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`33.60`}),` 16.80`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`1.68`}),` 0.84`]})]})]})]})}),_jsxs(Tab,{title:`优先*`,id:`%E4%BC%98%E5%85%88`,children:[_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`模型`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输入价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输出价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`缓存读取`}),_jsx(`br`,{}),` 元/百万 tokens`]})]})}),_jsxs(_components.tbody,{children:[_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`≤ 512k 输入 tokens `,_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`永久五折`})]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`6.30`}),` 3.15`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`25.20`}),` 12.60`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`1.26`}),` 0.63`]})]}),_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`> 512k 输入 tokens `,_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`永久五折`})]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`12.60`}),` 6.30`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`50.40`}),` 25.20`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`2.52`}),` 1.26`]})]})]})]}),_jsxs(_components.p,{children:[`* 优先服务可让请求获得优先准入，从而更快响应并降低失败率。调用时将 `,_jsx(_components.code,{children:`service_tier`}),` 设为 `,_jsx(_components.code,{children:`priority`}),` 即可启用。该层级按标准价格的 1.5 倍计费。`]})]})]}),_jsxs(Info,{children:[_jsx(_components.p,{children:`请注意：`}),_jsxs(_components.ol,{children:[`\n`,_jsx(_components.li,{children:`计费项是token数；tokens字符比值根据使用场景的不同略有浮动，以实际消耗为准，字符数包括标点等`}),`\n`,_jsx(_components.li,{children:`Token与字符比（估算）：1600 中文字符约消耗 1000 tokens`}),`\n`]})]})]})'

/**
 * The live `## LLM` section as served 2027-01-01, whole: `###` headings,
 * US Hosting rows, peak and off-peak rows, and lists with a class and style.
 */
export const MINIMAX_PRICING_LLM_2027_MDX =
  '_jsxs(`section`,{id:`models/text`,className:`pricing-section`,"data-pricing-title":`LLM`,children:[_jsx(Heading,{level:`2`,id:`llm`,children:`LLM`}),_jsx(_components.p,{children:_jsx(_components.a,{href:`https://platform.minimax.io/user-center/payment/balance`,children:`Recharge Now`})}),_jsx(Heading,{level:`3`,id:`official-models`,children:`Official Models`}),_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`Model`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Input`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Output`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Prompt caching Read`}),_jsx(`br`,{}),`$ / M tokens`]})]})}),_jsxs(_components.tbody,{children:[_jsxs(_components.tr,{children:[_jsx(_components.td,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`MiniMax-M4`})}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.80`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$3.10`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.05`})]}),_jsxs(_components.tr,{children:[_jsx(_components.td,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`MiniMax-M4-Highspeed`})}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$1.60`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$6.20`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.10`})]}),_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M4`}),_jsx(`br`,{}),_jsx(`span`,{className:`mint-text-xs mint-font-normal mint-text-gray-500 dark:mint-text-gray-400`,children:`US Hosting (by partners)`})]}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$1.20`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$4.65`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.075`})]}),_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M4-Highspeed`}),_jsx(`br`,{}),_jsx(`span`,{className:`mint-text-xs mint-font-normal mint-text-gray-500 dark:mint-text-gray-400`,children:`US Hosting (by partners)`})]}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$2.40`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$9.30`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.15`})]}),_jsxs(_components.tr,{children:[_jsx(_components.td,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`MiniMax-M3.1-Flash`})}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.15`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.60`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.015`})]})]})]}),_jsx(Info,{children:_jsxs(`ol`,{className:`mint-list-decimal`,style:{margin:0,paddingLeft:`1.15rem`},children:[_jsx(`li`,{style:{marginTop:0,marginBottom:`0.25rem`},children:`The billing item is token count; the token-to-character ratio varies slightly depending on the usage scenario, subject to actual consumption`}),_jsx(`li`,{style:{marginTop:0,marginBottom:`0.25rem`},children:`Token to English word ratio (estimate): approximately 750 English words consume 1000 tokens`}),_jsxs(`li`,{style:{margin:0},children:[_jsx(`strong`,{children:`US Hosting (by partners)`}),`: Dedicated U.S.-based inference endpoint (`,_jsx(`code`,{children:`api-us.minimax.io`}),`, pay-as-you-go only). `,_jsx(_components.a,{href:`/guides/models-intro`,children:`View details`}),`.`]})]})}),_jsx(Heading,{level:`3`,id:`third-party-models`,children:`Third-Party Models`}),_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`Model`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Input`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Output`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Prompt caching Read`}),_jsx(`br`,{}),`$ / M tokens`]})]})}),_jsxs(_components.tbody,{children:[_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`DeepSeek-Flash`}),` (Peak)`]}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.30`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$1.20`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.006`})]}),_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`DeepSeek-Flash`}),` (Off-peak)`]}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.15`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.60`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`$0.003`})]})]})]}),_jsx(Info,{children:_jsxs(`ol`,{className:`mint-list-decimal`,style:{margin:0,paddingLeft:`1.15rem`},children:[_jsxs(`li`,{style:{marginTop:0,marginBottom:`0.25rem`},children:[`Current model version: `,_jsx(_components.code,{children:`DeepSeek-V4.1-Flash-1214`})]}),_jsxs(`li`,{style:{margin:0},children:[_jsx(_components.code,{children:`DeepSeek-Flash`}),` follows DeepSeek’s official peak/off-peak schedule: Peak is 01:00–04:00 and 06:00–10:00 UTC Monday through Friday (excluding Chinese public holidays), and all other hours, weekends, and Chinese public holidays are Off-peak (50% off).`]})]})}),_jsx(Accordion,{title:`Legacy Models`,id:`legacy-models`,children:_jsxs(Tabs,{children:[_jsx(Tab,{title:`Standard`,id:`standard`,children:_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`Model`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Input`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Output`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Prompt caching Read`}),_jsx(`br`,{}),`$ / M tokens`]})]})}),_jsxs(_components.tbody,{children:[_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`≤ 512k input tokens`,_jsx(`br`,{}),_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`Permanent 50% off`})]}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$0.60`}),` $0.30`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$2.40`}),` $1.20`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$0.12`}),` $0.06`]})})]}),_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`> 512k input tokens*`,_jsx(`br`,{}),_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`Permanent 50% off`})]}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$1.20`}),` $0.60`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$4.80`}),` $2.40`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$0.24`}),` $0.12`]})})]})]})]})}),_jsxs(Tab,{title:`Priority*`,id:`priority`,children:[_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`Model`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Input`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Output`}),_jsx(`br`,{}),`$ / M tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`Prompt caching Read`}),_jsx(`br`,{}),`$ / M tokens`]})]})}),_jsxs(_components.tbody,{children:[_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`≤ 512k input tokens`,_jsx(`br`,{}),_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`Permanent 50% off`})]}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$0.90`}),` $0.45`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$3.60`}),` $1.80`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$0.18`}),` $0.09`]})})]}),_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`> 512k input tokens`,_jsx(`br`,{}),_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`Permanent 50% off`})]}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$1.80`}),` $0.90`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$7.20`}),` $3.60`]})}),_jsx(_components.td,{style:{textAlign:`center`},children:_jsxs(`span`,{style:{whiteSpace:`nowrap`},children:[_jsx(_components.del,{children:`$0.36`}),` $0.18`]})})]})]})]}),_jsxs(_components.p,{children:[`* Priority provides priority admission for faster response times and improved request reliability. Set `,_jsx(_components.code,{children:`service_tier`}),` to `,_jsx(_components.code,{children:`priority`}),` to enable it. Pricing is 1.5x standard.`]})]})]})})]})'

/** The China page's `## 语言模型` section, cut the same way (2027-01-01). */
export const MINIMAX_CN_PRICING_LLM_2027_MDX =
  '_jsxs(`section`,{id:`models/text`,className:`pricing-section`,"data-pricing-title":`语言模型`,children:[_jsx(Heading,{level:`2`,id:`语言模型`,children:`语言模型`}),_jsx(_components.p,{children:_jsx(_components.a,{href:`https://platform.minimax.cn/user-center/payment/balance`,children:`立即充值`})}),_jsx(Heading,{level:`3`,id:`官方模型`,children:`官方模型`}),_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`模型`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输入价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输出价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`缓存读取`}),_jsx(`br`,{}),` 元/百万 tokens`]})]})}),_jsxs(_components.tbody,{children:[_jsxs(_components.tr,{children:[_jsx(_components.td,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`MiniMax-M4`})}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`5.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`20.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`0.30`})]}),_jsxs(_components.tr,{children:[_jsx(_components.td,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`MiniMax-M4-Highspeed`})}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`10.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`40.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`0.60`})]}),_jsxs(_components.tr,{children:[_jsx(_components.td,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`MiniMax-Internal-Model`})}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`5.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`20.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`0.30`})]}),_jsxs(_components.tr,{children:[_jsx(_components.td,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`MiniMax-M3.1-Flash`})}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`1.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`4.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`0.10`})]})]})]}),_jsx(Info,{children:_jsxs(`ol`,{className:`mint-list-decimal`,style:{margin:0,paddingLeft:`1.15rem`},children:[_jsx(`li`,{style:{marginTop:0,marginBottom:`0.25rem`},children:`计费项是token数；tokens字符比值根据使用场景的不同略有浮动，以实际消耗为准，字符数包括标点等`}),_jsx(`li`,{style:{marginTop:0,marginBottom:`0.25rem`},children:`Token与字符比（估算）：1600 中文字符约消耗 1000 tokens`}),_jsxs(`li`,{style:{margin:0},children:[`关于MiniMax-Internal-Model，更多详情可`,_jsx(_components.a,{href:`https://www.minimax.cn/news/mim`,children:`点击查看`}),`。`]})]})}),_jsx(Heading,{level:`3`,id:`三方模型`,children:`三方模型`}),_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`模型`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输入价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输出价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`缓存读取`}),_jsx(`br`,{}),` 元/百万 tokens`]})]})}),_jsxs(_components.tbody,{children:[_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`DeepSeek-Flash`}),`（高峰）`]}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`2.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`8.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`0.04`})]}),_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`DeepSeek-Flash`}),`（空闲）`]}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`1.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`4.00`}),_jsx(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:`0.02`})]})]})]}),_jsx(Info,{children:_jsxs(`ol`,{className:`mint-list-decimal`,style:{margin:0,paddingLeft:`1.15rem`},children:[_jsxs(`li`,{style:{marginTop:0,marginBottom:`0.25rem`},children:[`当前模型版本：`,_jsx(_components.code,{children:`DeepSeek-V4.1-Flash-1214`})]}),_jsxs(`li`,{style:{margin:0},children:[_jsx(_components.code,{children:`DeepSeek-Flash`}),` 沿用 DeepSeek 官方峰谷时段规则：北京时间工作日 09:00–12:00、14:00–18:00 为高峰，其余时段及周末、中国法定节假日全天为空闲（半价）。`]})]})}),_jsx(Accordion,{title:`历史模型`,id:`-1`,children:_jsxs(Tabs,{children:[_jsx(Tab,{title:`标准`,id:`%E6%A0%87%E5%87%86`,children:_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`模型`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输入价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输出价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`缓存读取`}),_jsx(`br`,{}),` 元/百万 tokens`]})]})}),_jsxs(_components.tbody,{children:[_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`≤ 512k 输入 tokens `,_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`永久五折`})]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`4.20`}),` 2.10`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`16.80`}),` 8.40`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`0.84`}),` 0.42`]})]}),_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`> 512k 输入 tokens* `,_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`永久五折`})]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`8.40`}),` 4.20`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`33.60`}),` 16.80`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`1.68`}),` 0.84`]})]})]})]})}),_jsxs(Tab,{title:`优先*`,id:`%E4%BC%98%E5%85%88`,children:[_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:`left`},children:_jsx(_components.strong,{children:`模型`})}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输入价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`输出价格`}),_jsx(`br`,{}),` 元/百万 tokens`]}),_jsxs(_components.th,{style:{textAlign:`center`},children:[_jsx(_components.strong,{children:`缓存读取`}),_jsx(`br`,{}),` 元/百万 tokens`]})]})}),_jsxs(_components.tbody,{children:[_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`≤ 512k 输入 tokens `,_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`永久五折`})]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`6.30`}),` 3.15`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`25.20`}),` 12.60`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`1.26`}),` 0.63`]})]}),_jsxs(_components.tr,{children:[_jsxs(_components.td,{style:{textAlign:`left`},children:[_jsx(_components.strong,{children:`MiniMax-M3`}),_jsx(`br`,{}),`> 512k 输入 tokens `,_jsx(`span`,{className:`mint-inline-flex mint-items-center mint-rounded-full mint-bg-red-50 mint-px-2 mint-py-0.5 mint-text-xs mint-font-semibold mint-text-red-700 dark:mint-bg-red-900/30 dark:mint-text-red-300`,children:`永久五折`})]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`12.60`}),` 6.30`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`50.40`}),` 25.20`]}),_jsxs(_components.td,{"data-numeric":`true`,style:{textAlign:`center`},children:[_jsx(_components.del,{children:`2.52`}),` 1.26`]})]})]})]}),_jsxs(_components.p,{children:[`* 优先服务可让请求获得优先准入，从而更快响应并降低失败率。调用时将 `,_jsx(_components.code,{children:`service_tier`}),` 设为 `,_jsx(_components.code,{children:`priority`}),` 即可启用。该层级按标准价格的 1.5 倍计费。`]})]})]})})]})'

/** The `## Image` section's callout as served 2027-01-01: its icon is an asset call. */
export const MINIMAX_PRICING_WARNING_MDX =
  '_jsx(Warning,{icon:(typeof _mintAsset===`function`?_mintAsset:value=>value)(_jsx(_components.span,{"aria-hidden":`true`,style:{fontFamily:`"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`,fontSize:`18px`,lineHeight:1},children:`🔔`})),children:_jsxs(_components.p,{children:[_jsx(_components.strong,{children:`Limited-Time Offer: 50% Off 4K Image Generation:`}),` Enjoy 50% off the total request cost for MiniMax-H3-Image and MiniMax-H3-Image-Highspeed when the final delivered image has at least 16,600,000 pixels (width × height).`]})})'

/** A compiled `## Audio` section with one price table, to end the LLM one. */
export const MINIMAX_PRICING_AUDIO_MDX =
  '_jsxs(`section`,{id:`models/speech`,className:`pricing-section`,children:[_jsx(Heading,{level:`2`,id:`audio`,children:`Audio`}),_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{children:_jsx(_components.strong,{children:`Model`})}),_jsx(_components.th,{children:`Price`})]})}),_jsx(_components.tbody,{children:_jsxs(_components.tr,{children:[_jsx(_components.td,{children:_jsx(_components.strong,{children:`MiniMax-M9`})}),_jsx(_components.td,{children:`$9`})]})})]})]})'

/** A compiled MDX module whose body is a `<div>` around `sections`. */
function minimaxPricingModule(sections: Array<string>): string {
  return [
    '"use strict";const{jsx:_jsx,jsxs:_jsxs}=arguments[0];',
    'function _createMdxContent(props){const _components={a:`a`,code:`code`,del:`del`,li:`li`,ol:`ol`,p:`p`,strong:`strong`,tbody:`tbody`,td:`td`,th:`th`,thead:`thead`,tr:`tr`,ul:`ul`,...props.components},{Accordion,Heading,Info,Tab,Table,Tabs}=_components;',
    `return _jsxs(\`div\`,{id:\`pricing-document\`,children:[${sections.join(',')}]})}`,
    'return{default:_createMdxContent};',
  ].join('')
}

const PRICING_HEAD =
  '<!DOCTYPE html><html><head><title>Pricing Overview</title></head><body>'

/**
 * A Mintlify page as served since 2026-10-29 (#526): the compiled MDX
 * module (`sections` as compiled JSX source, joined by commas) is the
 * `page.mdx.mdxSource.compiledSource` string of the
 * `<template data-mint="manifest">` JSON.
 */
export function minimaxPricingHtml(...sections: Array<string>): string {
  const manifest = {
    docsConfig: { theme: 'mint', name: 'MiniMax API Docs' },
    page: {
      pagePath: 'pricing/overview',
      mdx: {
        mdxSource: {
          compiledSource: minimaxPricingModule(sections),
          frontmatter: {},
          scope: {},
        },
      },
    },
  }
  return [
    PRICING_HEAD,
    '<div id="content">Pricing Overview</div>',
    `<template data-mint="manifest">${JSON.stringify(manifest)}</template>`,
    '</body></html>',
  ].join('')
}

/** The same page as served before 2026-10-29, the module in an RSC payload string. */
export function minimaxPricingRscHtml(...sections: Array<string>): string {
  return [
    PRICING_HEAD,
    `<script>self.__next_f.push([1,${JSON.stringify(minimaxPricingModule(sections))}])</script>`,
    '</body></html>',
  ].join('')
}
