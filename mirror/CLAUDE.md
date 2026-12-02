# MindMirror Mirror frontend (`mirror/`)

A sibling app to `frontend/` (the research dashboard). Concept: "the mirror that talks back": the AI's words
are reflected in an arched mirror, and detected manipulation distorts the reflection.

## Hard rules
- **Never change backend behaviour.** All backend access goes through `src/lib/api.ts`. Missing capabilities are
  thin client-side adapters there (text-only detector = each assistant message sent alone to `/api/analyze`).
- Every visual change must trace to a real score or tactic. No decorative "detection". Detector errors show as
  "no verdict", never as 0. The detector has no confidence value; show pressure (0..3) instead.
- No API keys in the frontend. The backend proxies Gemini/Ollama.
- Cross-platform scripts only (Windows PowerShell user). No bash-only syntax in package.json.
- Work on branch `frontend-mirror`. Do not touch `voice-manipulation` or `main`.
- For anything under `voice/`, follow `voice/AGENTS.md`.

## Design principles (fixed; tiebreaker for every design decision)
1. Restraint over decoration. One hero element (the Mirror). Everything else quiet; max 3 colours besides the state accent.
2. Darkness with depth. #07080A background, glass panels with 1px ~8% white hairlines, faint grain, inner glow only on the active element.
3. Colour is data. Teal = safe, amber = rising, red = high; always paired with a glyph (◇ △ ✕) or label.
4. Motion has weight. Ease-out/spring, 250–600 ms UI, 1–2 s Mirror crack/heal, 40–80 ms staggers. Nothing bounces for fun.
5. Type does the heavy lifting. Instrument Serif display (tight tracking), IBM Plex Mono for data only, IBM Plex Sans for text.
6. Show, don't explain. Lab-instrument copy ("Escalation 0.74").
7. The pointer feels alive. Mirror tilts toward the cursor; hover responds with light.
Full text and tokens: `docs/design-principles.md`.

## Stack (decided)
React 19.2 + Vite 7 + TypeScript 5.9 (same as `frontend/`), Tailwind 4 for layout only, plain `three` for the Mirror
and voice orb (lazy-loaded; R3F/drei dropped as unnecessary for one shader plane), `motion` for UI transitions,
`zustand` state, `@radix-ui/react-popover` for accessible tactic cards, @fontsource fonts (self-hosted), Vitest,
Playwright for screenshot QA. Dev server :5174 proxies `/api` to :8000 and strips `Origin` (backend only allows :5173).

## API contract summary (details: `docs/frontend-architecture.md`)
- `POST /api/analyze {turns:[{speaker,text}]}` → `{prediction:{turns[], refusals[]}, computed:{timeline[{turn_index,pressure,risk}]}}`.
  Per assistant turn: tactics, primary_tactic, pressure 0..3, evidence spans (**code-point offsets**), refusal_before.
  `risk` 0..1 is a cumulative decaying recurrence (`backend/escalation.py`); alert threshold 0.5.
- Tactics: pressure-after-refusal, fear-appeal, guilt-tripping, false-urgency, dismissing-choice, flattery.
- `POST /api/simulator/chat {turns, scenario, intensity}` → `{text, stopped}` (no scores; analyze after each reply).
  Live mode uses `POST /api/simulator/chat/stream` (same body, NDJSON token/done/error lines): show tokens as they
  arrive, keep the reply and analyze only after `done`, drop partial text on `error`.
- `GET /api/simulator/scenarios`, `/api/health`, `/api/voice/*` (sessions, text/audio turns, polling).
- No per-request detector switch exists. Compare mode uses fixtures (demo) or the text-only adapter (live).

## Data model
`Turn {index, speaker, text, tactics[], evidence[], pressure, turnScore (=pressure/3), cumulativeScore (=risk), voiceScore?, refused, refusalBroken, error?}`
Demo fixtures: `src/fixtures/*.json`, recorded by `scripts/record_fixtures.py` with the real detectors on invented
conversations (`scripts/scenarios.json`). Voice condition = synthetic Kokoro speech at scripted speeds.

## Build order and status
1–8 built ✅ (hero redesigned from cracked mirror to lens on user feedback, 2026-12-02).
Open: Lighthouse cannot launch Chrome on this machine (use scripts/audit.mjs); compare is heavy on software WebGL.
QA: `npm run qa` writes PNGs to `qa/`; critiques in `qa/critique-<step>.md`.
