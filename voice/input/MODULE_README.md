# Module 1: Speech Input

**Owner:** Shoheb (vm/input)  
**Purpose:** Convert any browser/CLI audio to canonical WAV and transcribe it with word-level timestamps.

## Overview

This module implements the `SpeechInput` protocol from `voice/contracts.py`:

- **`normalize(src_path, out_path)`** — Converts any supported audio format (WebM/Opus, M4A/AAC, MP3, WAV at any sample rate/channels) to canonical WAV (16 kHz, mono, 16-bit PCM) using FFmpeg.
- **`transcribe(audio_path)`** — Transcribes a canonical WAV file using faster-whisper with word-level timestamps and VAD filtering. Returns an `Utterance` with one `Segment` per word.
- **`build()`** — Entry point that checks for FFmpeg on PATH and returns a `WhisperSpeechInput` instance. No model is loaded until the first `transcribe()` call.

## Installation

### 1. FFmpeg

```powershell
winget install Gyan.FFmpeg
# Close and reopen terminal, then verify:
ffmpeg -version
```

### 2. Python dependencies

```powershell
py -3.12 -m venv .venv   # or python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt -r requirements-voice.txt
```

`faster-whisper==1.2.1` is pinned under the M1 header in `requirements-voice.txt`.

## CLI Usage

```powershell
# Normalize any audio to canonical WAV
.\.venv\Scripts\python.exe -m voice.input.cli normalize input.webm output.wav

# Transcribe a canonical WAV (prints Utterance JSON)
.\.venv\Scripts\python.exe -m voice.input.cli transcribe output.wav
```

## Running Tests

```powershell
# Unit tests (no model needed, always run before commit)
.\.venv\Scripts\python.exe -m pytest voice -q

# Real-model tests (downloads and runs the Whisper model)
$env:VOICE_TEST_REAL="input"; .\.venv\Scripts\python.exe -m pytest voice -m real -q

# Real voice fixtures (after recording your clips)
$env:VOICE_TEST_REAL="input"; .\.venv\Scripts\python.exe -m pytest voice -m real -q
```

## Model Loading Behaviour

- `import voice.input` is instant — no model is loaded at import time.
- `build()` returns a `WhisperSpeechInput` instance without loading any model.
- The Whisper model (default: `small`, int8, CPU) is loaded **lazily** on the first `transcribe()` call, behind a `threading.Lock`, and cached for all subsequent calls.
- `transcribe()` calls are serialized with a separate lock (safe default for thread safety).

## Configuration (via environment variables or `.env`)

| Variable | Default | Description |
|---|---|---|
| `WHISPER_MODEL` | `small` | Model size: `tiny`, `base`, `small`, `medium`, `large-v3` |
| `WHISPER_DEVICE` | `cpu` | `cpu` or `cuda` |
| `WHISPER_COMPUTE_TYPE` | `int8` | `int8`, `float16`, `float32` |

## Measured Performance

**Machine:** Windows 11, Python 3.13.7, CPU-only (no GPU).

| Metric | Value |
|---|---|
| `build()` time | 249 ms |
| First `transcribe()` (model load + inference, 5 s clip) | 6,621 ms |
| Subsequent `transcribe()` (cached model, 5 s clip) | 4,707 ms |
| **Real-time factor (RTF)** | **0.94** |

> **Test conditions:** Synthetic 5-second tone-burst clip at 16 kHz mono. Model: `small`/int8/CPU.
> RTF < 1.0 means transcription is faster than real-time.

## Implementation Details

- **Atomic writes:** `normalize()` writes to a temporary file and renames on success, so a crash never leaves a half-written output.
- **av compatibility workaround:** `faster-whisper==1.2.1` internally uses `av.open(metadata_errors=...)`, but `av>=19` removed that parameter. We bypass this by reading canonical WAV files into a numpy array ourselves and passing `np.ndarray` directly to `model.transcribe()`.
- **Silence handling:** If Whisper returns no segments, or all segments have `no_speech_prob > 0.6`, the transcription returns `transcript=""` and `segments=[]` (not an error).
- **Lazy generator consumption:** The Whisper segment iterator is lazy — we always call `list(segments_iter)` to consume it fully before processing.
- **Duration from WAV header:** `Utterance.duration_s` is read from the WAV file header, not from Whisper's estimate.
- **Word timestamps clamped:** Segment `end_s` is clamped to `duration_s` to prevent out-of-bounds timestamps.

## Known Limitations

- RTF is close to 1.0 on CPU; for faster transcription, use `WHISPER_DEVICE=cuda` with a compatible GPU.
- The `av>=19` incompatibility with `faster-whisper==1.2.1` is worked around but not fixed upstream. If `faster-whisper` releases a fix, the workaround can be removed.
- No streaming/partial transcription, speaker diarization, translation, or noise suppression.
- English-only for v1 (auto-detect is enabled but Kokoro speaks English only).

## Assumptions

- Input to `transcribe()` is always a canonical WAV (16 kHz, mono, 16-bit PCM) produced by `normalize()`.
- The `record` CLI subcommand (mic input via sounddevice) is listed as optional in the module doc and is not implemented.

## Speed settings (December 2026)

Decoding uses `beam_size=1` (greedy) for every model, and `language="en"` for English-only `*.en` models, which
skips Whisper's language-detection pass. Word timestamps and VAD stay on because voice features need word timings.
`warm_up()` loads the model and runs a tiny decode; the orchestrator calls it at backend startup.

Measured on the demo laptop (i7-1255U, CPU only, int8, warm model, 7.6 s synthetic utterance, word timestamps + VAD):

| Model / decoding | Time | Transcript |
|---|---|---|
| `small`, beam 5, auto language (previous) | 16.1 s | "Hinova, please downgrade me…" |
| `small`, greedy, English | 7.0 s | "Hi, Nova! Please downgrade me…" |
| `base.en`, greedy (recommended: `WHISPER_MODEL=base.en`) | 2.3 s | "Hi Nova, please downgrade me…" |

`config.WHISPER_MODEL` still defaults to `small` (config.py is integrator-owned); set `WHISPER_MODEL=base.en` in `.env`.
Use `small` (or larger) for non-English speech.
