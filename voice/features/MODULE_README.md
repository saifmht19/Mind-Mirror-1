# Voice Feature Extraction — Module 3 Part A

## Overview

This module extracts acoustic and speech-timing features from canonical WAV audio.

- Input: WAV audio, 16 kHz, mono.
- Extractor: `librosa-pyin`.
- Version: `1.0.0`.
- Output: `VoiceFeatures`, containing exactly the 13 feature names defined in `voice/contracts.py`.

## Feature definitions

| Feature | Definition |
|---|---|
| `f0_mean_hz` | Mean voiced fundamental frequency in Hz |
| `f0_std_hz` | Standard deviation of voiced fundamental frequency |
| `f0_range_hz` | 95th percentile minus 5th percentile of voiced F0 |
| `rms_mean` | Mean RMS energy over speech frames |
| `rms_std` | Standard deviation of RMS energy over speech frames |
| `speech_rate_wps` | Word count divided by speech span |
| `articulation_rate_wps` | Word count divided by speech span minus internal pause time |
| `pause_count` | Number of qualifying internal pauses |
| `pause_ratio` | Total internal pause duration divided by speech span |
| `mean_pause_s` | Mean duration of qualifying internal pauses |
| `voiced_ratio` | Voiced frames divided by speech frames |
| `jitter_local` | Optional local pitch-period variation; currently unavailable |
| `shimmer_local` | Optional local amplitude variation; currently unavailable |

## Framing and pause detection

- Frame length: 400 samples (25 ms).
- Hop length: 160 samples (10 ms).
- Speech threshold: RMS greater than `max(0.1 × 95th percentile RMS, 0.0001)`.
- Speech mask: median-filtered over 5 frames.
- Minimum internal pause: `PAUSE_MIN_S` from `voice/config.py` (0.25 seconds).
- Leading and trailing silence are excluded from internal pause calculations.
- Only non-speech runs strictly inside the speech span count as pauses.

## Pitch extraction

Pitch is estimated with `librosa.pyin`:

- Minimum frequency: 65 Hz.
- Maximum frequency: 400 Hz.
- Frame length: 1024 samples.
- Hop length: 160 samples.
- F0 summary statistics are unavailable when fewer than 10 voiced frames are detected.

## Missing values and limitations

- A recording with no detected speech returns `None` for all 13 features.
- If no segments are provided, both word-rate features are `None`.
- Jitter and shimmer are currently `None`; optional OpenSMILE support has not been implemented.
- Non-finite feature values are converted to `None`.
- RMS values are linear energy measurements and are not loudness-normalized. They should not be compared directly across recording sessions.
- Pitch estimation can be affected by octave errors and background noise.
- Pitch analysis is capped at `MAX_UTTERANCE_S` from `voice/config.py`.
- The extractor is intended for user or dataset speech, not generated Kokoro audio.

## Usage

Run feature extraction from the repository root:

```powershell
python -m voice.features.cli extract path\to\clip.wav
```

With segment text:

```powershell
python -m voice.features.cli extract path\to\clip.wav --segments path\to\segments.json
```

The segments JSON file should contain a list of objects with a `text` field.

## Tests

Run module tests:

```powershell
python -m pytest voice/features/tests -q
```

Run strict real-feature conformance:

```powershell
$env:VOICE_TEST_REAL = "features"
python -m pytest voice -m real -q
```

## Dependencies

The M3 dependencies are pinned in the M3 section of `requirements-voice.txt`.
