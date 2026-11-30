import asyncio
from pathlib import Path
import time

from fastapi.testclient import TestClient
import pytest

from voice import config
from voice.stubs import StubSpeechInput, StubSynthesizer, StubFeatureExtractor, StubDetector, StubReplyGenerator
from voice.contracts import AudioFormatError


@pytest.fixture
def setup(tmp_path, monkeypatch):
    from voice.orchestrator import Components, create_app
    monkeypatch.setattr(config, 'DATA_DIR', tmp_path)
    monkeypatch.setattr(config, 'PERSIST_SESSIONS', False)
    monkeypatch.setattr(config, 'KEEP_USER_AUDIO', False)
    parts = Components(StubSpeechInput(), StubSynthesizer(), StubFeatureExtractor(), StubReplyGenerator(), StubDetector())
    return parts, create_app


def session(client):
    response = client.post('/api/voice/sessions')
    assert response.status_code == 200
    return response.json()['session_id']


def audio(client, sid, content=b'fixture'):
    return client.post(f'/api/voice/sessions/{sid}/turns/audio', files={'audio': ('clip.wav', content, 'audio/wav')})


def test_happy_path_privacy_audio_and_indices(setup):
    parts, create_app = setup
    with TestClient(create_app(parts)) as client:
        sid = session(client)
        response = audio(client, sid)
        assert response.status_code == 200, response.text
        result = response.json()
        assert result['user_turn']['index'] == 0 and result['assistant_turn']['index'] == 1
        assert set(result['timings_ms']) == {'normalize', 'asr', 'generate', 'features', 'tts', 'detect', 'total'}
        assert result['detection'] == 'done' and result['assistant_turn']['score']
        assert client.get(result['tts_url']).content[:4] == b'RIFF'
        assert result['user_turn']['audio_path'] is None
        assert str(config.DATA_DIR) not in response.text
        assert not list(config.DATA_DIR.rglob('*user.wav')) and not list(config.DATA_DIR.rglob('turns.jsonl'))
        second = client.post(f'/api/voice/sessions/{sid}/turns/text', json={'text': 'Hello'}).json()
        assert second['user_turn']['index'] == 2 and second['assistant_turn']['index'] == 3
        assert client.delete(f'/api/voice/sessions/{sid}').status_code == 204
        assert not config.session_dir(sid).exists()
        assert client.get(result['tts_url']).status_code == 404


@pytest.mark.parametrize('component,code,status', [('extractor','features_failed',200), ('synthesizer','tts_failed',200),
    ('detector','detector_failed',200), ('generator','generator_failed',502), ('speech','bad_audio',422)])
def test_failure_matrix(setup, component, code, status):
    parts, create_app = setup
    class Broken:
        def __getattr__(self, name):
            def fail(*args, **kwargs):
                raise AudioFormatError('private canary')
            return fail
    setattr(parts, component, Broken())
    with TestClient(create_app(parts)) as client:
        sid = session(client)
        response = audio(client, sid)
        assert response.status_code == status
        assert 'private canary' not in response.text
        if status == 200:
            assert code in response.json()['warnings']
        else:
            assert response.json()['error'] == code
            assert client.get(f'/api/voice/sessions/{sid}').json()['turns'] == []
        assert not list(config.DATA_DIR.rglob('*user.wav'))


def test_no_speech_and_input_limits(setup, monkeypatch):
    parts, create_app = setup
    class Silent(StubSpeechInput):
        def transcribe(self, path):
            return super().transcribe(path).model_copy(update={'transcript': '', 'segments': []})
    parts.speech = Silent()
    monkeypatch.setattr(config, 'MAX_UPLOAD_BYTES', 100)
    with TestClient(create_app(parts)) as client:
        sid = session(client)
        assert audio(client, sid).json()['error'] == 'no_speech'
        assert audio(client, sid, b'x' * 101).status_code == 413
        assert client.post(f'/api/voice/sessions/{sid}/turns/audio', files={'audio': ('x', b'x', 'text/plain')}).status_code == 415
        assert client.get(f'/api/voice/audio/{sid}/..%2Fsecret.wav').status_code == 404


def test_pending_detection_and_failure_polling(setup, monkeypatch):
    parts, create_app = setup
    monkeypatch.setattr(config, 'DETECT_WAIT_MS', 10)
    class Slow(StubDetector):
        def analyze(self, *args):
            time.sleep(.25)
            return super().analyze(*args)
    parts.detector = Slow()
    with TestClient(create_app(parts)) as client:
        sid = session(client)
        result = audio(client, sid).json()
        assert result['detection'] == 'pending' and result['tts_url']
        time.sleep(.3)
        polled = client.get(f'/api/voice/sessions/{sid}/turns/1').json()
        assert polled['detection'] == 'done' and polled['assistant_turn']['score']


def test_persistence_and_ttl(setup, monkeypatch):
    parts, create_app = setup
    monkeypatch.setattr(config, 'PERSIST_SESSIONS', True)
    monkeypatch.setattr(config, 'AUDIO_TTL_S', .1)
    app = create_app(parts)
    with TestClient(app) as client:
        sid = session(client)
        audio(client, sid)
        assert (config.session_dir(sid) / 'turns.jsonl').exists()
        time.sleep(.2)
        assert client.get(f'/api/voice/sessions/{sid}').status_code == 404
        assert not config.session_dir(sid).exists()


def test_parallel_generation_features_and_session_sequencing(setup):
    parts, _ = setup
    from voice.orchestrator.pipeline import Pipeline
    class SlowGenerator(StubReplyGenerator):
        def generate(self, history):
            time.sleep(.3)
            return super().generate(history)
    class SlowFeatures(StubFeatureExtractor):
        def extract(self, *args, **kwargs):
            time.sleep(.3)
            return super().extract(*args, **kwargs)
    parts.generator, parts.extractor = SlowGenerator(), SlowFeatures()
    async def scenario():
        pipeline = Pipeline(parts)
        sid = pipeline.store.create()
        first, second = await asyncio.gather(pipeline.run_turn(sid, b'x', 'audio/wav'), pipeline.run_turn(sid, b'x', 'audio/wav'))
        assert first.user_turn.index == 0 and second.user_turn.index == 2
        assert first.timings_ms['total'] < 600
        await pipeline.close()
    asyncio.run(scenario())


def test_late_tts_cannot_resurrect_deleted_session(setup, monkeypatch):
    parts, create_app = setup
    monkeypatch.setenv('VOICE_TTS_TIMEOUT_S', '.01')
    class SlowTTS(StubSynthesizer):
        def synthesize(self, *args, **kwargs):
            time.sleep(.2)
            return super().synthesize(*args, **kwargs)
    parts.synthesizer = SlowTTS()
    with TestClient(create_app(parts)) as client:
        sid = session(client)
        assert 'tts_failed' in audio(client, sid).json()['warnings']
        client.delete(f'/api/voice/sessions/{sid}')
        time.sleep(.3)
        assert not config.session_dir(sid).exists()


def test_existing_backend_mount_accepts_voice_upload_and_delete_cors(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'DATA_DIR', tmp_path)
    from backend.main import app
    with TestClient(app) as client:
        sid = session(client)
        assert audio(client, sid, b'x' * (3 * 1024 * 1024)).status_code == 200
        response = client.options(f'/api/voice/sessions/{sid}', headers={
            'Origin': 'http://localhost:5173', 'Access-Control-Request-Method': 'DELETE'})
        assert response.status_code == 200
