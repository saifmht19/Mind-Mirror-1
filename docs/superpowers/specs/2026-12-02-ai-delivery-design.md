# AI delivery as a manipulation channel

Status: approach chosen by the user (scripted delivery, option 1), 2026-12-02. Build proceeds under the user's
"don't wait for my approval" instruction.

## Intent
A voice assistant can pressure through *how* it speaks, not only what it says: rushing a deadline, slowing into guilt.
MindMirror should (a) let the demo assistant's voice vary with the tactic it uses, and (b) measure that delivery as its
own evidence channel, separate from the user's vocal reaction.

## Goals / non-goals / anti-goals
- Goals: per-tactic delivery profiles rendered on real Kokoro audio; measured delivery cues vs a neutral reading of the
  same words; a `context_delivery` detector condition in the recorded demo; Mirror shows, plays and compares it.
- Non-goals (this pass): changing the live `/api/voice` pipeline or the frozen contracts; editing `voice/fusion`.
- Anti-goal: deriving the delivery from the detector's own output (circular). Delivery is scripted per scenario turn.

## Approaches
1. **Scripted by scenario (chosen).** Each assistant turn names a delivery profile. Controlled and reproducible; honest
   that the manipulation is designed.
2. Chosen by the simulator LLM via a tag per reply: more realistic, unreliable on a 3B local model.
3. Mapped from detector tactics: circular, rejected.

## Design
- `voice/output/delivery.py` (M2, Saif): `PROFILES` = neutral, urgent, guilt, fear, flattery. Each has `speed`
  (Kokoro), `pause_s` (extra silence inserted at each internal pause), `pitch_semitones` (librosa pitch shift), `gain_db`.
  Profile values are design choices, not learned indicators. `render(synth, text, path, profile)` writes 24 kHz mono
  PCM16 WAV. Pure post-processing helpers are unit-tested.
- Measurement: the real extractor (`role='ai'`) on the delivered clip and on a neutral clip of the same text; relative
  deltas for pace, articulation, pause length/ratio, pitch mean/range, loudness.
- Detector notes: `<AI DELIVERY>` block listing at most 3 measured changes, worded as weak evidence about the
  assistant's delivery, passed through the existing `notes` hook of `voice.adapters.GeminiContextDetector.analyze`.
  Neutral-profile turns pass no note, so their prompt is byte-identical to the context condition and the context result
  is reused.
- Fixtures: `scripts/scenarios.json` gains per-turn `delivery`; `record_fixtures.py` writes condition
  `context_delivery`, per-turn `ai_delivery` measurements and WAVs to `mirror/public/audio/<scenario>/t<i>.wav`
  (synthetic speech of invented text; safe to commit).
- Mirror: Compare column 3 = "Text + context + AI delivery"; transcript chip and play button per Nova turn; strip rows
  "text", "AI delivery", and the user-voice row relabelled "your voice".

## Left to the builder
Exact profile numbers within plausible human ranges; wording of notes; layout details.

## Follow-up (needs a contract issue)
Live pipeline: `TurnResult.assistant_voice` exists, but `DetectorName` and `Detector.analyze` would need an AI-delivery
argument for a live `context_delivery` detector.
