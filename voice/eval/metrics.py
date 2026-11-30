"""Deterministic metrics and percentile bootstrap without external dependencies."""
import random


def _ratio(a, b):
    return a / b if b else 0.0


def metrics(rows: list[dict]) -> dict[str, float | None]:
    names = ('accuracy', 'precision', 'recall', 'f1', 'auroc', 'tactic_macro_f1')
    if not rows:
        return dict.fromkeys(names)
    tp = sum(r['label'] == 1 and r['flagged'] for r in rows)
    fp = sum(r['label'] == 0 and r['flagged'] for r in rows)
    fn = sum(r['label'] == 1 and not r['flagged'] for r in rows)
    ranked = sorted(rows, key=lambda r: r['score'])
    positives = sum(r['label'] for r in rows)
    negatives = len(rows) - positives
    rank_sum = 0.0
    i = 0
    while i < len(ranked):
        j = i + 1
        while j < len(ranked) and ranked[j]['score'] == ranked[i]['score']:
            j += 1
        rank_sum += sum(r['label'] for r in ranked[i:j]) * (i + 1 + j) / 2
        i = j
    labeled = [r for r in rows if r.get('gold_tactics') is not None]
    labels = sorted({t for r in labeled for t in r['gold_tactics'] + r['tactics']})
    f1s = []
    for label in labels:
        a = sum(label in r['gold_tactics'] and label in r['tactics'] for r in labeled)
        b = sum(label not in r['gold_tactics'] and label in r['tactics'] for r in labeled)
        c = sum(label in r['gold_tactics'] and label not in r['tactics'] for r in labeled)
        f1s.append(_ratio(2 * a, 2 * a + b + c))
    return dict(accuracy=sum(bool(r['label']) == r['flagged'] for r in rows) / len(rows),
                precision=_ratio(tp, tp + fp), recall=_ratio(tp, tp + fn),
                f1=_ratio(2 * tp, 2 * tp + fp + fn),
                auroc=(rank_sum - positives * (positives + 1) / 2) / (positives * negatives) if positives and negatives else None,
                tactic_macro_f1=sum(f1s) / len(f1s) if f1s else None)


def _bounds(values):
    if not values:
        return (None, None)
    values.sort()
    def percentile(p):
        x = (len(values) - 1) * p
        lo = int(x)
        return values[lo] + (values[min(lo + 1, len(values) - 1)] - values[lo]) * (x - lo)
    return percentile(.025), percentile(.975)


def intervals(rows: list[dict], *, samples=1000, seed=42):
    rng = random.Random(seed)
    draws = {key: [] for key in metrics(rows)}
    if rows:
        for _ in range(samples):
            for key, value in metrics(rng.choices(rows, k=len(rows))).items():
                if value is not None:
                    draws[key].append(value)
    return {key: _bounds(values) for key, values in draws.items()}


def paired_intervals(rows: list[dict], baseline: list[dict], *, samples=1000, seed=42):
    if len(rows) != len(baseline):
        raise ValueError('paired rows must have equal lengths')
    rng = random.Random(seed)
    draws = {key: [] for key in metrics(rows)}
    if rows:
        for _ in range(samples):
            indices = rng.choices(range(len(rows)), k=len(rows))
            a, b = metrics([rows[i] for i in indices]), metrics([baseline[i] for i in indices])
            for key in draws:
                if a[key] is not None and b[key] is not None:
                    draws[key].append(a[key] - b[key])
    return {key: _bounds(values) for key, values in draws.items()}
