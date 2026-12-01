# SDD ledger — plan: frontend/src/voice/VOICE_DEMO_PLAN.md

Preflight: current branch is `voice-manipulation`, not `main`/`master`; remain in the current checkout to preserve the user's pending integration work.

Preflight interface: Task 1 provides `OllamaReplyGenerator.generate_with_scenario(history, *, scenario, intensity)`; Task 2 calls it only for non-neutral scenarios. Confirmed compatible with the approved design and frozen `ReplyGenerator.generate(history)` contract.

Preflight interface: Task 2 accepts validated `scenario` and `intensity` on audio and text requests; Task 3 sends those names and keeps their values next to each UI turn. Confirmed compatible.

Ruling: The local `executing-plans` helper scripts are not installed, and `voice/AGENTS.md` limits artifacts to M4-owned directories. Use the approved plan directly and keep this ledger in `frontend/src/voice/` instead of the default `.superpowers/sdd/` workspace — this preserves the repository's ownership boundary; the cost if wrong is less automation around progress bookkeeping, covered by task-by-task ledger entries and test output.

Ruling: Keep simulator imports lazy inside `OllamaReplyGenerator.generate_with_scenario` and use string arguments at the adapter/pipeline boundary — importing `backend.simulator` at module load would instantiate its service while importing voice adapters; the cost if wrong is weaker static narrowing, mitigated by strict request validation against the simulator's declared choices.

## Tasks

- [x] Task 1: Adapter scenario support — `pytest voice/tests/test_adapters.py -q` → 8 passed (outside sandbox for local asyncio socketpair).
- [x] Task 2: API and pipeline forwarding/validation — voice API tests passed (17 tests).
- [x] Task 3: UI selector and readable details — focused page tests passed (8 tests).
- [x] Task 4: Module documentation and full verification — full voice suite passed (111 passed, 9 skipped); full frontend suite passed (29 tests); production build passed.

Ruling: The existing parallel-processing timing assertion failed once in the full voice suite (`901.9 ms` against a `600 ms` threshold), while the same test passed alone and the complete suite passed on a second sequential run. Leave its unrelated timing threshold unchanged; the cost if wrong is an intermittent suite failure on slower hosts.

Verification: `.venv/Scripts/python.exe -m pytest voice -q` → 111 passed, 9 skipped; `npm test -- --run` → 29 passed; `npm run build` → success with Vite's large-chunk advisory; `git diff --check` reports pre-existing trailing whitespace in `.gitignore` only.

## Follow-up: live `bad_audio` report

The live page showed a generic `bad audio` after Stop. `/api/voice/health` confirmed real input plus FFmpeg. A generated WebM with the exact browser multipart shape passes the route and FFmpeg normalization when inference components are stubbed. The previously captured user clip is not retained (`VOICE_KEEP_USER_AUDIO=0`) and was not inspected.

Ruling: Add only capture byte-count/MIME metadata in the UI and sanitized decoder/request errors in the API, while logging the server-side exception. This lets the user and backend identify empty or malformed captures without storing/logging audio content; cost if wrong is that the next retry may still need further diagnosis.

The running API process had no autoreload; the first restart attempt used its Codex-runtime interpreter, which did not include Uvicorn. It was replaced with the project `.venv` interpreter and `/api/voice/health` now responds. The browser page was refreshed, which reset the volatile voice session and local consent checkbox. A synthetic invalid-audio probe now returns a safe decoder-specific detail and writes the FFmpeg exception to the temporary backend log.

Follow-up verification: full voice suite 112 passed, 9 skipped; frontend 30 passed; production build passed with the existing bundle-size advisory. The actual microphone clip still needs one user-driven retry to identify its capture size/type and, if malformed, the associated decoder error.

Final review: fresh read-only review of the scoped Voice integration found no Critical or Important issues; ready to land. Minor deferred findings: add a frontend regression test for `user_turn.voice: null`; add text-route coverage for invalid scenario/intensity and unsupported non-neutral generator. No production fix requested.

Final: Ruling: Keep the review scoped to the approved Voice demo files and leave other existing dirty/untracked integration changes untouched — they predate this feature and are outside its acceptance criteria — cost if wrong: an unrelated integration issue may remain undiscovered.

Final: Ruling: Do not run real Ollama/Gemini inference as part of automated verification — behavior is validated with local fakes and the app has no user-provided service confirmation in this run — cost if wrong: local model availability or model-specific replies may differ at demonstration time.

Final: Ruling: Leave session lifecycle, TTS storage, and unrelated detector internals outside this review — the approved change passes request options through the existing pipeline and does not alter those mechanisms — cost if wrong: an existing defect in those paths would remain outside this feature review.
