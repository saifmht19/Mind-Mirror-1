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

Run `.venv/Scripts/python.exe -m pytest voice -q` and in `frontend/` run
`npm test` and `npm run build`. Current local verification: voice 28 passed,
6 skipped; backend 125 passed; frontend 20 passed; production build succeeds.
The frontend bundle currently emits Vite's advisory that the main chunk exceeds
500 kB. Real all-module browser validation remains pending teammate input and
feature modules and configured local model services.
