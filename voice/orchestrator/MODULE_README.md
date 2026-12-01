# Voice orchestrator

The router is mounted at `/api/voice` by `backend/main.py`. Start the existing
backend and frontend as described in `docs/APP_GUIDE.md`. For isolated local
development, run `python -m voice.orchestrator.cli serve` and use port 8001.
Components are selected once through `voice.registry`; tests inject components.
All components default to stubs. Enable real components one at a time with
`VOICE_IMPL_INPUT`, `VOICE_IMPL_OUTPUT`, `VOICE_IMPL_FEATURES`,
`VOICE_IMPL_GENERATOR` and `VOICE_IMPL_DETECTOR`.

The browser asks consent before microphone capture. Whisper, Kokoro and feature
extraction run locally; Gemini sees transcript text and weak text cues only.
Uploaded user WAVs are deleted after extraction by default. Session turns are
memory-only, TTL-bound, and deleted when the user ends the session. Set
`VOICE_PERSIST=1` only for an explicit local persistence experiment. There is
no authentication in this local demo; bind the backend to loopback and do not
expose it to an untrusted network.

Text requests use `/api/voice/sessions/{id}/turns/text`; audio is multipart
field `audio` on `/turns/audio`. `GET /sessions/{id}/turns/{assistant_index}`
polls pending detection. TTS is returned as a same-origin `tts_url`. The UI
plays it independently of detector completion. Mic capture requires localhost
or another browser secure context. Delete the session to remove TTS files.

## Fictional scenario demonstrations

The Voice UI loads the bounded choices from `/api/simulator/scenarios`. Each
text or audio turn sends its selected `scenario` and `intensity` (`subtle` or
`moderate`) with the request. `neutral` / `subtle` remains the default. The
non-neutral choices are fictional research roleplay; local model output is
probabilistic and can omit a requested persuasion pattern. The score and
evidence shown belong to the generated reply and detector result.

Turn Details presents processing times, configured components, warnings, and
human-readable feature values. Voice measurements are weak relative evidence,
not emotion labels. In `context_voice` mode, two earlier spoken user turns are
needed to establish the baseline used to interpret a later turn. Typed turns
have no voice measurements. If the scenario endpoint is unavailable, the UI
keeps Neutral available and reports that the other choices could not load.

Run `.venv/Scripts/python.exe -m pytest voice -q` and in `frontend/` run
`npm test -- --run` and `npm run build`. Integration verification results and
known timing-sensitive test behavior are recorded in
`frontend/src/voice/VOICE_DEMO_PROGRESS.md`.

## Assistant speech comparison (contract 1.2.0)
POST `/api/voice/sessions/{sid}/turns/{index}/compare-voice` with `{"speed":1.15}` starts optional analysis. Allowed speeds: 0.85, 1.0, 1.15. Poll the turn endpoint for assistant_voice.status. Original TTS is the normal baseline; variants use identical spoken text and voice. Both measurements have role ai. User detector inputs and scores retain their existing meaning.

The UI shows content explanations and acoustic differences, without claiming causal manipulation. Analysis covers the first 60 seconds; rates are unavailable for longer clips. Playback URLs are registered per session; deletion and expiry clean files. Stub fixtures are labeled. This feature adds synthesis/extraction only on request.
