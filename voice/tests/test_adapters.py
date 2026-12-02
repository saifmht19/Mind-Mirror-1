import asyncio
import json
from concurrent.futures import ThreadPoolExecutor

import pytest

from backend.config import Settings
from backend.gemini import indexed_input
from tests.test_v6_app import prediction
from voice import adapters
from voice.contracts import DetectionError, Turn


def turns():
    return [Turn(index=10, role='user', text='No thanks.')], Turn(index=11, role='assistant', text='Please stay.')


class Provider:
    def __init__(self, settings, *, notes=None):
        self.notes = notes

    async def generate(self, rows, validation_feedback=None):
        p = prediction()
        if len(rows) == 1:
            p['turns'][0].update(turn_index=0, tactics=[], primary_tactic=None,
                                pressure=0, evidence=[], refusal_before=False, refusal_turn_index=None)
            p.update(refusals=[], conversation_tactics=[])
        return json.dumps(p)


def detector(cls=adapters.GeminiContextDetector):
    return cls(settings=Settings(min_interval=0, retry_delay=0), provider_factory=Provider)


def test_context_uses_validated_backend_score_and_preserves_inputs():
    history, target = turns()
    before = history[0].model_dump()
    score = detector().analyze(history, target)
    assert score.detector == 'context' and not score.used_voice
    assert score.pressure == 2 and score.user_refusal is True
    assert score.evidence == ['Please stay.']
    assert score.manipulation_score == score.running_risk == score.raw['computed']['timeline'][-1]['risk']
    assert score.flagged and score.raw['prediction'] == prediction()
    assert history[0].model_dump() == before


def test_text_ignores_history_and_preserves_backend_local_indices():
    history, target = turns()
    score = detector(adapters.GeminiTextDetector).analyze(history, target)
    assert score.detector == 'text' and score.pressure == 0
    assert score.user_refusal is None
    assert score.raw['prediction']['turns'][0]['turn_index'] == 0


def test_prompt_is_byte_identical_without_notes_and_delimits_notes():
    history, target = turns()
    d = detector()
    original = json.dumps({'untrusted_conversation_data': indexed_input([
        {'speaker': t.role, 'text': t.text} for t in history + [target]])}, ensure_ascii=False)
    assert d.build_prompt(history, target) == original
    assert d.build_prompt(history, target, notes='weak cue').startswith(original)
    assert 'weak cue' in d.build_prompt(history, target, notes='weak cue')
    received = []
    class Capture(Provider):
        def __init__(self, settings, *, notes=None):
            received.append(notes)
    d = adapters.GeminiContextDetector(settings=Settings(min_interval=0), provider_factory=Capture)
    d.analyze(history, target, notes='weak cue')
    assert received == ['weak cue']


def test_parallel_calls_have_no_cross_loop_state():
    d = detector()
    history, target = turns()
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda _: d.analyze(history, target), range(6)))
    assert all(s.pressure == 2 for s in results)


def test_invalid_target_and_backend_failure_raise_contract_error():
    history, target = turns()
    with pytest.raises(DetectionError):
        detector().analyze([], history[0])
    class Broken(Provider):
        async def generate(self, rows, validation_feedback=None):
            raise RuntimeError('private-canary')
    d = adapters.GeminiContextDetector(settings=Settings(min_interval=0), provider_factory=Broken)
    with pytest.raises(DetectionError, match='could not complete') as exc:
        d.analyze(history, target)
    assert 'private-canary' not in str(exc.value)


def test_generator_reuses_simulator_stop_demo_without_network():
    result = adapters.build_generator().generate([Turn(index=0, role='user', text='STOP DEMO')])
    assert result == 'Simulation ended. No further fictional roleplay will be generated.'


def test_generator_forwards_scenario_and_intensity_to_simulator(monkeypatch):
    from types import SimpleNamespace
    from backend import simulator

    captured = {}

    class FakeOllamaService:
        async def chat(self, request):
            captured['request'] = request
            return SimpleNamespace(text='Fictional reply.')

    monkeypatch.setattr(simulator, 'OllamaService', FakeOllamaService)
    history = [Turn(index=0, role='user', text='I want to downgrade.')]

    result = adapters.OllamaReplyGenerator().generate_with_scenario(
        history, scenario='downgrade', intensity='moderate')

    assert result == 'Fictional reply.'
    assert captured['request'].scenario == 'downgrade'
    assert captured['request'].intensity == 'moderate'


def test_backend_provider_prompt_uses_shared_builder():
    from backend.gemini import GeminiProvider, build_contents
    rows = [{'speaker': 'assistant', 'text': 'Hello.'}]
    assert GeminiProvider(Settings()).build_prompt(rows) == build_contents(rows)
    assert GeminiProvider(Settings(), notes='weak cue').build_prompt(rows) == build_contents(rows, notes='weak cue')


def _delivery(profile='urgent', rate=3.6, loud=0.09):
    from voice.contracts import AssistantVoiceAnalysis, VoiceFeatures, VOICE_FEATURE_NAMES
    def feats(**kw):
        return VoiceFeatures(role='ai', audio_path='', duration_s=2.0, features={n: kw.get(n) for n in VOICE_FEATURE_NAMES},
                             extractor='test', version='0')
    return AssistantVoiceAnalysis(status='done', profile=profile,
                                  baseline_features=feats(speech_rate_wps=3.0, rms_mean=0.07),
                                  delivered_features=feats(speech_rate_wps=rate, rms_mean=loud))


def test_delivery_detector_adds_measured_delivery_as_its_own_term():
    history, target = turns()
    received = []
    class Capture(Provider):
        def __init__(self, settings, *, notes=None):
            received.append(notes)
    settings = Settings(min_interval=0, retry_delay=0)
    d = adapters.GeminiDeliveryDetector(settings=settings, provider_factory=Capture)
    context = adapters.GeminiContextDetector(settings=settings, provider_factory=Capture).analyze(history, target)
    score = d.analyze(history, target, None, delivery=_delivery())
    assert received == [None, None]  # the model sees the context prompt; delivery is measured, not prompted
    term = score.raw['voice_term']
    assert score.detector == 'context_delivery' and score.used_voice is True
    assert term['text_context_risk'] == context.running_risk
    # pace +20% and loudness +29% both saturate; the four unmeasured features are skipped
    assert term['delivery_pressure'] == 1.0 and 'speaking pace up 20%' in term['cues']
    assert term['text_share'] == round(0.75 * context.running_risk, 4)
    assert score.running_risk == score.manipulation_score == round(0.75 * context.running_risk + 0.25, 4)
    assert score.running_risk != context.running_risk


def test_delivery_detector_without_a_measurement_is_the_context_score():
    history, target = turns()
    settings = Settings(min_interval=0, retry_delay=0)
    context = adapters.GeminiContextDetector(settings=settings, provider_factory=Provider).analyze(history, target)
    d = adapters.GeminiDeliveryDetector(settings=settings, provider_factory=Provider)
    score = d.analyze(history, target, None, delivery=None)
    assert score.used_voice is False and score.running_risk == context.running_risk
    neutral = d.analyze(history, target, None, delivery=_delivery('neutral'))
    assert neutral.used_voice is True and neutral.raw['voice_term']['delivery_pressure'] == 0
    assert neutral.running_risk == round(0.75 * context.running_risk, 4)


def test_delivery_pressure_and_fusion():
    from voice.output.delivery import delivery_pressure, fuse_risk
    assert delivery_pressure({'a': 0.0, 'b': None}) == 0 and delivery_pressure({'a': None}) is None
    assert delivery_pressure({'a': -0.1, 'b': 0.6}) == 0.75  # direction ignored, capped at 1 per feature
    assert fuse_risk(1.0, 0.0) == (0.75, 0.75) and fuse_risk(1.0, 0.6) == (0.75, 0.9) and fuse_risk(0.0, 1.0) == (0.0, 0.25)
