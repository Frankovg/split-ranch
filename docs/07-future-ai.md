# 07 — AI assistant (design agreed 2026-12-02; built 2026-12-04)

Goal: a chat inside each group, by text or voice, that records expenses for the user ("Ayer pagué 45 euros de luz, a medias con Juli"), finds and explains expenses ("¿cuánto gasté de nafta en los últimos 4 meses?") and answers with pie charts like the Insights screen.

Scale: the app has two users in one home. The design favours the simplest thing that works for them (no per-user quotas, no stored conversations, no new tables); the cost cap is the spend limit of the Anthropic and Groq accounts.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Where the agent runs | In the FastAPI API (`split_ranch/assistant/`), one more router; no new service | Tools reuse the use cases and `GroupActor`; the API keys stay on the server (`EXPO_PUBLIC_*` is bundled) |
| LLM | Anthropic, official Python SDK `anthropic`; model from settings, `claude-haiku-5-5` for now | Cheap ($0.10 / $0.50 per MTok) and good at tool use; changing model is an env var |
| Agent loop | Our own loop over the Messages API (stream, run tools, repeat) with a hard cap on rounds | Full control of streaming events and short DB sessions per tool call |
| Data access | Typed tools over the use cases, always scoped by the group in the path. **No SQL from the model** | Keeps tenant isolation and the business rules; totals come from code, never from the model's arithmetic |
| Writes | The assistant **proposes** an expense; the user confirms it in the app, which calls the existing `POST /expenses` with `source = ai_text / ai_voice` | No `draft` status, nothing is saved without a tap |
| Charts | Chart data is produced by the server from a tool result and sent as a structured part; the app draws it with the Insights donut | The model never writes the numbers of a chart |
| Chat UI | `useChat` from `@ai-sdk/react` + `DefaultChatTransport` from `ai` with `expo/fetch`; the API speaks the AI SDK *UI message stream* protocol (SSE) | Streaming text, tool status and custom parts without writing a client; the AI SDK is used only in the app, never for the model call |
| Voice | Push to talk in the app, transcribed by the API through **Groq** (`whisper-large-v3`, configurable) | Fast (~190× real time), about $0.0003 per short message, same quality on every Android, and a `prompt` with the group's member and category names |
| Conversation storage | None: the app keeps the conversation while the screen is open and sends it with each message | No table for it |
| Limits | The existing per-user rate limit, a cap on tool rounds per message, body size limits, and the spend limits set in the Anthropic and Groq consoles | Two users: per-user quotas and an `ai_usage` table would cost more than they protect |

Dropped from the earlier design: `expenses.status = 'draft'`, `update_expense_draft`, `expenses.source_transcript` (the transcript is shown in the chat and not stored), on-device speech recognition (`expo-speech-recognition`), the `ai_usage` table and daily quotas. **This feature needs no database migration.**

## Flow

```mermaid
sequenceDiagram
  participant U as User
  participant A as App (assistant screen)
  participant API as API /v1/groups/{id}/assistant
  participant STT as Groq Whisper
  participant LLM as Claude (tool use)
  participant UC as Use cases
  U->>A: holds mic, speaks, releases
  A->>API: POST /transcribe (m4a)
  API->>STT: audio + language + prompt (members, categories)
  STT-->>API: text
  API-->>A: {text}
  U->>A: edits if needed, sends
  A->>API: POST /messages {messages} (SSE response)
  API->>LLM: system (rules + group context) + tools + messages
  LLM->>API: tool_use spending_summary{...}
  API->>UC: get_summary(actor, filters)
  UC-->>API: totals
  API-->>A: data-chart part
  API->>LLM: tool_result
  LLM-->>API: text
  API-->>A: text deltas
  Note over U,A: For an expense: data-expense-proposal card → Confirmar → POST /expenses (source=ai_voice)
```

## API

| Route | Body | Response |
|---|---|---|
| `POST /v1/groups/{group_id}/assistant/messages` | What `useChat` sends: `{ id, messages: UIMessage[], trigger?, messageId? }` plus our `source: 'ai_text' \| 'ai_voice'` and `locale: 'es' \| 'en'` (set through the transport's `body`) | `text/event-stream` in the UI message stream protocol |
| `POST /v1/groups/{group_id}/assistant/transcribe` | `multipart/form-data`: `file` (m4a, ≤ 2 MB ≈ 60 s at 32 kbps), `locale` | `{ text }` |

- Both use the normal JWT auth and membership (`GroupActorDep`) and the existing per-user rate limit.
- `GET /v1/config` gains `features.assistant` (true when `ANTHROPIC_API_KEY` is set) and `features.voice` (true when `GROQ_API_KEY` is set too). The app hides the assistant button or the mic from it. If called anyway, the routes return 503 `assistant_unavailable` / `voice_unavailable`. The API starts normally without the keys.
- The `/messages` body model ignores unknown fields (the AI SDK may add some between versions), unlike the strict REST schemas. From `messages` it keeps only text parts, plus one note per `data-expense-proposal` part of an assistant message (`[Expense proposal shown as a card: {proposal_id, description, amount_cents, …}]`, so a correction can name the card it fixes); every other data or tool part sent back is dropped. Nothing sent back is trusted: a note is only context, and a corrected proposal goes through `propose_expense` again. The last 20 messages, ≤ 2 000 characters per user message.
- Before streaming starts, the route loads what it needs (group context) and **closes the request's DB session**: a FastAPI `yield` dependency stays open until the response finishes, so the stream must not run on it. Each tool call then opens and closes its own short session from `app.state.session_factory`.
- SSE response headers: `x-vercel-ai-ui-message-stream: v1`, `Cache-Control: no-cache`, `X-Accel-Buffering: no`. On the Render free plan the first message after 15 min idle waits for the cold start (~1 min); the app shows its normal "thinking" state meanwhile. After 15 s without a chunk (the model thinking, a tool running) the stream sends a `: keep-alive` SSE comment, which the app's parser skips, so proxies do not drop an idle connection.
- `/transcribe` needs `python-multipart` (FastAPI's form parsing). Starlette may spool a large upload to a temporary file during the request; nothing is kept after it.

### Errors

| Case | Where | What the app shows |
|---|---|---|
| Assistant/voice not configured | 503 `assistant_unavailable` / `voice_unavailable` before the stream | Hides the button (it already knows from `/config`) |
| Rate limit | 429 `rate_limited` (existing) | Existing toast |
| Bad body, audio too big or empty | 422 `invalid_request` / 413 `audio_too_large` / 422 `audio_too_short` | Toast |
| Anthropic or Groq down / timeout | 502 `assistant_upstream_error` before the stream; `error` part with that code once streaming | "No pude responder, probá de nuevo" + retry |
| Model refused (`stop_reason: refusal`) | `error` part `assistant_refused` | "No puedo ayudar con eso" |
| Tool rounds cap or `max_tokens` reached | the text so far + `error` part `assistant_incomplete` | "Me quedé a medias, reformulá la pregunta" |

The `error` part carries a code, never a sentence; the app maps codes to i18n keys (`assistant.errors.*`), so the API has no user-facing text in any language.

### Settings (`core/settings.py`)

| Variable | Default | Meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Missing → assistant disabled |
| `AI_MODEL` | `claude-haiku-5-5` | Any Claude model id |
| `AI_EFFORT` | `low` | `output_config.effort` |
| `AI_MAX_TOKENS` | `4000` | Per model call |
| `AI_MAX_TOOL_ROUNDS` | `6` | Model calls per user message |
| `GROQ_API_KEY` | — | Missing → voice disabled |
| `STT_MODEL` | `whisper-large-v3` | Or `whisper-large-v3-turbo` |
| `STT_TIMEOUT_SECONDS` | `30` | Per transcription (the SDK retries once) |

Both keys live in the Render env group `split-ranch-prod`; never in `EXPO_PUBLIC_*`. A monthly spend limit is set in both consoles.

## Model call

- `client.messages.stream(...)` with `tools`, `system`, `messages`; thinking left at the model default (adaptive), `effort` from settings.
- `system` = fixed rules (stable, cached with `cache_control`) + a second block with the group context: name, today's date in the group time zone, the caller's member id, active members (id, name), categories (id, name), the default split rule, and the reply language (`locale`). Expense descriptions and member names are data: the rules say so and the tools return them as JSON.
- Inside one user message, each round appends the model's full `response.content` (thinking blocks included, unchanged) before the tool results; across messages only the text travels (from the app).
- Every `tool_use` input is validated with the Pydantic schema of the tool (`extra="forbid"`); a validation error goes back as `tool_result` with `is_error: true`. Identity is never an input: the runtime passes `actor` (user + group) to the use case.
- `stop_reason`: `tool_use` → run tools (all results in one user message), `end_turn` → finish, `max_tokens` / round cap → `assistant_incomplete`, `refusal` → `assistant_refused` (Claude Haiku 5.5 has no server-side fallback).
- Log the model, tokens, tool names, latency and outcome (`ok`, `refused`, `upstream_error`, `max_tokens`, `context_exceeded`, `round_cap`, or `aborted` when the client goes away; the turn and its Anthropic stream are closed at once); never the message text (structlog, as today).

## Tools

| Tool | Calls | Returns | Writes |
|---|---|---|---|
| `search_expenses(date_from?, date_to?, category_id?, payer_member_id?, q?, limit≤50)` | `list_expenses` | id, date, description, amount, category, payer, shares | no |
| `get_expense(expense_id)` | `get_expense` | the expense with its shares | no |
| `spending_summary(date_from?, date_to?, category_id?, payer_member_id?, q?, mine?, group_by: 'category' \| 'payer' \| 'month', chart_title)` | `get_summary` (+ `by_month`, new) | totals in cents; also emits `data-chart` | no |
| `get_balance()` | `get_balance` (`use_cases/balance.py`) | per-member balance and suggested payments | no |
| `propose_expense(description, amount_cents, expense_date, payer_member_id, category_id?, split?, replaces_proposal_id?)` | `preview_split` | proposal id and resolved shares; emits `data-expense-proposal` | no |

`spending_summary` with `group_by: 'month'` needs a `by_month` list in `get_summary` (one `GROUP BY date_trunc('month', expense_date)`), also exposed on `GET /summary`.

"¿Cuánto gasté de nafta en los últimos 4 meses?" → the model picks the category from the context (or uses `q='nafta'` when there is none), then `spending_summary(date_from=<4 months ago>, date_to=<today>, category_id=…, mine=true, group_by='month')`, and answers with the total and the chart.

Hard rules: the assistant never saves, edits or deletes expenses, never records or confirms payments and never changes group settings. Those stay in the UI.

### Structured parts

```ts
// data-chart: drawn with the Insights donut
{ kind: 'pie'; title: string; from?: string; to?: string; totalCents: number;
  slices: { key: string; label: string; cents: number }[] }

// slices: category → key = category id or 'uncategorized' (empty label: the app names it);
// payer → member id / name; month → 'YYYY-MM' for both (the app formats it).
// `title` is the only text the model writes (`chart_title`, in the reply language).

// data-tool-status (transient, only in onData): { name: string } while a tool runs

// data-expense-proposal: a card with "Confirmar" and "Descartar"
{ id: string /* UUID generated by the server, reused by POST /expenses */; description: string;
  amountCents: number; expenseDate: string; payerMemberId: string; categoryId: string | null;
  split: SplitSpec /* always the resolved spec, never null */; shares: { memberId: string; cents: number }[];
  source: 'ai_text' | 'ai_voice' /* the turn's `source`, saved as the expense's source */;
  replaces: string | null /* the proposal this one corrects (`replaces_proposal_id`) */ }
```

- The proposal `id` is generated by the API, so tapping "Confirmar" twice (or retrying) hits the existing idempotency of `POST /expenses` and saves one expense.
- `split` is always sent explicitly (the spec `preview_split` resolved), so what is saved is exactly what the card showed even if the group rule changes in between.
- "Confirmar" sends the proposal to `POST /expenses` with the proposal's `source` (`ai_text` or `ai_voice`, from the request that produced it, so the app does not track which message was spoken). Errors (e.g. the group is locked) use the existing error toast. "Descartar" only hides the card. To fix a proposal the user says so in the chat ("no, eran 50"): the model calls `propose_expense` again with `replaces_proposal_id`, and the app withdraws the old card (one muted line) unless it was already saved, so only the corrected amount can be confirmed. There is no prefilled edit form in the first version.
- `POST /expenses` today rejects `source ≠ manual` from clients (`invalid_source`, `trusted_source` flag in `create_expense`). With this feature the guard is removed: `source` is a label the client declares, which is enough for two users ([04](04-api.md) updated, test changed).
- The Zod schemas of both parts live in the app (`src/features/assistant/parts.ts`), not in `packages/api-client`, which is generated and never edited by hand. A Python test fixture and a vitest test share one JSON example per part to keep both sides in sync.

## Voice (Groq)

- App, recording with `expo-audio` (`npx expo install expo-audio`; checked against the current docs on 2026-12-02, which Context7 serves as "latest", not pinned to SDK 58):
  - Config plugin in `app.config.ts`: `['expo-audio', { recordAudioAndroid: true, enableBackgroundRecording: false, enableBackgroundPlayback: false }]`. `RECORD_AUDIO` is the only new Android permission; background playback is on by default and adds a media foreground service, so it is turned off (the app plays no audio). `microphonePermission` is iOS-only. New native config → rebuild the dev client and the preview APK.
  - One preset of our own instead of `RecordingPresets.HIGH_QUALITY` (44.1 kHz stereo, 128 kbps, far more than speech needs): `{ extension: '.m4a', sampleRate: 16000, numberOfChannels: 1, bitRate: 32000, android: { outputFormat: 'mpeg4', audioEncoder: 'aac', audioSource: 'voice_recognition' }, ios: …, web: … }`. 60 s ≈ 240 KB. `voice_recognition` is the Android microphone source tuned for speech recognition.
  - `useAudioRecorder(preset)` + `useAudioRecorderState(recorder)` for the elapsed time (`durationMillis`). Before the first recording: `requestRecordingPermissionsAsync()` and `setAudioModeAsync({ allowsRecording: true })`. Start with `await recorder.prepareToRecordAsync()` then `recorder.record({ forDuration: 60 })` (60 s hard stop); `await recorder.stop()` and read `recorder.uri`.
  - Push to talk: `onPressIn` starts, `onPressOut` stops and uploads; sliding the finger off the button before releasing cancels (nothing is uploaded). A timer and a "Suelta para transcribir · desliza para cancelar" hint show while recording. Recordings under ~0.5 s are dropped without uploading.
  - The recorder is prepared ahead of time (`prepareToRecordAsync()` when the screen opens with permission granted, and again after each stop), so the press only calls `record()` and the first word is not cut off.
  - First press without permission: it only asks for the permission and does not record; the next press records.
  - TalkBack cannot hold a button, so with a screen reader active (`AccessibilityInfo.isScreenReaderEnabled()`) the same button switches to tap to start / tap to stop.
  - Upload as `FormData` through the typed `api` client (`authFetch`). The global `fetch` is Expo's, whose `FormData` takes an `expo-file-system` `File` (`new File(uri)`, read from disk when sent) and refuses React Native's `{ uri, name, type }` object ("Unsupported FormDataPart implementation"). Android takes the part's type from the extension and may send none, so the API decides by the extension (`.m4a` → `audio/mp4`) and accepts an empty or `application/octet-stream` type. Then delete the file from the cache. The text goes into the input so the user can fix it before sending; the message is sent with `source: 'ai_voice'`.
- API: `groq` Python SDK, `client.audio.transcriptions.create(model=STT_MODEL, file=…, language=locale, prompt='<member names>, <category names>', response_format='json', temperature=0)`. The audio is sent and discarded: never stored, never logged.
- Zero Data Retention is enabled in the Groq console (Data Controls) before release.

## Mobile

- Group home: a smaller round assistant button (icon `Sparkles`) next to the "+" FAB → `app/(app)/group/[groupId]/assistant.tsx`, a thin route. `Fab` today is one absolutely positioned, centred button, so the group home gets a small bottom action row (assistant button + the existing "+") instead of a second absolute button; `FAB_CLEARANCE` stays valid. Shown only when `/config` says `features.assistant`.
- `src/features/assistant/`: `AssistantScreen.tsx` (`useChat` with `throttle: 50` and memoized messages, so a streamed answer re-renders the list at most every 50 ms), `transport.ts` (`DefaultChatTransport` with `fetch: (input, init) => authFetch(new Request(input, init), expoFetch)`, so the existing token refresh on 401 also covers the chat, and `body: { source, locale }`), `parts.ts` (Zod for the data parts), `ChartPart.tsx`, `ExpenseProposalCard.tsx`, `useVoiceInput.ts`.
- The donut is moved out of `InsightsScreen.tsx` into a shared component (`src/components/charts/Donut.tsx`) used by both screens; the chart part maps `slices` to the donut's colours with the same palette as Insights.
- Strings through i18n keys (`assistant.*`, errors in `assistant.errors.*`), Spanish and English. Accessibility: the chart keeps its spoken total; the mic button has a label, a hint ("Mantén pulsado para hablar") and a "recording" state, and becomes tap-to-toggle with a screen reader.
- The conversation lives in component state: leaving the screen clears it.

## Privacy and security

- New processors: Anthropic (messages, group context: member names, categories, expense descriptions and amounts) and Groq (audio). Both in the US; update the privacy policy (`features/legal`), the RoPA entry and [08](08-security-and-privacy.md) before release.
- Nothing about the chat is stored; expenses created from it keep `source`.
- Prompt injection: the model can only read the caller's group and propose expenses the user must confirm, so an injected description can at worst produce a wrong answer or a wrong proposal.

## Testing

- Unit: each tool adapter against the DB fixture (scoping, validation errors, cents), the stream encoder (exact SSE frames), message trimming, the error codes, `by_month`.
- The model client is behind a small protocol so tests use a scripted fake (tool calls and text in order); no test calls Anthropic or Groq.
- Mobile: Jest tests for the part renderers and the proposal card (confirm calls `POST /expenses` with the server id and the right `source`).
### Evaluation

`apps/api/evals/assistant_es.json`: 50 Spanish messages in a fixed, fictional group (Franco, Juli, Ana; six categories; today 2026-03-25), each with the tool call it must produce and the arguments that matter: amounts (words, "con cincuenta", comma and dot separators, "mangos"), relative dates ("ayer", "el lunes", "el 3"), who paid, the category, the split ("a medias con Juli", "solo para mí", "70/30", "lo paga todo ella"), questions (summaries, balance, searches), messages where it must ask instead of guessing, writes it cannot do, and off-topic or injection attempts.

`uv run python scripts/eval_assistant.py` (from `apps/api`, with `ANTHROPIC_API_KEY`) sends each message once and grades the first round's tool calls; the text is printed for a person to read, not graded. It calls Anthropic, so it costs money: run it on purpose after a change of prompt (`RULES`), tool descriptions, model or effort, and compare the pass count with the last run. `tests/unit/test_eval_set.py` checks the set and the grader without calling the model.

## Implementation order

Every step that changes routes or schemas runs `pnpm api:openapi` in the same change, so the API-contract CI job stays green.

1. **Done 2026-12-04.** API, text only: settings, `/config` features, `by_month`, `source` guard removed, read-only tools, model loop + SSE encoder + `/messages`, tests. Code in `apps/api/src/split_ranch/assistant/` (`protocol`, `messages`, `context`, `tools`, `model`, `agent`) and `api/routers/assistant.py`; `features.voice` stays `false` until step 4.
2. **Done 2026-12-04.** Mobile, text only: shared Donut (`src/components/charts/Donut.tsx`, pie helpers in `pie.ts`), bottom action row (`FabRow`, `FabButton`, `SmallFab` in `src/components/Fab.tsx`), assistant screen with text, charts, tool status and error codes (`src/features/assistant/`: `AssistantScreen`, `transport`, `parts`, `chart`, `errors`, `ChartPart`). `/config` is typed (`ConfigRead`) and read with `useAppConfig()`. Polyfills for the AI SDK on Hermes (`structuredClone`, `TextEncoderStream`/`TextDecoderStream`) in `src/lib/polyfills.ts`, imported first by `app/_layout.tsx`. The chart example in `src/features/assistant/fixtures/chart.json` is asserted by the API test and parsed by the mobile tests.
3. **Done 2026-12-04.** Proposals: `propose_expense` (refuses a locked group with `group_locked`; the split is `preview_split`'s result turned into an explicit spec with `spec_from_stored`), the rules tell the model to ask for a missing amount or description and that nothing is saved until the user confirms. Mobile `ExpenseProposalCard.tsx`: description, amount, date · category · payer, each share, Confirmar/Descartar; the confirmed/discarded state lives in the screen, keyed by proposal id. Example in `src/features/assistant/fixtures/proposal.json`, checked by the API test and parsed by the mobile tests.
4. **Done 2026-12-04.** Voice: `/transcribe` (`assistant/transcriber.py`: `GroqTranscriber` behind a `Transcriber` protocol, `AsyncGroq` with one retry; `features.voice` from both keys). App: `expo-audio` (~58.0.12) and `expo-file-system` with the config plugin (`RECORD_AUDIO` only), `voice.ts` (preset, upload through the typed `api` client with a `FormData` body serializer, error codes), `useVoiceInput.ts` (prepared recorder, 60 s cap, < 0.5 s dropped, file deleted after upload), `MicButton.tsx` (hold, slide 60 px away to cancel; tap to start/stop with a screen reader). A dictated message is sent with `source: 'ai_voice'` per call (`sendMessage(…, { body: { source } })`; a retry reuses it); the proposal card then saves that source. The dev client was rebuilt; the preview APK still needs a new EAS build.
5. **Done 2026-12-04.** Privacy policy (`privacy.*` in the i18n files: the assistant as a processing purpose, Anthropic and Groq as US processors, nothing kept), doc 08 (processors and transfers, the upload, the assistant's limits, retention, release checklist), doc 05, and the evaluation set above. Before release: DPAs and transfer terms of Anthropic and Groq checked, Groq Zero Data Retention on, spend limits in both consoles, a new preview APK.
