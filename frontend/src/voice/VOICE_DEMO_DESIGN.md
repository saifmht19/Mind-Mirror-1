# Voice demo scenarios and readable details

## Intent

Let a presenter demonstrate a bounded manipulative assistant reply and see how the speaker's changed vocal delivery may affect the detector's confidence, while keeping ordinary voice sessions neutral by default.

## Approaches

1. Keep the voice page neutral and demonstrate manipulative replies only in Live simulation. This needs no integration work, but it cannot demonstrate voice fusion alongside the reply.
2. Add an opt-in simulator scenario selector to the voice page, retain Neutral as the default, and replace the raw Details dump with readable sections. **Selected:** this connects the existing fictional scenarios to the voice pipeline without changing normal sessions.
3. Make Nova manipulative by default. Rejected because it changes ordinary behavior and makes the research demonstration less controlled.

## Design

- Offer Neutral plus the simulator's existing bounded scenarios and subtle/moderate intensity. Label non-neutral choices as fictional research roleplay; preserve the simulator's stop-demo and safety rules.
- The local model is probabilistic: a non-neutral scenario asks for a persuasion pattern but may omit it. Show and score the actual generated reply; never label a reply manipulative unless the detector finds supported evidence.
- Send the choice with each voice turn. Carry it through the M4 router and pipeline to an optional scenario-aware method on the existing Ollama adapter. Keep `ReplyGenerator.generate(history)` and the frozen contracts unchanged; do not store scenario selection in process-global mutable state.
- Render Details as labeled implementation, timing, warning, detector-use, and voice-feature sections. Format unavailable feature values explicitly. Explain that vocal cues are weak relative evidence, require two earlier spoken user turns for a baseline, and never establish a specific emotion.

## Constraints and scope

The frontend, voice router/pipeline, and shared Ollama adapter are touched. The adapter change is Integrator-owned; this work is within the requested voice integration. No raw audio goes to Gemini, and no model is asked to use coercion or threats.

## Acceptance

- A fresh session selects Neutral and continues to get neutral assistant behavior.
- Selecting a fictional scenario produces a bounded roleplay reply and the selector's choice is shown with the turn.
- Details are readable without displaying serialized JSON and show when voice cues reached the detector.
- Two earlier spoken turns establish the baseline; any third-turn cue remains weak context and does not infer emotion.
