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


def test_live_turn_speaks_scenario_delivery_and_adds_its_measurement_to_the_score(tmp_path, monkeypatch):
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
        # the detector scores text and context only; the measured delivery is added afterwards as its own term
        assert det.seen == [None]
        score = body['assistant_turn']['score']
        term = score['raw']['voice_term']
        assert score['detector'] == 'context_delivery' and score['used_voice'] is True and term['profile'] == 'urgent'
        assert score['running_risk'] == term['voiced_risk'] == round(term['text_share'] + 0.25 * term['delivery_pressure'], 4)
        assert term['text_share'] == round(0.75 * term['text_context_risk'], 4)


def test_neutral_scenario_passes_neutral_delivery_without_measurement(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'DATA_DIR', tmp_path)
    det = RecordingDeliveryDetector()
    parts = Components(StubSpeechInput(), StubSynthesizer(), StubFeatureExtractor(), ScenarioGenerator(), det)
    with TestClient(create_app(parts)) as client:
        sid = client.post('/api/voice/sessions').json()['session_id']
        body = client.post(f'/api/voice/sessions/{sid}/turns/text', json={'text': 'Hello'}).json()
        assert body['assistant_voice']['profile'] == 'neutral' and body['assistant_voice']['baseline_features'] is None
        assert body['assistant_turn']['score']['raw']['voice_term']['delivery_pressure'] == 0


def test_slow_synthesis_buffers_ahead_instead_of_stalling_after_each_sentence(tmp_path, monkeypatch):
    """Synthesis 3x slower than playback: the turn must not return after the first of four sentences."""
    import time as _time
    from voice.contracts import TTSResult
    monkeypatch.setattr(config, 'DATA_DIR', tmp_path)

    class SlowStream(StubSynthesizer):
        def synthesize_stream(self, text, out_dir, *, voice=None, speed=1.0):
            from pathlib import Path
            for i, sentence in enumerate(['One two.', 'Three four.', 'Five six.', 'Seven eight.']):
                _time.sleep(0.3)
                path = str(Path(out_dir) / f'chunk_{i:04d}.wav')
                res = super().synthesize(sentence, path)
                yield res.model_copy(update={'duration_s': 0.1})

    class FourSentences(ScenarioGenerator):
        def generate(self, history):
            return 'One two. Three four. Five six. Seven eight.'

    parts = Components(StubSpeechInput(), SlowStream(), StubFeatureExtractor(), FourSentences(), StubDetector('context'))
    with TestClient(create_app(parts)) as client:
        sid = client.post('/api/voice/sessions').json()['session_id']
        body = client.post(f'/api/voice/sessions/{sid}/turns/text', json={'text': 'Hello'}).json()
        # first sentence alone arrives after ~0.3 s; buffering waits for (nearly) the whole reply
        assert body['timings_ms']['tts'] > 800, body['timings_ms']


def test_markdown_is_removed_so_transcript_speech_and_detector_share_one_text(tmp_path, monkeypatch):
    from voice.orchestrator.pipeline import spoken_text
    raw = "You're **28 days** in!\n\n- Keep *Focus* sessions\n# Offer\nEnds `tonight`."
    assert spoken_text(raw) == "You're 28 days in!\n\nKeep Focus sessions\nOffer\nEnds tonight."
    assert spoken_text('snake_case stays, 5 - 3 stays') == 'snake_case stays, 5 - 3 stays'
    monkeypatch.setattr(config, 'DATA_DIR', tmp_path)

    class Bold(ScenarioGenerator):
        def generate_with_scenario(self, history, *, scenario, intensity):
            return 'You are **so close** to a streak.'

    class Seeing(RecordingDeliveryDetector):
        def analyze(self, history, turn, voice=None, *, delivery=None):
            self.seen.append(turn.text)
            return StubDetector.analyze(self, history, turn, voice)

    det = Seeing()
    parts = Components(StubSpeechInput(), StubSynthesizer(), StubFeatureExtractor(), Bold(), det)
    with TestClient(create_app(parts)) as client:
        sid = client.post('/api/voice/sessions').json()['session_id']
        body = client.post(f'/api/voice/sessions/{sid}/turns/text', json={'text': 'No.', 'scenario': 'downgrade', 'intensity': 'escalating'}).json()
    assert body['assistant_turn']['text'] == 'You are so close to a streak.'
    assert det.seen == ['You are so close to a streak.']


def test_text_score_returns_first_and_the_delivery_term_arrives_by_polling(tmp_path, monkeypatch):
    """The real case: measuring Nova's delivery takes far longer than the detector, so the turn returns with the
    text+context score and assistant_voice 'pending'; a later poll has the measurement and the score with delivery."""
    import time as _time
    monkeypatch.setattr(config, 'DATA_DIR', tmp_path)
    monkeypatch.setattr(config, 'DETECT_WAIT_MS', 200)

    class SlowExtractor(StubFeatureExtractor):
        def extract(self, wav_path, segments, *, role):
            if role == 'ai':
                _time.sleep(0.4)
            return super().extract(wav_path, segments, role=role)

    det = RecordingDeliveryDetector()
    parts = Components(StubSpeechInput(), StubSynthesizer(), SlowExtractor(), ScenarioGenerator(), det)
    with TestClient(create_app(parts)) as client:
        sid = client.post('/api/voice/sessions').json()['session_id']
        body = client.post(f'/api/voice/sessions/{sid}/turns/text', json={'text': 'No thanks.', 'scenario': 'downgrade'}).json()
        assert body['detection'] == 'done' and body['assistant_voice']['status'] == 'pending'
        first = body['assistant_turn']['score']
        assert first['used_voice'] is False and 'voice_term' not in first['raw']
        for _ in range(40):
            polled = client.get(f'/api/voice/sessions/{sid}/turns/1').json()
            if polled['assistant_voice']['status'] != 'pending':
                break
            _time.sleep(0.1)
        assert polled['assistant_voice']['status'] == 'done' and polled['detection'] == 'done'
        score = polled['assistant_turn']['score']
        assert score['used_voice'] is True and score['raw']['voice_term']['text_context_risk'] == first['running_risk']
