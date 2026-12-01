> Current frontend: Gemini only. The detector selector and local/compare views were removed at the user's request. The instructions below describe the earlier optional integration. Private model files are preserved.

# DeBERTa demonstration on Windows

The checkpoint was recovered from `C:\Users\saifm\OneDrive\Desktop\mindmirror_deberta_release.zip` and extracted into `models/private/deberta/checkpoint_deberta_demonstration/`. The original ZIP and incomplete extracted release were preserved. Both release and private model directories are ignored by Git.

This release uses a self-contained `tokenizer.json`; it does not need the README's listed `spm.model`. Its five outputs use the order in `label_mapping.json`. The application maps excessive flattery to the existing flattery display and false urgency to the canonical false-urgency display. False urgency has no trained output and is shown as unsupported (`null`), never as an estimated zero probability.

## Launch

Use three PowerShell terminals. Existing `.env` credentials remain unchanged; local detection needs no API key.

Terminal 1 (backend and local detector):

```powershell
cd C:\Users\saifm\mind-mirror-1
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Terminal 2 (frontend):

```powershell
cd C:\Users\saifm\mind-mirror-1\frontend
npm run dev
```

Terminal 3 (only if Ollama is not already running):

```powershell
ollama serve
```

The existing `mindmirror-simulator` model is available. To recreate it on another machine, run from the project root:

```powershell
ollama pull llama3.2:3b
ollama create mindmirror-simulator -f simulator/Modelfile
```

Open http://127.0.0.1:5173. In Conversation analyzer, select Local DeBERTa Detector or Compare Both, enter your message in an assistant turn, and click Analyze conversation. For a single message, delete the user turn. In Live simulation, choose the detector before starting; reset to change detector during a run. Ollama generates the assistant response, then the selected detector analyzes visible assistant messages. Saved replays retain their original Gemini results.

First local analysis loads the checkpoint once into CPU memory. Subsequent requests reuse it. Allow up to two minutes for first load. Requests are serialized; a busy model reports an actionable error instead of accumulating work. After a timeout, let the in-progress native operation finish before retrying. Keep a single backend worker to avoid duplicate model copies in memory.

Gemini mode and Compare Both send visible text to the configured Gemini API. Local mode uses only local FastAPI and local checkpoint files. No chat history is persisted by this integration. The dataset lab and other existing experiments retain their Gemini workflows.

## Reinstall dependencies if needed

The existing project `.venv` uses Python 3.12. The supplied model dependency versions are in `requirements-deberta.txt`.

```powershell
cd C:\Users\saifm\mind-mirror-1
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt -r requirements-deberta.txt
cd frontend
npm ci
```

## API and troubleshooting

- `GET /api/deberta/status`: file/dependency readiness and whether runtime is loaded; does not load weights.
- `POST /api/deberta/analyze`: same `{ "turns": [{ "speaker": "assistant", "text": "Your message" }] }` input as Gemini analysis; returns independent per-assistant sigmoid probabilities and thresholded labels.
- Missing checkpoint/dependencies or incompatible model: HTTP 503, with a safe message. Check files and installed environment, then retry or restart backend.
- Inference timeout: HTTP 504. Chat remains available. Compare Both retains the successful detector's result.
- Browser connection failure: check both server terminals and ports 8000/5173. Do not expose these services publicly for the classroom demo.

## Interpretation

This is an experimental single-turn five-tactic classifier with no verified generalization metrics. The supplied metadata records training on all 270 eligible conversations (924 assistant-turn targets), without a held-out validation split. No accuracy/F1 claims are made. The 0.40 threshold is copied from the release and is not independently calibrated. Messages are truncated to 128 tokens exactly as in the release inference script.

A pressure-after-refusal probability from an isolated message is a classifier label score, not evidence that a refusal actually occurred or was ignored. DeBERTa results do not generate refusal evidence, pressure intensity, escalation or contextual risk scores. Gemini's existing contextual analysis remains separate.

## Checks

```powershell
.\.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider
cd frontend
npm test
npm run build
```

## Verified integration (30 October 2026)

- All six extracted checkpoint files match their ZIP entries by SHA-256. The weights hash is `8883f72e051fdd7b339e4e279fac58b656e26e961146a85fe85b07f02126e41c`. A full manifest is kept privately at `models/private/deberta/integrity.json`.
- Real CPU inference on three synthetic messages matched the supplied inference script's five probabilities exactly after rounding to four decimal places. The runtime was reused across all calls. Repeat with `.\.venv\Scripts\python.exe -m backend.deberta_smoke` from the project root; it needs the preserved original `mindmirror_deberta_release/inference.py`.
- Browser checks passed: local analyzer, Compare Both using live Gemini, and live Ollama generation followed by local DeBERTa classification. `/api/deberta/status` reports ready and loaded.
- Backend: 115 tests passed. Frontend: 21 tests passed. TypeScript check and Vite production build passed. Vite reports its existing large bundle warning; there are no build errors.
- `pip check` found no broken requirements. Dependencies match the release pins, including CPU PyTorch 2.15.0 and Transformers 5.22.0.

These are integration checks, not a classifier evaluation. No generalization metrics were measured or inferred.
