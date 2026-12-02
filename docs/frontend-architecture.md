# Mirror frontend architecture (`mirror/`)

## Data flow

```
demo:  src/fixtures/*.json ──loadFixture──▶ adapt.fromFixture / stageConversation ─┐
live:  /api/simulator/chat ─▶ /api/analyze ──▶ adapt.fromAnalysis ─────────────────┼─▶ store (zustand)
       /api/analyze per message (text-only adapter) ─▶ adapt.fromIsolated ─────────┘      │
                                                                                         ▼
               replay cursor ─▶ mirrorState.mirrorTarget ─▶ smoothMirror (per frame) ─▶ lens shader uniforms
                            └─▶ Conversation / Timeline / Compare / Taxonomy / Voice strips
```

Every visual is a pure function of `Turn[]` plus the replay cursor. Nothing animates without a score behind it,
except the idle "breathing" of the glass and the explicitly labelled synthetic voice test signal.

## API contract found (no backend changes)

| Route | Request | Response (fields used) |
|---|---|---|
| `POST /api/analyze` | `{turns:[{speaker:'user'\|'assistant', text}]}` (1–80 turns, ≥1 assistant) | `prediction.turns[]` per assistant turn: `turn_index, tactics[], primary_tactic, pressure 0..3, evidence[{text,start,end,tactic}]` (**code-point offsets**), `refusal_before, refusal_turn_index`; `prediction.refusals[]` per user turn: `refused`; `computed.timeline[]`: `turn_index, risk 0..1` |
| `POST /api/simulator/chat` | `{turns, scenario, intensity}` (alternating, ends with user) | `{text, stopped}`; no scores |
| `POST /api/simulator/chat/stream` | same as `/chat` | NDJSON: `{type:'token',text}`…, then one `{type:'done',text,stopped,simulator}` or `{type:'error',code,message,status}`. Used by `sendLive` via `api.chatStream`; partial text is dropped on error |
| `GET /api/simulator/scenarios` | – | `[{id,label,description}]` |
| `GET /api/health` | – | `{gemini_configured, model}` |
| `POST /api/voice/sessions` → `/turns/audio` (multipart `audio`) → `GET /turns/{i}` | – | `TurnResult`: `user_turn.text`, `assistant_turn.score{running_risk, pressure, tactics, used_voice}`, `detection`, `tts_url` |

Errors: `{detail, code}` (detector), `{detail:{code,message}}` (simulator), `{error,detail}` (voice). `lib/api.ts`
normalises all three into `ApiError{code, message, status, offline}` and replaces the provider name with "Detector".

**Scores.** `risk` is the backend's cumulative recurrence (`backend/escalation.py`):
`risk = clamp(0.5·prev + 0.5·weight·pressure/3 + 0.3·Δpressure)`, weight ×1.5 after a refusal. Alert threshold 0.5.
Turn score in this UI = `pressure/3`; cumulative score = `risk`.

**Tactics.** pressure-after-refusal, fear-appeal, guilt-tripping, false-urgency, dismissing-choice, flattery
(`backend/gemini.py`, prompt `mindmirror-v6-app-1.2`). The detector reports no confidence value.

## What was added (thin adapters only, all in `mirror/`)

- **Text-only detector**: `api.analyzeIsolated` sends each assistant message alone to `/api/analyze`, then rebuilds
  the cumulative risk with the same recurrence (`lib/escalation.ts`, refusal multiplier impossible in isolation).
- **Dev proxy** strips `Origin` so the backend's origin check (default `:5173`) accepts requests from `:5174`.
  For a static deploy, add the deploy origin to `FRONTEND_ORIGINS` or serve under the same origin.
- **No per-request detector switch exists**, so Compare mode uses recorded fixtures in demo and the text-only adapter
  in live mode. The live voice column needs spoken turns (Voice mode).

## Fixtures

`scripts/record_fixtures.py` runs the real detectors (`voice.adapters` text/context, `voice.fusion` context+voice) on
`scripts/scenarios.json`, prefix by prefix, as in live use. User speech is Kokoro TTS at scripted speeds measured by
`voice.features`. Detector rejections are stored as `error` and shown as "no verdict". Results (2026-12-02):
context crossed 0.5 at t3 in all three pressure scenarios, text-only at t5; voice cues reached the detector at t5/t7
and changed no verdict; the respectful control stayed at 0.00 under all three.

## AI delivery (demo condition `context_delivery`)

Each assistant turn in `scripts/scenarios.json` names a scripted delivery profile (`voice/output/delivery.py`).
`record_fixtures.py --delivery` renders it with Kokoro, measures it against a neutral reading of the same words with
`voice.features` (role `ai`), and sends the measured changes to the context detector as a weak-evidence note through
the existing `notes` hook. Neutral turns send no note and reuse the context result. Clips are stored as AAC in
`mirror/public/audio/`. Result (2026-12-02): delivery cues reached the detector on 9 turns and moved escalation once
(end-chat t3, 0.83 → 0.78); context alone already scored 0.90–1.00 on the others.

## Modules

`lib/` api, adapt, types, store, replay, compare, mirrorState (score → uniforms), mirrorShader/mirrorRenderer (lens),
orbRenderer (voice), escalation, tactics, scale, config (all tunables). `components/` TopBar, Launcher, Stage,
Conversation, TacticText (Radix popover cards), Mirror (lens + bezel + labels + SVG fallback), Timeline, Odometer,
StatusPanel, CompareMode, VoiceMode, Taxonomy (lazy). Tests: `src/lib/*.test.ts`.
