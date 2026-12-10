> ## AI Agent Context
> - Full documentation index: https://aistudio.google.com/llms.txt
> - Gemini Docs MCP server (consistent live info): https://gemini-api-docs-mcp.dev
> - Coding agent skills & setup guide: https://aistudio.google.com/docs/coding-agents.md
> - Step-by-step agent setup instructions: https://aistudio.google.com/docs/agent-setup-prompt.md

# Gemini Transcribe Live 1

Gemini Transcribe Live 1 (`gemini-transcribe-live-1`) provides real-time
streaming speech-to-text over the [Gemini Live API](/docs/live-api). It streams
interim and finalized transcripts across 88 languages, supports 8 kHz and
16 kHz PCM audio, and includes custom vocabulary, Smart transcription, and
multi-turn voice editing.

For pre-recorded audio up to 8 hours, word-level timestamps, and speaker
diarization, use [Gemini Transcribe 1](/docs/models/gemini-transcribe-1)
(`gemini-transcribe-1`).

{% button href="https://aistudio.google.com/live?model=gemini-transcribe-live-1" variant="ais" %}
  Try in Google AI Studio

{% /button %}

## Documentation  {% id="documentation" %}

See the [Live transcription](/docs/live-api/live-transcribe) guide for WebSocket
setup, audio streaming, VAD strategies, and configuration options, and
[Pricing](/docs/models/gemini-transcribe-live-1#pricing) for billing details.

## gemini-transcribe-live-1  {% id="gemini-transcribe-live-1" %}

{% table variant="model" %}
  * Property
  * Description

  ---

  *     {% section class="model-property" %}
  {% icon name="id_card" /%}Model code

    {% /section %}

  * `gemini-transcribe-live-1`

  ---

  *     {% section class="model-property" %}
  {% icon name="save" /%}Supported data types

    {% /section %}

  *     **Inputs** Streaming audio (raw 16-bit PCM, including 8 kHz and 16 kHz)

    **Output** Streaming text transcripts (interim and finalized)


  ---

  *     {% section class="model-property" %}
  {% icon name="token_auto" /%}Token and session limits{% sup %}[[*]](/docs/tokens){% /sup %}

    {% /section %}

  *     **Input token limit** 32,768

    **Output token limit** 8,192

    **Session duration limit** Up to 10 minutes per continuous streaming session


  ---

  *     {% section class="model-property" %}
  {% icon name="handyman" /%}Capabilities

    {% /section %}

  *     {% section class="three-column-grid" %}
  {% section %}
  [**Live transcription**](/docs/live-api/live-transcribe)

  {% badge type="supported" /%}

  {% /section %}

  {% section %}
  [**Live API**](/docs/live-api)

  {% badge type="supported" /%}

  {% /section %}

  {% section %}
  [**Custom vocabulary**](/docs/live-api/live-transcribe#custom-vocabulary-biasing)

  {% badge type="supported" /%}

  {% /section %}

  {% section %}
  [**Smart transcription**](/docs/live-api/live-transcribe#smart-transcription)

  {% badge type="supported" /%}

  {% /section %}

  {% section %}
  [**Speaker diarization**](/docs/transcribe#speaker-diarization)

  {% badge type="not-supported" /%}

  {% /section %}

  {% section %}
  [**Word-level timestamps**](/docs/transcribe#word-timestamps)

  {% badge type="not-supported" /%}

  {% /section %}

  {% section %}
  [**Code execution**](/docs/code-execution)

  {% badge type="not-supported" /%}

  {% /section %}

  {% section %}
  [**Context caching**](/docs/caching)

  {% badge type="not-supported" /%}

  {% /section %}

  {% section %}
  [**File search**](/docs/file-search)

  {% badge type="not-supported" /%}

  {% /section %}

  {% section %}
  [**Function calling**](/docs/function-calling)

  {% badge type="not-supported" /%}

  {% /section %}

  {% section %}
  [**Grounding with Google Search**](/docs/google-search)

  {% badge type="not-supported" /%}

  {% /section %}

  {% section %}
  [**Image generation**](/docs/image-generation)

  {% badge type="not-supported" /%}

  {% /section %}

  {% section %}
  [**Thinking**](/docs/thinking)

  {% badge type="not-supported" /%}

  {% /section %}

    {% /section %}


  ---

  *     {% section class="model-property" %}
  {% icon name="speed" /%}Consumption options

    {% /section %}

  *     {% section class="three-column-grid" %}
  {% section %}
  [**Batch API**](/docs/batch-api)

  {% badge type="not-supported" /%}

  {% /section %}

  {% section %}
  [**Flex inference**](/docs/flex-inference)

  {% badge type="not-supported" /%}

  {% /section %}

  {% section %}
  [**Priority inference**](/docs/priority-inference)

  {% badge type="not-supported" /%}

  {% /section %}

    {% /section %}


  ---

  *     {% section class="model-property" %}
  {% icon name="123" /%}Versions

    {% /section %}

  *     Read the [model version patterns](/docs/models#model-versions) for more details.

    *     Stable: `gemini-transcribe-live-1`


  ---

  *     {% section class="model-property" %}
  {% icon name="calendar_month" /%}Latest update

    {% /section %}

  * December 2026

  ---

  *     {% section class="model-property" %}
  {% icon name="paid" /%}Pricing

    {% /section %}

  * See [Pricing](/docs/models/gemini-transcribe-live-1#pricing) below and
    [Rate limits](/docs/rate-limits#gemini-transcribe-live-1).
{% /table %}

## Pricing  {% id="pricing" %}

{% tabs %}
  {% tab title="Standard" %}
  {% table %}
  * Feature
  * Free Tier
  * Paid Tier, per 1M tokens in USD

  ---

  * Input price
  * Free of charge
  * $2.50 or $0.0038/min{% sup %}*{% /sup %} (audio)

  ---

  * Output price
  * Free of charge
  * $15.00 or $0.0026/min{% sup %}*{% /sup %} (text)

  ---

  * Used to improve our products
  * [Yes](/docs/terms)
  * [No](/docs/terms)
  {% /table %}

  {% /tab %}

{% /tabs %}

{% sup %}*{% /sup %} Estimated pricing is based on 25 audio tokens per second
for input and 175 text tokens per minute for output, for an effective blended
rate of approximately $0.0064 per min ($0.38 per hour) for Gemini Transcribe Live 1.

## Feature support and limitations  {% id="feature-support-and-limitations" %}

| Feature | Support | Notes |
| :--- | :--- | :--- |
| Language auto-detection | 88 languages | Supports multilingual audio and code-switching. |
| Audio input | 8 kHz and 16 kHz PCM | Handles telephony audio, noisy environments, short replies, and alphanumeric codes. |
| Background noise filtering | Supported | Suppresses background chatter and ignores silence. |
| Custom vocabulary | Up to 1,000 terms | Biases recognition toward domain terms and proper nouns. |
| Smart transcription and voice editing | Supported | Formats transcripts and tracks multi-turn edits with optional `source_text` (accepts up to 64 KiB, with an effective 8,192-token per-turn output cap — long documents over ~30 KiB may truncate). |
| VAD strategies | Automatic, Hybrid, Manual | Automatic VAD is enabled by default; supports `audio_stream_end` (Hybrid) and `activity_start`/`activity_end` (Manual). |
| Speaker diarization | Not supported | Use [Gemini Transcribe 1](/docs/models/gemini-transcribe-1). |
| Word-level timestamps | Not supported | Use [Gemini Transcribe 1](/docs/models/gemini-transcribe-1). |
| Session duration | 10 minutes | Reconnect to start a new session for longer streams. |

## Migrating from Gemini 3.5 Transcribe Live  {% id="migrating" %}

Gemini Transcribe Live 1 is a drop-in upgrade from
[`gemini-3.5-transcribe-live`](/docs/models/gemini-3.5-transcribe) using the
same Live API schema:

*   **Model string:** Replace `gemini-3.5-transcribe-live` with
    `gemini-transcribe-live-1`.
*   **Streaming and telephony:** Lower turn-taking latency, improved 8 kHz
    telephony and noisy-environment accuracy, and better recognition of short
    replies and alphanumeric codes.
*   **Custom vocabulary:** Supports up to 1,000 terms in `custom_vocabulary`.

## Supported languages  {% id="supported-languages" %}

Gemini Transcribe Live 1 supports automatic language detection and
code-switching across 88 languages, including the following BCP-47 locales:

| Language | BCP-47 code | Language | BCP-47 code |
| :--- | :--- | :--- | :--- |
| Afrikaans | `af-ZA` | Japanese | `ja-JP` |
| Amharic | `am-ET` | Javanese | `jv-ID` |
| Arabic (Egypt) | `ar-EG` | Kabuverdianu | `kea-CV` |
| Armenian | `hy-AM` | Kannada | `kn-IN` |
| Assamese | `as-IN` | Kazakh | `kk-KZ` |
| Azerbaijani | `az-AZ` | Korean | `ko-KR` |
| Belarusian | `be-BY` | Kyrgyz | `ky-KG` |
| Bengali (Bangladesh) | `bn-BD` | Latvian | `lv-LV` |
| Bengali (India) | `bn-IN` | Lingala | `ln-CD` |
| Bosnian | `bs-BA` | Lithuanian | `lt-LT` |
| Bulgarian | `bg-BG` | Macedonian | `mk-MK` |
| Bulgarian (Aromanian) | `rup-BG` | Malay | `ms-MY` |
| Burmese | `my-MM` | Malayalam | `ml-IN` |
| Cantonese (Traditional) | `yue-Hant-HK` | Maltese | `mt-MT` |
| Catalan | `ca-ES` | Mandarin Chinese (Simplified) | `cmn-Hans-CN` |
| Cebuano | `ceb` | Marathi | `mr-IN` |
| Central Khmer | `km-KH` | Mongolian | `mn-MN` |
| Croatian | `hr-HR` | Nepali | `ne-NP` |
| Czech | `cs-CZ` | Norwegian | `nb-NO` |
| Danish | `da-DK` | Oriya | `or-IN` |
| Dutch | `nl-NL` | Polish | `pl-PL` |
| English (Great Britain) | `en-GB` | Portuguese (Brazil) | `pt-BR` |
| English (India) | `en-IN` | Portuguese (Portugal) | `pt-PT` |
| English (United States) | `en-US` | Punjabi | `pa-IN` |
| Estonian | `et-EE` | Punjabi (Gurmukhi script) | `pa-Guru-IN` |
| Farsi | `fa-IR` | Romanian | `ro-RO` |
| Filipino | `fil-PH` | Russian | `ru-RU` |
| Finnish | `fi-FI` | Serbian | `sr-RS` |
| French | `fr-FR` | Sindhi (Arabic script) | `sd-Arab-IN` |
| Galician | `gl-ES` | Slovak | `sk-SK` |
| Georgian | `ka-GE` | Slovenian | `sl-SI` |
| German | `de-DE` | Spanish (Latin America) | `es-419` |
| Greek | `el-GR` | Spanish (United States) | `es-US` |
| Gujarati | `gu-IN` | Swahili (Kenya) | `sw-KE` |
| Hausa | `ha-NG` | Swedish | `sv-SE` |
| Hebrew | `he-IL` | Tajik | `tg-TJ` |
| Hindi | `hi-IN` | Telugu | `te-IN` |
| Hungarian | `hu-HU` | Thai | `th-TH` |
| Icelandic | `is-IS` | Turkish | `tr-TR` |
| Indonesian | `id-ID` | Ukrainian | `uk-UA` |
| Italian | `it-IT` | Uzbek | `uz-UZ` |
| Vietnamese | `vi-VN` |  |  |

