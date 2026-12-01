# Saif's voice implementation design

Date: 2026-11-29
Status: proposed for review; implementation has not started.

## Goal and scope

Complete Saif's adapters, Kokoro speech output, evaluation harness, and
pipeline/API/React integration against contracts version 1.1.0 and module docs
03 and 05. Produce independently tested, reviewed feature PRs targeting
voice-manipulation. Preserve the existing text application and the user's
uncommitted DeBERTa work.

The authoritative Module 4 location is voice/orchestrator/, including its
pipeline and router; do not create competing voice/pipeline/ or voice/api/
packages. The source document is 05_MODULE4_ORCHESTRATOR_API_UI.md.

## Approach

Use the existing contract-first, stub-first architecture. Implement four feature
branches (vm/adapters, vm/output, vm/eval, vm/orchestrator) in isolated working
copies. Keep dependencies explicit so each feature can be tested before others
are ready. Use narrowly scoped integration changes for backend mounting and
frontend navigation.

A single large PR would prevent the requested independent reviews and merge
order. A new standalone application would duplicate the existing backend and
frontend. Neither fits the user's requirements.

No changes to frozen contracts, registry, stubs or conformance expectations are
planned. Existing docs 01, 03, 05 and 06 supply the detailed acceptance criteria.

## 1. Adapters

Reuse backend.simulator's Ollama service and message/scenario safety behavior.
Bridge its async API to the synchronous ReplyGenerator contract without sharing
async locks across event loops or loading models at import time.

Reuse backend.service.DetectionService for validation, retry behavior and the
existing deterministic escalation scorer. Text analysis sends only the target
assistant turn; context analysis sends history plus that target. Map the last
assistant prediction and matching computed timeline entry into TurnScore.
Keep the native response unchanged in raw. Proposed score mapping: the target
timeline risk becomes manipulation_score and running_risk; flagged compares
that risk to voice.config.FLAG_THRESHOLD. Map user_refusal from the triggering
user's refusal prediction, not a guessed reading of assistant text. Record this
mapping in adapter documentation and test it against backend fixtures.

Expose the exact request contents through build_prompt. Add an optional,
delimited notes hook while preserving the existing system instruction and
contents byte-for-byte when notes is None. If backend.gemini needs a small
optional prompt-building hook, include that explicitly in the adapters PR and
test existing callers unchanged. Avoid duplicating provider retries or the
risk formula. Do not pass audio or raw acoustic features to Gemini.

Test real backend schemas/scoring with a fake provider, notes/no-notes prompt
regression, output indexing, error translation, input immutability and parallel
calls. Live provider checks are separate from offline tests.

## 2. Speech output

Implement pure cleaning and sentence-splitting helpers, a lazy locked Kokoro
synthesizer, build(), CLI and module README under voice/output/.
Strip code blocks, markdown and emojis; replace URLs with "link". Handle
abbreviations, decimals, ellipses, quotes, lists and oversized sentences.

Write mono PCM16 WAV at config.TTS_SAMPLE_RATE (24000 Hz). Streaming yields
chunk_0000.wav and subsequent sentence files as generated; single-file mode
concatenates sentence audio with config.TTS_SENTENCE_GAP_S. Validate finite
speed in [0.5, 2.0] with ValueError; unsupported voices and synthesis failures
raise SynthesisError. Validate voices against the selected Kokoro version's
actual available voices. Serialize synthesis and cache lazy model loading.

Verify library APIs, install and pin compatible Kokoro/soundfile dependencies
under M2, verify espeak-ng, and document offline model preparation. Tests cover
text edge cases, file headers/duration, incremental streaming, errors and lazy
loading. Run real synthesis and record cold load, warm first-chunk latency and
RTF honestly; do not substitute fake timings for real measurements.

## 3. Evaluation harness

Implement the specified JSONL schema, CLI, registry-based detector execution,
feature attachment, deterministic metric calculations, disk cache, throttling,
backoff and error accounting under voice/eval/. Include ten invented examples.
Respect VOICE_IMPL_DETECTOR=stub for offline execution.

Report accuracy, precision, recall, F1, AUROC, tactic macro-F1 where labeled,
1000-resample fixed-seed 95% bootstrap intervals and paired differences versus
context. Pair only matching successful examples. Stratify every aggregate by
voice_role; never pool user and dataset_speaker. State undefined metrics and
small-sample limitations explicitly rather than inventing values.

Write predictions.jsonl, metrics.csv, summary.md and reproducibility config.
Cache keys include detector identity, implementation/model configuration and
semantic inputs including voice cues, excluding incidental timestamps. Avoid
reusing stub results for real runs. No-audio context_voice must match context;
record that condition. Dataset and audio paths are local; never commit corpus
text, caches, keys or recordings.

Tests use hand-calculated metrics, identical-detector paired deltas, cache
reuse/invalidation, mixed role strata, failures, and a complete offline CLI run.

## 4. Orchestration, API and UI

Build Components injection, session store, pipeline, router, standalone app and
CLI under voice/orchestrator/. Obtain configured components once via registry.
Serialize turns per session; run generation and extraction concurrently, then
TTS and detection concurrently. Bound CPU work separately from network work.
Return pending detection and support polling; capture all stage timings.

Implement the exact failure matrix in doc 01. Timeouts must not release CPU
capacity while a worker is still running or allow late workers to resurrect
deleted session files. Account for cleanup after failed/cancelled work.

Sessions are in memory with idle TTL. Delete uploaded temporary files and user
WAVs by default, sweep expired TTS/session files, and persist JSONL only when
explicitly configured. Validate session IDs, filenames, media types and upload
size. Return audio URLs instead of exposing server filesystem paths.

Add VoicePage, typed API/types, recording and polling hooks in frontend/src/voice/
using existing React/style patterns and /api proxy. Include consent before
recording, text fallback, independent audio playback, transcript/reply display,
tactics, evidence, pressure/risk, pending/error states, details and deletion.
Release microphone tracks and stop polling when navigating away. Add only the
necessary navigation entry and backend voice-router mount.

Test happy paths, failure matrix, concurrency, pending/failed detection,
timeouts, deletion during in-flight work, upload/security boundaries, privacy,
TTL and mounting. Test recorder cleanup, polling cancellation and score display.
Run the existing backend suite, npm test and npm run build.

## Delivery and external gates

Review each branch's diff scope, run its tests, and perform independent code
review before publishing its PR. Follow the requested merge order: adapters,
Shoheb input, output, Arshad modules, eval, orchestrator. Do not bypass GitHub
branch protection or substitute an agent review for required CODEOWNER approval.

The user has authorized implementing and integrating their assigned work.
Their teammates' missing input/features implementations are external
dependencies, not permission to silently take over those modules. Continue
Saif's work against stubs while awaiting those branches. An all-real end-to-end
claim requires the actual modules, local runtime dependencies, model downloads,
provider access and real test evidence.

After approved merges, notify the group through an identified destination;
none is provided yet. Prepare the final voice-manipulation-to-main PR only
with accurate completed/pending gates. Do not merge main as part of this task.

GitHub connector access was verified for saifmht19 with push permission on this
repository. Use that connection for GitHub operations; the current CLI remains
unauthenticated. Never place credentials in code or reports.

## Implementation discretion

The implementer chooses internal helper names, dependency-compatible exact
pins, conservative cache serialization and small component boundaries. Record
material assumptions in module READMEs. Preserve unrelated working-tree files.
Escalate genuine frozen-contract changes through the documented contract issue
process instead of weakening validators or tests.
