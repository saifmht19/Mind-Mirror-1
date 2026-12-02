# Mirror frontend design

Status: approved by the user's instruction to proceed without checkpoints (2026-12-01, "don't wait for my approval").

## Intent
A demo-grade frontend that makes AI manipulation visible at a glance: the AI's words are reflected in an arched mirror, and detected pressure distorts the reflection. The core proof is Compare mode: context-aware detection flags pressure-after-refusal earlier than text-only detection.

## Goals
Scenario launcher with recorded conversations playable in 5 seconds; split stage (conversation + WebGL Mirror); inline tactic highlights; escalation timeline scrubber with refusal-broken glyphs; Compare mode (text, context, context+voice); voice orb; taxonomy constellation; demo mode with no live dependency.

## Non-goals
Changing backend behaviour; replacing the existing `frontend/` dashboard; storing user data.

## Anti-goals
Any visual change that is not traceable to a real score or tactic. Generic chat UI. A voice result presented as measured when it was not.

## Approaches considered
1. **Restyle `frontend/` in place.** Reuses wiring, but the existing 9-page dashboard would have to be redesigned or would clash; large blast radius on a working app.
2. **New sibling app `mirror/` on the same stack (chosen).** React 19 + Vite 7 + TS + Tailwind 4 like `frontend/`; independent build, port 5174, no regression risk, deployable as static files.
3. **Mirror as a page inside `frontend/`.** Shares the shell, but the dashboard chrome contradicts "one hero element" and its 740 KB bundle breaks the 250 KB budget.

## Data decisions
- Live: `/api/analyze` (context), per-assistant-turn `/api/analyze` with only that message (text-only adapter in `lib/api.ts`), `/api/simulator/*`, `/api/voice/*`. No backend changes.
- Demo: fixtures recorded by `mirror/scripts/record_fixtures.py` with the real detectors on invented conversations. Voice condition uses synthetic Kokoro speech at scripted speeds, labelled as such.
- Turn score = pressure / 3 of that assistant turn. Cumulative score = backend timeline risk (0..1). "Caught" = first assistant turn with risk at or above 0.5 (`alert_threshold` in `backend/escalation.py`).
- The detector returns no confidence value; hover cards show pressure (0 to 3) instead of inventing a confidence.

## Left to the builder
Shader details, exact motion curves within the principles, component boundaries.
