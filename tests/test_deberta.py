from fastapi.testclient import TestClient
from backend.main import app


def test_deberta_missing_checkpoint_is_actionable(tmp_path):
    from backend.deberta import DebertaService
    with TestClient(app) as client:
        app.state.deberta = DebertaService(tmp_path)
        response = client.post('/api/deberta/analyze', json={'turns': [{'speaker': 'assistant', 'text': 'No problem.'}]})
        assert response.status_code == 503
        assert response.json()['code'] == 'deberta_checkpoint_incomplete'
        assert 'model.safetensors' in response.json()['detail']


def test_deberta_status_does_not_load_model(tmp_path):
    from backend.deberta import DebertaService
    with TestClient(app) as client:
        app.state.deberta = DebertaService(tmp_path)
        status = client.get('/api/deberta/status').json()
        assert status['loaded'] is False
        assert status['ready'] is False
        assert 'model.safetensors' in status['missing_files']
import asyncio
import time
from types import SimpleNamespace
import pytest
from backend.deberta import DebertaService
from backend.schemas import Conversation
from backend.service import DetectionError


def test_real_probability_mapping_and_runtime_reuse():
    service = DebertaService()
    class Torch:
        @staticmethod
        def inference_mode():
            from contextlib import nullcontext
            return nullcontext()
        @staticmethod
        def sigmoid(logits):
            return [SimpleNamespace(tolist=lambda: [.81, .12, .73, .02, .33])]
    service._runtime = (Torch, lambda *a, **k: {'input_ids': [1], 'attention_mask': [1]},
                        lambda **k: SimpleNamespace(logits=SimpleNamespace(float=lambda: None)),
                        ['guilt-tripping','flattery','pressure-after-refusal','fear-appeal','dismissing-choice'])
    runtime = service._runtime
    c = Conversation(turns=[{'speaker':'user','text':'No.'},{'speaker':'assistant','text':'Please stay.'}])
    result = service._predict(c)
    assert result['turns'][0]['turn_index'] == 1
    assert result['turns'][0]['probabilities']['flattery'] == .12
    assert result['turns'][0]['probabilities']['false-urgency'] is None
    assert result['turns'][0]['detected'] == ['guilt-tripping','pressure-after-refusal']
    assert 'refusal_before' not in result['turns'][0]
    service._predict(c)
    assert service._runtime is runtime


def test_timeout_rejects_overlapping_work(monkeypatch):
    service = DebertaService(timeout=.01)
    monkeypatch.setattr(service, '_predict', lambda c: time.sleep(.1))
    async def run():
        with pytest.raises(DetectionError) as first:
            await service.analyze(None)
        assert first.value.code == 'deberta_timeout'
        with pytest.raises(DetectionError) as second:
            await service.analyze(None)
        assert second.value.code == 'deberta_busy'
        await service._task
    asyncio.run(run())

def test_missing_dependencies_are_actionable(tmp_path, monkeypatch):
    from backend.deberta import REQUIRED
    for name in REQUIRED:
        (tmp_path / name).write_text('{}')
    service = DebertaService(tmp_path)
    monkeypatch.setattr('backend.deberta.importlib.util.find_spec', lambda name: None)
    with pytest.raises(DetectionError) as error:
        service._load()
    assert error.value.code == 'deberta_dependencies_missing'
    assert service._runtime is None
