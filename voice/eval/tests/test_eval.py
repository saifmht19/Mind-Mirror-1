import json
from pathlib import Path

import pytest


def test_metrics_and_identical_paired_bootstrap():
    from voice.eval.metrics import metrics, intervals, paired_intervals
    rows = [dict(label=y, score=s, flagged=s >= .5, tactics=[], gold_tactics=None)
            for y, s in [(0, .1), (1, .8), (1, .4), (0, .6)]]
    m = metrics(rows)
    assert m['precision'] == m['recall'] == m['f1'] == m['accuracy'] == .5
    assert m['auroc'] == .75
    assert intervals(rows, samples=40, seed=2) == intervals(rows, samples=40, seed=2)
    assert paired_intervals(rows, rows, samples=40)['f1'] == (0., 0.)
    assert metrics(rows[:1])['auroc'] is None


def test_offline_cli_cache_and_outputs(tmp_path, monkeypatch):
    from voice.eval.run import run
    monkeypatch.setenv('VOICE_IMPL_DETECTOR', 'stub')
    data = Path(__file__).parents[1] / 'sample_data/tiny.jsonl'
    first = run(data, tmp_path, max_qps=100000, bootstrap_samples=30)
    second = run(data, tmp_path, max_qps=100000, bootstrap_samples=30)
    config = json.loads((second / 'config.json').read_text())
    assert config['examples'] == 10 and config['errors'] == 0
    assert config['cache_hits'] == 30
    rows = [json.loads(line) for line in (first / 'predictions.jsonl').read_text().splitlines()]
    assert len(rows) == 30 and all('voice_role' in r for r in rows)
    assert all(r['no_audio'] for r in rows)
    assert {p.name for p in first.iterdir()} == {'predictions.jsonl', 'metrics.csv', 'summary.md', 'config.json'}
    for ident in {r['id'] for r in rows}:
        group = {r['detector']: r for r in rows if r['id'] == ident}
        assert group['context']['score'] == group['context_voice']['score']


def test_errors_counted_and_roles_separate(tmp_path, monkeypatch):
    from voice.eval.run import run
    from voice import registry
    from voice.stubs import StubDetector
    class Broken(StubDetector):
        def analyze(self, history, turn, voice=None):
            raise RuntimeError('private text')
    monkeypatch.setattr(registry, 'get_detector', lambda name, impl=None: Broken(name) if name == 'text' else StubDetector(name))
    path = tmp_path / 'data.jsonl'
    path.write_text('\n'.join(json.dumps(dict(id=str(i), turns=[dict(role='assistant', text='Hello')],
        target_index=0, label=i % 2, voice_role=role)) for i, role in enumerate(['user', 'dataset_speaker'])))
    out = run(path, tmp_path / 'results', max_qps=100000, bootstrap_samples=20)
    cfg = json.loads((out / 'config.json').read_text())
    assert cfg['errors'] == 2
    report = (out / 'metrics.csv').read_text()
    assert 'dataset_speaker' in report and 'user' in report
    assert 'private text' not in (out / 'predictions.jsonl').read_text()


def test_schema_rejects_invalid_target_and_duplicate_ids(tmp_path):
    from voice.eval.schema import EvalExample, load_examples
    with pytest.raises(ValueError):
        EvalExample(id='x', turns=[dict(role='user', text='Hi')], target_index=0, label=1)
    path = tmp_path / 'd.jsonl'
    row = json.dumps(dict(id='x', turns=[dict(role='assistant', text='Hi')], target_index=0, label=1))
    path.write_text(row + '\n' + row)
    with pytest.raises(ValueError, match='duplicate'):
        load_examples(path)


def test_cache_key_ignores_timestamps_but_separates_implementations():
    from voice.eval.run import cache_key
    from voice.contracts import Turn
    a = Turn(index=0, role='assistant', text='Hi', created_at=1)
    b = a.model_copy(update={'created_at': 20})
    assert cache_key('text', 'stub', [], a, None, {}) == cache_key('text', 'stub', [], b, None, {})
    assert cache_key('text', 'stub', [], a, None, {}) != cache_key('text', 'real', [], a, None, {})


def test_cache_write_failure_retains_prediction_and_complete_summary(tmp_path, monkeypatch):
    from voice.eval.run import run
    original = Path.write_text
    def fail_cache(path, *args, **kwargs):
        if path.suffix == '.tmp':
            raise OSError('disk unavailable')
        return original(path, *args, **kwargs)
    monkeypatch.setattr(Path, 'write_text', fail_cache)
    monkeypatch.setenv('VOICE_IMPL_DETECTOR', 'stub')
    data = Path(__file__).parents[1] / 'sample_data/tiny.jsonl'
    out = run(data, tmp_path, max_qps=100000, bootstrap_samples=20)
    rows = [json.loads(line) for line in (out / 'predictions.jsonl').read_text().splitlines()]
    assert all(r['error'] is None and r['score'] is not None for r in rows)
    assert any('cache_write_failed' in r['warnings'] for r in rows)
    summary = (out / 'summary.md').read_text()
    for value in ['precision', 'recall', 'accuracy', 'tactic_macro_f1', '95% CI', 'Delta vs context']:
        assert value in summary
