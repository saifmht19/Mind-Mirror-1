import time
from fastapi.testclient import TestClient
from voice import config
from voice.orchestrator import Components, create_app
from voice.stubs import StubSpeechInput, StubSynthesizer, StubFeatureExtractor, StubReplyGenerator, StubDetector


def test_comparison_roles_playback_and_validation(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'DATA_DIR', tmp_path)
    parts = Components(StubSpeechInput(), StubSynthesizer(), StubFeatureExtractor(), StubReplyGenerator(), StubDetector())
    with TestClient(create_app(parts)) as client:
        sid = client.post('/api/voice/sessions').json()['session_id']
        original = client.post(f'/api/voice/sessions/{sid}/turns/text', json={'text':'Hello'}).json()
        url = f'/api/voice/sessions/{sid}/turns/1'
        for speed in (True, 2, None, {}, 'fast'):
            assert client.post(url+'/compare-voice', json={'speed':speed}).status_code == 422
        response = client.post(url+'/compare-voice', json={'speed':1.15})
        assert response.status_code == 200
        for _ in range(100):
            latest = client.get(url).json()
            if latest['assistant_voice']['status'] != 'pending':
                break
            time.sleep(.02)
        analysis = latest['assistant_voice']
        assert analysis['status'] == 'done'
        assert latest['assistant_turn']['score'] == original['assistant_turn']['score']
        assert analysis['baseline_features']['role'] == analysis['delivered_features']['role'] == 'ai'
        assert analysis['baseline_features']['audio_path'] == ''
        assert analysis['baseline_audio']['text'] == analysis['delivered_audio']['text']
        assert analysis['delivered_audio']['duration_s'] < analysis['baseline_audio']['duration_s']
        audio_url = analysis['delivered_audio']['audio_path']
        assert audio_url.startswith('/api/voice/audio/')
        assert client.get(audio_url).status_code == 200
        assert not list(tmp_path.rglob('*_comparison.wav'))
        client.delete(f'/api/voice/sessions/{sid}')
        assert client.get(audio_url).status_code == 404
        assert not (tmp_path/sid).exists()
