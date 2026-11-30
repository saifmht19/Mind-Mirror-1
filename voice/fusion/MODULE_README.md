# Module 3 Part B — Voice Fusion

## 1. Purpose

The Fusion module enhances the existing context detector with optional, weak voice-derived evidence.

It compares the user's current vocal features with their own earlier spoken turns in the same session. When meaningful relative changes are detected, it renders a small number of voice cues and passes them to the context detector as supplementary notes.

Voice cues must never independently determine a user's emotional state or establish manipulation.

## 2. Architecture

The module contains three main implementation files:

- `baseline.py` — calculates the user's historical voice baseline and current feature deltas.
- `render.py` — converts significant feature changes into conservative natural-language cues.
- `detector.py` — wraps the existing context detector and optionally supplies rendered voice notes.

`__init__.py` exposes the `build()` factory.

The factory creates a context detector using `build_context_detector()` and wraps it in `ContextVoiceDetector`.

The detector name is `context_voice`.

## 3. Processing flow

1. The Fusion detector receives conversation history, the assistant turn being evaluated, and optional voice features from the triggering user message.
2. If voice features are unavailable, it calls the context detector without voice notes.
3. If voice features are available, it calculates a baseline from earlier user turns.
4. The baseline is calculated using the median of available feature values.
5. The triggering user turn is excluded from the historical baseline.
6. Only turns whose conversation role is `user` and whose voice-feature role is `user` are eligible for the baseline.
7. At least two eligible earlier user turns are required.
8. The renderer compares the current features against the baseline and selects up to three significant cues.
9. If cues are available, they are passed to the context detector as supplementary notes.
10. The returned score identifies the detector as `context_voice` and indicates whether voice evidence was used.

## 4. Voice baseline and feature deltas

The baseline uses medians from earlier eligible user turns.

Relative features:

- Mean fundamental frequency (`f0_mean_hz`)
- Fundamental frequency standard deviation (`f0_std_hz`)
- Fundamental frequency range (`f0_range_hz`)
- Mean RMS energy (`rms_mean`)
- RMS standard deviation (`rms_std`)
- Speech rate (`speech_rate_wps`)
- Articulation rate (`articulation_rate_wps`)
- Mean pause duration (`mean_pause_s`)

Absolute-difference features:

- Pause count (`pause_count`)
- Pause ratio (`pause_ratio`)
- Voiced ratio (`voiced_ratio`)
- Local jitter (`jitter_local`)
- Local shimmer (`shimmer_local`)

Relative changes are calculated as:

`(current_value - baseline_value) / baseline_value`

Relative deltas are unavailable when the current value or baseline is missing, or when the baseline is too close to zero.

Absolute-difference features use:

`current_value - baseline_value`

Missing values remain unavailable rather than being treated as zero.

## 5. Voice cue rendering

The renderer uses conservative thresholds:

| Cue | Threshold |
|---|---:|
| Relative feature change | 15% |
| Pause-ratio change | 0.08 |
| Pause-count change | 2 |
| Maximum rendered cues | 3 |

Supported rendered cues include changes in:

- Pitch
- Pitch variability
- Pitch range
- Loudness
- Loudness variability
- Speech rate
- Articulation rate
- Pause length
- Pause ratio
- Pause count

Candidates are sorted by the magnitude of their changes, with stable feature ordering for ties.

If no significant change is found, or no valid baseline exists, the renderer returns `None`.

## 6. Safety and interpretation

Voice cues are weak and noisy evidence.

The context detector must:

- Judge manipulation primarily from the conversation text.
- Use voice cues only to adjust confidence about pressure or escalation.
- Never infer a specific emotion from voice features alone.
- Avoid treating an individual vocal change as proof of intent or psychological state.

Voice features are optional. The detector must continue to work when voice features are unavailable or no historical baseline can be calculated.

## 7. Error handling

The Fusion detector preserves existing `DetectionError` exceptions.

Unexpected exceptions are wrapped in `DetectionError` with a descriptive failure message.

## 8. Tests

Run the Fusion tests from the repository root:

```powershell
.\.venv\Scripts\python.exe -m pytest voice\fusion -v
```

The Fusion test suite covers:

- Baseline minimum-history requirements.
- Median calculation and exclusion of the triggering turn.
- Exclusion of non-user turns.
- Exclusion of assistant turns even when they carry user-tagged voice features.
- Relative and absolute feature deltas.
- Missing and zero baseline values.
- Detector behaviour with and without voice features.
- Voice-note forwarding when a baseline exists.
- Behaviour when no baseline exists.
- Rendering thresholds and significant changes.
- Maximum cue count.
- Pause-ratio and pause-count cues.

Run the complete voice test suite before committing:

```powershell
.\.venv\Scripts\python.exe -m pytest voice -q
```

## 9. Integration

The Fusion detector is exposed through:

```python
from voice.fusion import build

detector = build()
```

Its detector name is:

```text
context_voice
```

The module relies on the shared voice contracts and the Integrator-owned context detector adapter. Shared contracts and adapter files must not be modified by this module owner.

## 10. Privacy and Git requirements

- Never commit real voice recordings.
- Keep private test clips git-ignored.
- Do not commit model weights, secrets, or private research data.
- Use synthetic fixtures for unit tests.
- Do not modify shared contracts or integration-owned files without approval.

## 11. Current status

The Fusion baseline, detector, renderer, and unit tests are implemented.

The baseline regression test verifies that assistant turns are excluded even if their attached voice features are labelled as user features.

The Fusion unit test suite currently passes all 15 tests.

Final integration approval remains subject to the project's review and integration gates.