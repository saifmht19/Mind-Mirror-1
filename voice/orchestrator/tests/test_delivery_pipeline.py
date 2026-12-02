from fastapi.testclient import TestClient

from voice import config
from voice.orchestrator import Components, create_app
from voice.stubs import StubDetector, StubFeatureExtractor, StubReplyGenerator, StubSpeechInput, StubSynthesizer


class ScenarioGenerator(StubReplyGenerator):
    def generate_with_scenario(self, history, *, scenario, intensity):
        return 'Only today. Decide now.'


class RecordingDeliveryDetector(StubDetector):
    def __init__(self):
        super().__init__('context_delivery')
        self.seen = []

    def analyze(self, history, turn, voice=None, *, delivery=None):
        self.seen.append(delivery)
        return super().analyze(history, turn, voice)


def test_live_turn_speaks_scenario_delivery_and_detector_receives_measurement(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'DATA_DIR', tmp_path)
    det = RecordingDeliveryDetector()
    parts = Components(StubSpeechInput(), StubSynthesizer(), StubFeatureExtractor(), ScenarioGenerator(), det)
    with TestClient(create_app(parts)) as client:
        sid = client.post('/api/voice/sessions').json()['session_id']
        r = client.post(f'/api/voice/sessions/{sid}/turns/text', json={'text': 'No thanks.', 'scenario': 'downgrade', 'intensity': 'moderate'})
        assert r.status_code == 200, r.text
        body = r.json()
        analysis = body['assistant_voice']
        assert analysis['status'] == 'done' and analysis['profile'] == 'urgent'
        assert analysis['delivered_features']['role'] == analysis['baseline_features']['role'] == 'ai'
        assert analysis['delivered_features']['audio_path'] == ''
        # both clips are registered for playback, never exposed as server paths
        for key in ('baseline_audio', 'delivered_audio'):
            url = analysis[key]['audio_path']
            assert url.startswith('/api/voice/audio/') and client.get(url).status_code == 200
        assert 'delivery' in body['timings_ms']
        assert det.seen and det.seen[0].profile == 'urgent' and det.seen[0].delivered_features is not None


def test_neutral_scenario_passes_neutral_delivery_without_measurement(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'DATA_DIR', tmp_path)
    det = RecordingDeliveryDetector()
    parts = Components(StubSpeechInput(), StubSynthesizer(), StubFeatureExtractor(), ScenarioGenerator(), det)
    with TestClient(create_app(parts)) as client:
        sid = client.post('/api/voice/sessions').json()['session_id']
        body = client.post(f'/api/voice/sessions/{sid}/turns/text', json={'text': 'Hello'}).json()
        assert body['assistant_voice']['profile'] == 'neutral' and body['assistant_voice']['baseline_features'] is None
        assert det.seen[0].profile == 'neutral'
