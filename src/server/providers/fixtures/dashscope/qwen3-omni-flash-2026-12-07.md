# qwen3-omni-flash

> The Qwen3-Omni-Flash multimodal large model is built on the Thinker–Talker mixture-of-experts (MoE) architecture. It supports efficient understanding of text, images, audio, and video as well as speech generation, enables text interactions in 119 languages and speech interactions in 20 languages, and generates human-like speech for accurate cross-language communication. The model offers strong instruction following and system prompt customization, flexibly adapting to conversation styles and personas. It is widely used in scenarios such as text creation, voice assistants, and multimedia analysis, delivering a natural and smooth multimodal interaction experience.

## Inference Service Provider <span id="h-490b2834e6" /> <span id="sec-35f7bba0a9" />

The inference service provider of the `qwen3-omni-flash` model is Alibaba Cloud Model Studio.

## Model Capabilities <span id="h-a8f9d449c1" /> <span id="sec-c53f36d8f5" />

<Tabs>
  <Tab title="China (Beijing)">
    <table><thead><tr><th>Capability</th><th>Support status</th><th>Capability</th><th>Support status</th></tr></thead><tbody><tr><td><p>Input Modality</p></td><td><p><strong>Text</strong> <strong>Image</strong> <strong>Video</strong> <strong>Audio</strong></p></td><td><p>Output Modality</p></td><td><p><strong>Text</strong> <strong>Audio</strong></p></td></tr><tr><td><p>Function Calling</p></td><td><p>Supported</p></td><td><p>Structured output</p></td><td><p>Not supported</p></td></tr><tr><td><p>Web search</p></td><td><p>Not supported</p></td><td><p>Cache</p></td><td><p>Not supported</p></td></tr><tr><td><p>Batch inference</p></td><td><p>Not supported</p></td><td><p>Playground</p></td><td><p>Not supported</p></td></tr><tr><td><p>Partial mode</p></td><td><p>Not supported</p></td><td><p>Model fine-tuning</p></td><td><p>Not supported</p></td></tr></tbody></table>
  </Tab>

  <Tab title="Singapore">
    Deployment scope: International

    <table><thead><tr><th>Capability</th><th>Support status</th><th>Capability</th><th>Support status</th></tr></thead><tbody><tr><td><p>Input Modality</p></td><td><p><strong>Text</strong> <strong>Image</strong> <strong>Audio</strong> <strong>Video</strong></p></td><td><p>Output Modality</p></td><td><p><strong>Text</strong> <strong>Audio</strong></p></td></tr><tr><td><p>Function Calling</p></td><td><p>Not supported</p></td><td><p>Structured output</p></td><td><p>Not supported</p></td></tr><tr><td><p>Web search</p></td><td><p>Not supported</p></td><td><p>Cache</p></td><td><p>Not supported</p></td></tr><tr><td><p>Batch inference</p></td><td><p>Not supported</p></td><td><p>Playground</p></td><td><p>Not supported</p></td></tr><tr><td><p>Partial mode</p></td><td><p>Not supported</p></td><td><p>Model fine-tuning</p></td><td><p>Not supported</p></td></tr></tbody></table>

  </Tab>
</Tabs>

## Context limits <span id="h-4b8ebeae72" /> <span id="sec-1613a3d3fd" />

<table><thead><tr><th>Parameter</th><th>Value</th><th>Parameter</th><th>Value</th></tr></thead><tbody><tr><td><p>Maximum Input</p></td><td><p>49152</p></td><td><p>Maximum Output</p></td><td><p>16384</p></td></tr><tr><td><p>Context Length</p></td><td><p>65536</p></td><td><p>Maximum Input (in thinking mode)</p></td><td><p>16384</p></td></tr><tr><td><p>Maximum Output (in thinking mode)</p></td><td><p>16384</p></td><td><p>Maximum Chain-of-Thought</p></td><td><p>32768</p></td></tr></tbody></table>

## Model Price <span id="h-d72e94e06d" /> <span id="sec-8db5ec9789" />

This section only shows the original model invocation prices and does not include limited-time offers or other promotional information. Go to the [Model Studio console](https://modelstudio.console.alibabacloud.com/ap-southeast-1/model/market) to view promotional offers.

<Tabs>
  <Tab title="China (Beijing)">
    <table><thead><tr><th>Billing item</th><th>Price (USD)</th><th>Unit</th></tr></thead><tbody><tr><td><p>Input: Text</p></td><td><p>0.258</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Input: Audio</p></td><td><p>2.265</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Input: Image/Video</p></td><td><p>0.473</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Output: Text (when the input contains only text)</p></td><td><p>0.989</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Output: Text (when the input contains image/audio/video)</p></td><td><p>1.821</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Output: Text + Audio (the output text is not billed)</p></td><td><p>8.974</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Input: Text (thinking)</p></td><td><p>0.258</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Input: Audio (thinking)</p></td><td><p>2.265</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Input: Image/Video (thinking)</p></td><td><p>0.473</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Output: Text (in thinking mode, when the input contains only text)</p></td><td><p>0.989</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Output: Text (in thinking mode, when the input contains image/audio/video)</p></td><td><p>1.821</p></td><td><p>Per million tokens</p></td></tr></tbody></table>
  </Tab>

  <Tab title="Singapore">
    Deployment scope: International

    <table><thead><tr><th>Billing item</th><th>Price (USD)</th><th>Unit</th></tr></thead><tbody><tr><td><p>Input: Text</p></td><td><p>0.43</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Input: Audio</p></td><td><p>3.81</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Input: Image/Video</p></td><td><p>0.78</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Output: Text (when the input contains only text)</p></td><td><p>1.66</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Output: Text (when the input contains image/audio/video)</p></td><td><p>3.06</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Output: Text + Audio (the output text is not billed)</p></td><td><p>15.11</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Input: Text (thinking)</p></td><td><p>0.43</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Input: Audio (thinking)</p></td><td><p>3.81</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Input: Image/Video (thinking)</p></td><td><p>0.78</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Output: Text (in thinking mode, when the input contains only text)</p></td><td><p>1.66</p></td><td><p>Per million tokens</p></td></tr><tr><td><p>Output: Text (in thinking mode, when the input contains image/audio/video)</p></td><td><p>3.06</p></td><td><p>Per million tokens</p></td></tr></tbody></table>

  </Tab>
</Tabs>

## Rate limits <span id="h-60c7e7e251" /> <span id="sec-091ae45a23" />

<Tabs>
  <Tab title="China (Beijing)">
    <table><thead><tr><th>Parameter</th><th>Value</th></tr></thead><tbody><tr><td><p>RPM (Requests per Minute)</p></td><td><p>60</p></td></tr><tr><td><p>TPM (Tokens per Minute)</p></td><td><p>100,000</p></td></tr></tbody></table>
  </Tab>

  <Tab title="Singapore">
    Deployment scope: International

    <table><thead><tr><th>Parameter</th><th>Value</th></tr></thead><tbody><tr><td><p>RPM (Requests per Minute)</p></td><td><p>60</p></td></tr><tr><td><p>TPM (Tokens per Minute)</p></td><td><p>100,000</p></td></tr></tbody></table>

  </Tab>
</Tabs>

## Call Method <span id="invocation" />

- [Integration guide](/help/en/model-studio/qwen-omni)
- [Chat Completions API reference](/help/en/model-studio/qwen-api-via-openai-chat-completions)
