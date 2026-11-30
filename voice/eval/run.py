"""Evaluate text/context/context_voice on a local JSONL file."""
from __future__ import annotations

import argparse
import csv
import hashlib
import importlib.metadata
import json
import math
import os
from pathlib import Path
import subprocess
import time
from datetime import datetime, timezone
from uuid import uuid4

from voice import config, registry
from voice.contracts import CONTRACT_VERSION, Turn, TurnScore
from .metrics import metrics, intervals, paired_intervals
from .schema import load_examples


def _dump(value) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False)


def cache_key(name, impl, history, target, voice, versions):
    def semantic(turn):
        return turn.model_dump(exclude={'created_at', 'score', 'audio_path'})
    data = dict(detector=name, impl=impl, history=[semantic(t) for t in history],
                target=semantic(target), voice=voice.model_dump() if voice else None, versions=versions)
    return hashlib.sha256(_dump(data).encode()).hexdigest()


def _versions():
    packages = {}
    for name in ('google-genai', 'numpy', 'librosa', 'pydantic'):
        try:
            packages[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            packages[name] = None
    try:
        sha = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=Path(__file__).resolve().parents[2],
                                      text=True, stderr=subprocess.DEVNULL).strip()
    except (OSError, subprocess.CalledProcessError):
        sha = 'unknown'
    return dict(git_sha=sha, contract_version=CONTRACT_VERSION, packages=packages,
                model=os.getenv('GEMINI_MODEL', 'gemini-3.5-flash-lite'),
                flag_threshold=config.FLAG_THRESHOLD, features_impl=config.impl_choice('features'))


def _report(rows, out, samples, seed):
    summary = ['# Detector evaluation', '', 'Results are stratified by voice_role. Undefined metrics are blank.',
               '95% percentile bootstrap intervals; small samples are exploratory.', '']
    fields = ['detector', 'voice_role', 'n', 'errors', 'metric', 'value', 'ci_low', 'ci_high',
              'paired_n', 'delta_vs_context', 'delta_ci_low', 'delta_ci_high']
    with (out / 'metrics.csv').open('w', encoding='utf-8', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        for role in sorted({r['voice_role'] or 'none' for r in rows}):
            selected = [r for r in rows if (r['voice_role'] or 'none') == role]
            baseline = {r['id']: r for r in selected if r['detector'] == 'context' and not r['error']}
            for name in sorted({r['detector'] for r in selected}):
                group = [r for r in selected if r['detector'] == name]
                valid = [r for r in group if not r['error']]
                values, ci = metrics(valid), intervals(valid, samples=samples, seed=seed)
                paired = [r for r in valid if r['id'] in baseline]
                controls = [baseline[r['id']] for r in paired]
                paired_a, paired_b = metrics(paired), metrics(controls)
                deltas = paired_intervals(paired, controls, samples=samples, seed=seed)
                summary.extend(['', f'## {name} / {role}', '',
                    f'{len(valid)} valid; {len(group)-len(valid)} errors; {len(paired)} matched pairs.', '',
                    '| Metric | Value | 95% CI | Delta vs context | Delta 95% CI |',
                    '|---|---:|---|---:|---|'])
                for key, value in values.items():
                    delta = paired_a[key] - paired_b[key] if paired_a[key] is not None and paired_b[key] is not None else None
                    writer.writerow(dict(detector=name, voice_role=role, n=len(valid), errors=len(group)-len(valid),
                        metric=key, value=value, ci_low=ci[key][0], ci_high=ci[key][1], paired_n=len(paired),
                        delta_vs_context=delta, delta_ci_low=deltas[key][0], delta_ci_high=deltas[key][1]))
                    summary.append(f'| {key} | {value} | {ci[key]} | {delta} | {deltas[key]} |')
                summary.append(f'- {name}, {role}: {len(valid)} valid, {len(group)-len(valid)} errors; F1={values["f1"]}; AUROC={values["auroc"]}.')
    summary.extend(['', f'No-audio rows: {sum(r["no_audio"] for r in rows)}. These use context for context_voice, with used_voice=false.',
                    'Paired differences use only matching successful example IDs; failed rows are excluded and counted.'])
    (out / 'summary.md').write_text('\n'.join(summary) + '\n', encoding='utf-8')


def run(data: Path, output: Path, *, detectors=('text', 'context', 'context_voice'), limit=None,
        max_qps=2.0, no_cache=False, seed=42, bootstrap_samples=1000) -> Path:
    data, output = Path(data).resolve(), Path(output).resolve()
    if not math.isfinite(max_qps) or max_qps <= 0:
        raise ValueError('max-qps must be positive and finite')
    if not detectors or any(n not in ('text', 'context', 'context_voice') for n in detectors) or len(set(detectors)) != len(detectors):
        raise ValueError('detectors must be unique supported names')
    if limit is not None and limit < 1:
        raise ValueError('limit must be positive')
    examples = load_examples(data)
    skipped = max(0, len(examples) - limit) if limit is not None else 0
    examples = examples[:limit]
    out = output / (datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S') + '-' + uuid4().hex[:8])
    out.mkdir(parents=True)
    cache = output / '.cache'
    if not no_cache:
        cache.mkdir(parents=True, exist_ok=True)
    versions = _versions()
    impl = config.impl_choice('detector')
    instances, rows = {}, []
    next_request, hits = 0.0, 0
    extractor = None
    for example in examples:
        history = []
        feature_error = False
        for i, raw in enumerate(example.turns[:example.target_index]):
            voice = None
            if raw.audio_path and raw.role == 'user':
                try:
                    extractor = extractor or registry.get_feature_extractor()
                    path = (data.parent / raw.audio_path).resolve()
                    voice = extractor.extract(str(path), None, role=example.voice_role)
                except Exception:
                    feature_error = True
            history.append(Turn(index=i, role=raw.role, text=raw.text, voice=voice, created_at=0))
        raw = example.turns[example.target_index]
        target = Turn(index=example.target_index, role='assistant', text=raw.text, created_at=0)
        voice = history[-1].voice if history and history[-1].role == 'user' else None
        has_audio = any(t.audio_path for t in example.turns[:example.target_index] if t.role == 'user')
        # Local run-level reuse ensures no-audio variants share identical inference.
        completed = {}
        for name in detectors:
            effective = 'context' if name == 'context_voice' and not has_audio else name
            supplied_voice = voice if name == 'context_voice' else None
            started = time.perf_counter()
            row = dict(id=example.id, detector=name, voice_role=example.voice_role, label=example.label,
                       gold_tactics=example.tactics, no_audio=not has_audio, score=None, flagged=None,
                       tactics=[], used_voice=False, latency_ms=0., error=None, cached=False, warnings=[])
            try:
                if name == 'context_voice' and feature_error:
                    raise ValueError('feature extraction failed')
                key = cache_key(effective, impl, history, target, supplied_voice, versions)
                path = cache / (key + '.json')
                result = None
                if not no_cache and path.exists():
                    try:
                        result = TurnScore.model_validate_json(path.read_text(encoding='utf-8'))
                        hits += 1
                        row['cached'] = True
                    except (ValueError, OSError):
                        pass
                if result is None:
                    result = completed.get(key)
                if result is None:
                    if effective not in instances:
                        instances[effective] = registry.get_detector(effective, impl=impl)
                    for attempt in range(3):
                        time.sleep(max(0, next_request - time.monotonic()))
                        next_request = time.monotonic() + 1 / max_qps
                        try:
                            result = instances[effective].analyze(history, target, supplied_voice)
                            break
                        except Exception as exc:
                            # Only retry explicitly transient provider failures.
                            cause = exc.__cause__ or exc
                            if getattr(cause, 'code', None) not in ('provider_unavailable', 429, 503) or attempt == 2:
                                raise
                            time.sleep(2 ** attempt)
                    completed[key] = result
                    if not no_cache:
                        temp = cache / (key + '.' + uuid4().hex + '.tmp')
                        try:
                            temp.write_text(result.model_dump_json(), encoding='utf-8')
                            temp.replace(path)
                        except OSError:
                            row['warnings'].append('cache_write_failed')
                            try:
                                temp.unlink(missing_ok=True)
                            except OSError:
                                pass
                row.update(score=result.manipulation_score, flagged=result.flagged, tactics=result.tactics,
                           used_voice=result.used_voice if has_audio else False)
            except Exception:
                row['error'] = 'features_failed' if name == 'context_voice' and feature_error else 'detector_failed'
            row['latency_ms'] = (time.perf_counter() - started) * 1000
            rows.append(row)
    (out / 'predictions.jsonl').write_text(''.join(_dump(row) + '\n' for row in rows), encoding='utf-8')
    _report(rows, out, bootstrap_samples, seed)
    metadata = dict(**versions, seed=seed, timestamp=datetime.now(timezone.utc).isoformat(), dataset_path=str(data),
                    dataset_hash=hashlib.sha256(data.read_bytes()).hexdigest(), detectors=list(detectors), impl=impl,
                    examples=len(examples), errors=sum(r['error'] is not None for r in rows), skipped=skipped,
                    cache_hits=hits, bootstrap_samples=bootstrap_samples, max_qps=max_qps)
    (out / 'config.json').write_text(_dump(metadata) + '\n', encoding='utf-8')
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data', type=Path, required=True)
    parser.add_argument('--detectors', default='text,context,context_voice')
    parser.add_argument('--out', type=Path, default=config.DATA_DIR / 'results')
    parser.add_argument('--limit', type=int)
    parser.add_argument('--max-qps', type=float, default=2.)
    parser.add_argument('--no-cache', action='store_true')
    args = parser.parse_args()
    try:
        print(run(args.data, args.out, detectors=tuple(args.detectors.split(',')), limit=args.limit,
                  max_qps=args.max_qps, no_cache=args.no_cache))
    except (ValueError, OSError) as exc:
        parser.exit(1, f'{exc}\n')


if __name__ == '__main__':
    main()
