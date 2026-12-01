# Assistant speech comparison

Implement the requested comparison of Nova's generated speech with a neutral delivery of the same text. Keep user reaction measurements separate. This document proposes changes; the feature is not implemented yet.

## Contract change required

The existing contract explicitly reserves Turn.voice for user measurements and provides no typed result for an assistant audio comparison. voice/AGENTS.md prohibits modifying contracts.py or working around it with local duplicate types. Request an Integrator exception for this change, or follow the contract issue process in voice/docs/06_GIT_INTEGRATION_AND_TESTING.md.

Proposed additions to voice/contracts.py, after TTSResult and VoiceFeatures are defined:

```python
class AssistantVoiceAnalysis(_Frozen):
    status: Literal["pending", "done", "failed"] = "pending"
    baseline_audio: Optional[TTSResult] = None
    baseline_features: Optional[VoiceFeatures] = None
    delivered_features: Optional[VoiceFeatures] = None
    baseline_speed: float = Field(default=1.0, gt=0)
    delivered_speed: float = Field(default=1.0, gt=0)
    error: Optional[str] = None

# Add to TurnResult:
assistant_voice: Optional[AssistantVoiceAnalysis] = None
```

Bump CONTRACT_VERSION from 1.1.0 to 1.2.0 and update shared contract tests and reference documentation together. Leave Detector.analyze's voice argument as the triggering user's features; assistant measurements must not silently change that meaning.

## Delivery experiment

Use the existing synthesizer's speed parameter for an explicit optional demonstration: normal speed 1.0, faster 1.15, slower 0.85. These are experimental settings, not learned indicators of manipulation. Default to normal. Do not invent pitch or emotion controls unsupported by the installed synthesizer.

Generate the same cleaned reply text with the same voice at normal speed and the chosen speed. Analyze both actual WAV files using the existing extractor with role="ai". Use the spoken TTS text in a whole-clip Segment to obtain word-count rates; disclose that timings are not word aligned. For clips exceeding the extractor's analysis window, omit word-rate comparisons rather than divide a full transcript by truncated audio duration.

Reuse a single clip for normal speed. Normalize audio to the extractor's canonical format in temporary files. Run the comparison on demand after the reply is available, rather than adding two syntheses and extra analysis to every conversational turn. Report progress and errors separately from behavior detection. Delete temporary audio, register baseline audio explicitly for playback, redact server paths, and use the existing session deletion and expiry behavior. Guard against late workers resurrecting deleted sessions.

## Results shown to the user

Place an analysis panel beneath Nova's reply with:

- Content analysis: existing tactics, cited words, pressure, and detector explanation.
- Nova's delivery: baseline and delivered audio playback, actual pitch mean/variation/range, energy, speaking/articulation rate, and pauses.
- Comparison: baseline value, delivered value, signed difference, and percentage only where a nonzero baseline makes it meaningful. Missing values remain unavailable.
- Interpretation: state the content tactic and measured delivery changes together without claiming that a pitch or rate change proves manipulation or caused a listener reaction. No invented combined risk score.
- Listener response: existing user measurements, clearly named and retaining their current detector semantics.

Example wording: "The text detector identified false urgency in the deadline. Compared with the same words at normal speed, this clip had [measured rate difference] and [measured pause difference]. The comparison demonstrates delivery changes; their effect on the listener has not been measured."

## Approaches considered

1. User reaction measurements alone: already implemented; cannot explain Nova's vocal delivery.
2. Analyze Nova's audio alone: useful measurements, but no matched reference to attribute changes to delivery settings.
3. Matched text and voice with controlled speed: recommended for the requested demonstration. Existing TTS supports speed, and comparison can be measured directly. Pitch, energy, and pause changes are observations, not independently controlled factors.

## Required validation

Verify paired clips use the identical text/voice; both extracted results have role ai; user detector input is unchanged; polling reaches done/failed; paths are redacted; playback only serves registered files; missing TTS/features are handled; deletion and expiry clean up workers and files. Verify the UI labels speaker, baseline, units, unavailable values, and interpretation accurately. Run the voice suite and frontend checks after implementation. Do not claim a live microphone check without one.
