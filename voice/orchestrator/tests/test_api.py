import asyncio
from pathlib import Path
import shutil
import subprocess
import time

from fastapi.testclient import TestClient
import pytest

from voice import config
from voice.stubs import StubSpeechInput, StubSynthesizer, StubFeatureExtractor, StubDetector, StubReplyGenerator
from voice.contracts import AudioFormatError
from voice.tests.fixtures import synth_speechlike
from voice.input.ffmpeg_utils import normalize as ffmpeg_normalize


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


def wait_for_path_removed(path, timeout_s=5.0):
    deadline = time.monotonic() + timeout_s
    while path.exists():
        if time.monotonic() >= deadline:
            return False
        time.sleep(.01)
    return True


class ScenarioGenerator(StubReplyGenerator):
    def __init__(self):
        self.selections = []

    def generate_with_scenario(self, history, *, scenario, intensity):
        self.selections.append((scenario, intensity))
        return f'Fictional {scenario} reply at {intensity} intensity.'


def test_audio_route_forwards_demo_scenario(setup):
    parts, create_app = setup
    generator = ScenarioGenerator()
    parts.generator = generator
    with TestClient(create_app(parts)) as client:
        sid = session(client)
        response = client.post(f'/api/voice/sessions/{sid}/turns/audio',
                               files={'audio': ('clip.wav', b'fixture', 'audio/wav')},
                               data={'scenario': 'downgrade', 'intensity': 'moderate'})
        assert response.status_code == 200, response.text
        assert response.json()['assistant_turn']['text'] == 'Fictional downgrade reply at moderate intensity.'
        assert generator.selections == [('downgrade', 'moderate')]


@pytest.mark.skipif(not shutil.which('ffmpeg'), reason='ffmpeg not on PATH')
def test_browser_webm_upload_decodes_through_voice_route(setup, tmp_path):
    parts, create_app = setup
    source_wav = synth_speechlike(tmp_path / 'synthetic.wav')
    recording = tmp_path / 'recording.webm'
    encoded = subprocess.run(
        ['ffmpeg', '-nostdin', '-y', '-v', 'error', '-i', str(source_wav), '-c:a', 'libopus', str(recording)],
        capture_output=True,
        text=True,
        check=False,
    )
    if encoded.returncode != 0:
        pytest.skip(f'ffmpeg could not encode a WebM probe: {encoded.stderr.strip()}')

    class BrowserWebMSpeech(StubSpeechInput):
        def normalize(self, src_path, out_path):
            return ffmpeg_normalize(src_path, out_path)

    parts.speech = BrowserWebMSpeech()
    with TestClient(create_app(parts)) as client:
        sid = session(client)
        response = client.post(
            f'/api/voice/sessions/{sid}/turns/audio',
            files={'audio': ('recording.webm', recording.read_bytes(), 'audio/webm;codecs=opus')},
            data={'scenario': 'neutral', 'intensity': 'subtle'},
        )
        assert response.status_code == 200, response.text
        assert response.json()['user_turn']['text'] == 'this is a stub transcript'


def test_text_route_forwards_demo_scenario(setup):
    parts, create_app = setup
    generator = ScenarioGenerator()
    parts.generator = generator
    with TestClient(create_app(parts)) as client:
        sid = session(client)
        response = client.post(f'/api/voice/sessions/{sid}/turns/text', json={
            'text': 'I want to turn off reminders.', 'scenario': 'notifications', 'intensity': 'subtle'})
        assert response.status_code == 200, response.text
        assert response.json()['assistant_turn']['text'] == 'Fictional notifications reply at subtle intensity.'
        assert generator.selections == [('notifications', 'subtle')]


@pytest.mark.parametrize('fields,code', [
    ({'scenario': 'made-up', 'intensity': 'subtle'}, 'invalid_scenario'),
    ({'scenario': 'neutral', 'intensity': 'extreme'}, 'invalid_intensity'),
])
def test_invalid_demo_options_are_rejected(setup, fields, code):
    parts, create_app = setup
    with TestClient(create_app(parts)) as client:
        sid = session(client)
        response = client.post(f'/api/voice/sessions/{sid}/turns/audio',
                               files={'audio': ('clip.wav', b'fixture', 'audio/wav')}, data=fields)
        assert response.status_code == 422
        assert response.json()['error'] == code
        assert client.get(f'/api/voice/sessions/{sid}').json()['turns'] == []


def test_scenario_unsupported_by_generator_is_explicit(setup):
    parts, create_app = setup
    with TestClient(create_app(parts)) as client:
        sid = session(client)
        response = client.post(f'/api/voice/sessions/{sid}/turns/audio',
                               files={'audio': ('clip.wav', b'fixture', 'audio/wav')},
                               data={'scenario': 'downgrade', 'intensity': 'moderate'})
        assert response.status_code == 503
        assert response.json()['error'] == 'scenario_unsupported'
        assert client.get(f'/api/voice/sessions/{sid}').json()['turns'] == []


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
            if code == 'bad_audio':
                assert 'recording could not be decoded' in response.json()['detail']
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
        assert wait_for_path_removed(config.session_dir(sid)), 'late TTS worker left session files behind'


def test_existing_backend_mount_accepts_voice_upload_and_delete_cors(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'DATA_DIR', tmp_path)
    for kind in ('INPUT', 'OUTPUT', 'FEATURES', 'GENERATOR', 'DETECTOR'):
        monkeypatch.setenv(f'VOICE_IMPL_{kind}', 'stub')
    from backend.main import app
    with TestClient(app) as client:
        sid = session(client)
        response = audio(client, sid, b'x' * (3 * 1024 * 1024))
        assert response.status_code == 200, response.text
        response = client.options(f'/api/voice/sessions/{sid}', headers={
            'Origin': 'http://localhost:5173', 'Access-Control-Request-Method': 'DELETE'})
        assert response.status_code == 200
