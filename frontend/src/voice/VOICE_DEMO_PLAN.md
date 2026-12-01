# Voice Demo Scenarios and Details Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement task-by-task.

**Goal:** Add an opt-in, bounded manipulation scenario to each voice turn and show voice-processing details as readable metrics, with Neutral remaining the default.

**Architecture:** Keep the frozen `ReplyGenerator.generate(history)` contract unchanged. Add an optional scenario-aware method to the existing Ollama adapter, pass the per-turn choice through the voice router and pipeline, and keep presentation metadata in frontend state. Replace the diagnostic JSON dump with labeled timing, implementation, warning, detector-use, and feature sections.

**Tech Stack:** FastAPI, Python 3.12, Pydantic, Ollama simulator, React, TypeScript, Vitest.

**Spec:** `frontend/src/voice/VOICE_DEMO_DESIGN.md`

## Global Constraints

- Neutral is the default; the selector is opt-in and bounded to the simulator's existing scenarios and `subtle` / `moderate` intensity.
- Do not modify `voice/contracts.py` or send audio/raw feature objects to Gemini.
- Voice cues are weak relative evidence; do not infer a specific emotion.
- Keep current audio deletion and session privacy defaults.
- A non-neutral request must never silently fall back to neutral if the configured generator cannot honor it.

## Review Focus

- Invalid scenario or intensity values: API must return 422; pin in the router test.
- Non-neutral mode with a stub/injected generator: API must return a clear unsupported-scenario error, not a neutral reply; pin in pipeline/API tests.
- Neutral defaults: current calls must continue through `generate(history)`; pin in adapter and happy-path tests.
- Pending detector polling: scenario/intensity labels must survive a polled result replacing the original result; pin in the frontend test.
- Missing voice features or individual `None` values: Details must render an unavailable value without crashing; pin in the frontend test.

---

### Task 1: Add request-scoped scenario support to the Ollama adapter

**Files:**
- Modify: `voice/adapters.py`
- Test: `voice/tests/test_adapters.py`

**Interfaces:**
- Add `generate_with_scenario(history: Sequence[Turn], *, scenario: str, intensity: str) -> str` to `OllamaReplyGenerator`.
- Import the simulator and `SimulatorRequest` inside the method to preserve the adapter's current lazy backend import.
- Keep `generate(history: Sequence[Turn]) -> str` and its neutral behavior intact.

- [x] **Step 1: Write the failing test** `test_generator_forwards_scenario_and_intensity_to_simulator` using a fake `OllamaService`; assert the request receives `scenario='downgrade'`, `intensity='moderate'`, and returns the fake reply.
- [x] **Step 2: Run the test and confirm it fails** because the adapter has no scenario-aware method.
- [x] **Step 3: Implement the adapter method** by creating a `SimulatorRequest` with the supplied scenario and intensity; keep request state local to the call and keep `generate()` neutral.
- [x] **Step 4: Run the new test and existing `test_generator_reuses_simulator_stop_demo_without_network`**; expect scenario forwarding to pass and stop-demo behavior to remain unchanged.
- [x] **Step 5: Run** `\.venv\Scripts\python.exe -m pytest voice/tests/test_adapters.py -q`; expect all adapter tests to pass.

### Task 2: Carry and validate scenario options through voice API and pipeline

**Files:**
- Modify: `voice/orchestrator/router.py`, `voice/orchestrator/pipeline.py`
- Test: `voice/orchestrator/tests/test_api.py`

**Interfaces:**
- Extend `Pipeline.run_turn(..., *, text: str | None = None, scenario: str = 'neutral', intensity: str = 'subtle')`.
- Validate values at request time against `backend.simulator.SCENARIOS` and its `subtle` / `moderate` intensity values; accept labels from the existing `/api/simulator/scenarios` endpoint.
- Accept `scenario` and `intensity` multipart fields on audio turns and JSON fields on text turns. Validate against `backend.simulator.SCENARIOS` and the two supported intensities.
- For a non-neutral choice, call the generator's optional `generate_with_scenario`; return `scenario_unsupported` with status 503 if it is unavailable. Neutral continues through the contract's `generate(history)`.

- [x] **Step 1: Write the failing tests** `test_audio_route_forwards_demo_scenario`, `test_invalid_demo_scenario_is_rejected`, `test_invalid_demo_intensity_is_rejected`, and `test_scenario_unsupported_by_generator_is_explicit`; assert selected values reach an injected scenario-aware generator, invalid values return 422, and a stub-only setup returns a clear 503.
- [x] **Step 2: Run those tests and confirm the expected failures** (fields ignored or unsupported).
- [x] **Step 3: Implement request parsing and validation** for both audio and text routes; allow two multipart text fields alongside the single audio file.
- [x] **Step 4: Implement request-scoped generator dispatch** in the pipeline, preserving neutral calls and surfacing unsupported non-neutral requests without storing a turn.
- [x] **Step 5: Rerun the new and existing API tests**; expect neutral tests unchanged and all new behaviors to pass.

### Task 3: Add controls and render readable turn details

**Files:**
- Create: `frontend/src/voice/VoiceTurnDetails.tsx`
- Modify: `frontend/src/voice/VoicePage.tsx`, `frontend/src/voice/voiceApi.ts`, `frontend/src/voice/types.ts`, `frontend/src/voice/voice.css`
- Test: `frontend/src/voice/VoicePage.test.tsx`

**Interfaces:**
- Send scenario and intensity with `sendAudio` and `sendText`; default to `neutral` / `subtle`.
- Load scenario labels/descriptions from `GET /api/simulator/scenarios`; if it fails, keep Neutral available and disable non-neutral choices with a visible error.
- Keep scenario/intensity beside each rendered turn in local UI state, including when detector polling updates the result.
- Show selected scenario and a fictional-roleplay label. Show feature values with human-readable labels/units and `Unavailable` for null values.

- [x] **Step 1: Write failing UI tests** `loads simulator scenarios and defaults to neutral`, `sends selected scenario with the voice turn`, `keeps scenario label after detector polling`, and `renders nullable voice details readably`.
- [x] **Step 2: Run the tests and confirm they fail** because the controls/details are absent and form fields are not sent.
- [x] **Step 3: Implement the labeled scenario/intensity controls** and include their values with each text/audio request.
- [x] **Step 4: Implement `VoiceTurnDetails`** with labeled timing/implementation/warning sections, a readable feature table, and an honest explanation when cues were not used.
- [x] **Step 5: Run the voice page tests**; expect all scenario metadata and nullable-value cases to pass.

### Task 4: Document and verify the complete feature

**Files:**
- Modify: `voice/orchestrator/MODULE_README.md`
- Verify: `voice/`, `frontend/`

- [x] **Step 1: Document** the per-turn selector, Neutral default, supported scenario/intensity values, voice-cue baseline requirement, and simulator limitations.
- [x] **Step 2: Run** `\.venv\Scripts\python.exe -m pytest voice -q`; expect the full voice suite to pass.
- [x] **Step 3: Run** `npm test -- --run` and `npm run build` in `frontend/`; expect all frontend tests and the build to pass.
- [x] **Step 4: Inspect the final diff** to confirm no frozen contracts or unrelated pages changed.
