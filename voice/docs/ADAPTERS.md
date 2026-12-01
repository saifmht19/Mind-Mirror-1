# Backend adapters

`voice.adapters` wraps the existing Ollama simulator and validated Gemini
DetectionService. No network calls occur during import or construction.
Call the synchronous interfaces from worker threads (the orchestrator uses
asyncio.to_thread), not directly inside a running asyncio loop.

Text sends only the assistant target. Context sends history plus target.
Backend indices are positions in that submitted list; the final position is
selected even when the contract Turn.index is not contiguous. Native output
is retained unchanged in raw, including its local indices and metadata.

The target's existing computed timeline risk maps to manipulation_score and
running_risk. flagged uses voice.config.FLAG_THRESHOLD. No risk formula is
reimplemented. user_refusal is the preceding user's validated refusal flag,
or None when absent. Evidence strings are copied from validated exact spans;
full offsets remain in raw. The fusion wrapper, not the context adapter, sets
used_voice when it submits cues.

GeminiProvider accepts optional notes and exposes build_prompt; without notes
the request contents and system instruction are unchanged. The adapter uses
the same contents builder. Notes are serialized inside a delimited weak-context
section. Validation retries still use the existing backend service.

Each call creates its async service in its own event loop. Calls on an adapter
instance are serialized with a threading lock and paced between requests;
backend internal retries retain their existing pacing. Generator requests reuse
the simulator's default neutral/subtle scenario and its STOP DEMO handling.
The frozen generator interface has no scenario selector.

Environment: existing GEMINI_API_KEY/GEMINI_MODEL and OLLAMA_BASE_URL/
OLLAMA_SIMULATOR_MODEL. Enable through VOICE_IMPL_DETECTOR=real and
VOICE_IMPL_GENERATOR=real. Offline tests inject a provider but exercise actual
backend validation and risk scoring. Live model/service validation is a
separate integration gate and requires configured services.

Verification: 69 passed, 6 skipped across voice and backend service/schema/
simulator tests. On this Windows host, asyncio's internal loopback socket hangs
inside the restricted sandbox; the same tests pass outside it.
