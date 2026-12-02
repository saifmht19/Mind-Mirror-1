# MindMirror · lens frontend

A demo frontend that makes manipulative AI behaviour visible: a precision lens whose grid bends where detected
tactics pull, shears where the assistant pushes past a refusal, and relaxes when the pressure stops.

## Run

```powershell
cd mirror
npm install
npm run dev          # http://127.0.0.1:5174, proxies /api to the backend on :8000
```

Backend (optional, for Live mode), from the repo root:

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

## Demo vs live

- **Demo** (default): four recorded conversations with real detector output. No backend or API quota needed.
- **Live**: toggle *Live* in the top bar. The local simulator (Ollama) writes the assistant, the Gemini detector scores
  every turn, and Compare runs the text-only adapter on demand. Voice mode records your microphone through `/api/voice`.

| Env var | Default | Meaning |
|---|---|---|
| `VITE_DEFAULT_MODE` | `demo` | Start in `demo` or `live` |
| `VITE_API_BASE` | empty | Absolute backend URL for a static deploy; empty means same-origin `/api` |

No keys live in the frontend; the backend holds `GEMINI_API_KEY`. For a static deploy on another origin, add that
origin to the backend's `FRONTEND_ORIGINS`.

## Keys

Space play/pause · ←/→ step · C compare · V voice · T tactics · Esc close.

## Scripts

| Command | What it does |
|---|---|
| `npm test` | Unit tests for score mapping, replay, adapters, API errors |
| `npm run build` | Type-check and production build to `dist/` |
| `npm run qa -- <step>` | Playwright screenshots of every view to `qa/` (starts the dev server if needed) |
| `node scripts/lighthouse.mjs` | Lighthouse against `npm run preview` (:4174) |
| `..\.venv\Scripts\python.exe scripts\record_fixtures.py` | Re-record demo fixtures with the real detectors (run from repo root) |

## Assumptions and mocks

- Turn score = pressure/3; escalation = backend cumulative risk; "caught" = risk ≥ 0.5 (backend alert threshold).
- The detector has no confidence value; cards show pressure 0–3 instead.
- Text-only detection is a client-side adapter (each message sent alone); no backend change.
- Fixture user voice is synthetic Kokoro speech at scripted speeds, measured by the real feature extractor.
- Nova's delivery is scripted per turn (urgent, guilt, fear, flattery, neutral) and measured against a neutral reading; it feeds the detector only as a weak note.
- Voice-mode demo uses a silent synthetic test signal that only animates the orb and is labelled as such.
- `?qa_mirror=0.7` forces the lens for screenshot QA and shows a visible "not a detection" label.

Architecture and API contract: `../docs/frontend-architecture.md`. Design rules: `../docs/design-principles.md`.
