# Local integration validation — 2026-11-30

The codex/voice-integration branch combines adapters, output, features, fusion,
evaluation and orchestrator for local verification. It does not replace module
PR reviews or the required squash merges into voice-manipulation.

## Verified

- CLI pipeline completed with real output/features, stub input/generator/detector,
  detection done and no pipeline warnings. Stub input substitutes synthetic audio;
  this does not validate transcription of the provided recording.
- Combined Python suite: 215 passed, 7 skipped. Root pytest reports an unknown
  `real` marker warning; voice-specific runs use voice/pytest.ini.
- Combined real output/features suite: 3 passed, 4 skipped; upstream Torch warnings.
- Offline evaluation CLI ran on the ten invented examples and produced local reports.
- Both previously reported evaluation review issues are already fixed in 34b8bf8:
  cache persistence failures retain predictions, and Markdown includes metric
  intervals and paired differences.
- Installed SoundFile 0.14.0 passed combined real output/features checks.
  Requirements now use that single shared pin instead of conflicting M2/M3 pins.
- M1 pins record the user's validated faster-whisper 1.2.1 and PyAV 15.1.0.
  Installed versions match; pip check reports no broken requirements.
- Six local private recordings and manifest are present. Feature extraction
  succeeded on all six. Hesitant speech has more pauses and raised speech has
  greater pitch and RMS than neutral speech. Detailed measurements remain local.

## Remaining gates

- No remote input branch was found. The integration checkout still contains the
  M1 placeholder; obtaining Shoheb's implementation is necessary for real ASR.
- Real word-rate comparisons require ASR segments, not inferred timings.
- Quiet-room noise produces features under the exact prescribed energy threshold.
  This is a limitation of that definition, not proof of speech. Do not silently
  change the specified threshold. Verify that M1 rejects no-speech input before
  feature extraction in the full pipeline.
- Live Gemini/Ollama validation and the all-real browser flow remain pending.
- Fresh-environment installation, required reviews, merges, ablation results and
  final release PR remain pending. Existing per-branch frontend checks are not
  a substitute for testing the final integrated browser flow.

Recordings, manifests, generated audio and reports stay ignored and local.
The user's main checkout and unrelated DeBERTa changes are preserved.

## Checkout integration update — 2026-12-01

- The `vm/input` branch was located and its speech-input implementation is now
  included in this checkout alongside the combined adapters, output, features,
  fusion, evaluation, orchestrator, API and frontend changes.
- The initial integration smoke test used stubs. On 2026-12-01 the local `.env`
  was switched to the real input, output, feature, detector, and generator
  implementations. Ollama generated a real local reply, Kokoro synthesized a
  real WAV (2.95 s audio; 71.6 s cold-start call), and the Whisper model cache
  was confirmed present. The real browser microphone flow still needs the user
  to check the consent box and grant browser microphone access.
- With the real detector enabled, Gemini receives transcript text and a short
  text summary of voice cues when available; it never receives raw audio.
- Verification in this checkout: `pytest voice -q` (105 passed, 9 skipped),
  `pytest tests -q` (130 passed), frontend tests (24 passed), and frontend
  production build passed.
- Real ASR/TTS/feature extraction and the all-real browser path still need a
  separate machine-level run with ffmpeg, espeak-ng, model dependencies, and
  the required local models available.
