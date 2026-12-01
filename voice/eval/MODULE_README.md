# Evaluation harness

From the repository root in PowerShell:

```powershell
$env:VOICE_IMPL_DETECTOR='stub'
.\.venv\Scripts\python.exe -m voice.eval.run --data voice/eval/sample_data/tiny.jsonl --detectors text,context,context_voice
```

Use --out, --limit, --max-qps and --no-cache as needed. Defaults: runtime
results directory, all rows, 2 requests/sec, disk cache enabled. All ten bundled
examples are invented. Never commit research JSONL, audio or generated caches.
Relative audio paths resolve against the input JSONL's directory. Supply canonical
WAVs, not browser uploads; evaluation does not run ASR or guess word timings.

Outputs: predictions.jsonl (one row per example/detector), metrics.csv,
summary.md and config.json. Reports keep user, dataset_speaker and null roles
separate. Errors are sanitized, excluded from metrics and counted. Invalid
datasets fail with a line number; duplicate IDs are rejected to keep pairing
unambiguous. --limit exclusions are counted as skipped. AUROC requires both
classes; undefined values are blank/null. Precision/recall/F1 use zero when their
denominator is zero. Tactic macro-F1 uses labeled examples only, over the union
of observed gold/predicted labels; unlabeled examples do not become negatives.

95% percentile bootstrap uses 1000 resamples and seed 42. Paired deltas versus
context use the same sampled indices on matching successful IDs, within each
role. Single-class resamples contribute no AUROC value. Small-sample intervals
are exploratory and should not be treated as paper-quality evidence.

The cache includes semantic turns/voice cues, implementation, model, contract,
Git revision, relevant package versions and threshold; timestamps are excluded.
Reruns still extract features before consulting the detector cache. --no-cache
disables disk reads/writes. No-audio context_voice reuses context inference, so
the two results are equal and used_voice is false. Cache files may contain native
provider output: they remain local/private in .voice_runtime/results/.cache/.

Explicit transient provider-unavailable errors get bounded exponential backoff;
uncertain timeouts are not retried. Every attempted call is rate limited. Real
execution requires the adapters and feature/fusion modules to be integrated;
stub execution is network-free. Stub tactic labels are demonstration rules,
not the real six-tactic taxonomy.

The harness uses only the standard library plus the project's existing Pydantic;
no sklearn dependency is necessary. Model versions and data hash are recorded
for reproducibility. Latencies include cache/rate-wait overhead; cached rows are
marked. No external corpus or real-provider evaluation has been run here.
