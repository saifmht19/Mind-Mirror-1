# Kokoro speech output

Install `espeak-ng` on PATH, then install `requirements.txt` and
`requirements-voice.txt`. Kokoro 0.9.4 downloads model and voice weights from
Hugging Face on first synthesis. To prepare for offline use, run the CLI once
for each required voice while connected; keep the Hugging Face cache outside
the repository. This implementation uses the bundled espeak-ng runtime from
Misaki; a system install is still required by the project setup instructions.

```powershell
.\.venv\Scripts\python.exe -m voice.output.cli say "Hello there." --out .voice_runtime/hello.wav
.\.venv\Scripts\python.exe -m voice.output.cli say "Hello there." --play
```

The synthesizer strips markdown/code/emoji, converts URLs to "link", and splits
English sentences before passing them to Kokoro. It writes PCM16 mono WAV at
24 kHz. Streaming yields one file per sentence. Whole-text synthesis inserts
0.15 seconds between sentences. Default voice and language come from
`voice.config`; invalid speed raises ValueError and unsupported voices or
model errors raise SynthesisError. The pipeline is lazy-loaded once, and
synthesis is serialized per instance.

Verified API: Kokoro `KPipeline(lang_code=...)`, `pipeline.load_voice(voice)`,
and `pipeline(text, voice=..., speed=..., split_pattern=None)`; output records
are indexable and contain numpy audio at 24 kHz. WAV output uses SoundFile
`write(..., format="WAV", subtype="PCM_16")`.

CPU measurements, three sentences, voice `af_heart`, Windows x64, warm model:
time to first chunk 1.08 s; total 4.46 s for 5.65 s audio; RTF 0.79. With a
cold model/voice cache, first chunk was 14.10 s and total 17.05 s (RTF 3.02),
not including the separately measured initial model construction/download
(168.23 s for the first CLI run). Cold first-chunk target under 2 s is not met;
the model startup is the cause. No sound device playback test was performed.

Tests: `pytest voice -q`; real: `$env:VOICE_TEST_REAL="output"; .\.venv\Scripts\python.exe -m pytest voice -m real -q`.

## Tactic-linked delivery (`delivery.py`)

Scripted delivery profiles for the assistant's synthesized voice: `neutral`, `urgent`, `pressure`, `fear`, `guilt`,
`flattery`. Kokoro controls only speed, so pitch (librosa `pitch_shift`), loudness (normalised to a shared
reference, then the profile's gain, with a soft limiter) and phrase-level pauses are applied as post-processing.
`render(synth, text, path, profile)` writes canonical 24 kHz mono PCM16 WAV. `relative_changes` and `render_notes`
describe measured delivery against a neutral reading of the same words, as weak-evidence notes for the detector.

Assumptions: profile values are design choices for a scripted demo, not learned manipulation indicators. Measured on
real Kokoro audio (2026-12-02): urgent loudness +35%, guilt pauses +60–66% and loudness −34–37%, flattery pitch +10%.
Used by `mirror/scripts/record_fixtures.py --delivery`; the live `/api/voice` pipeline does not use it yet (needs a
contract change for a `context_delivery` detector).
