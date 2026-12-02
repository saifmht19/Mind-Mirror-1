import importlib
import math
import wave

import pytest

from voice.contracts import SynthesisError


@pytest.mark.parametrize('text,expected', [
    ('# Hello **friend** 😊 https://example.org.', 'Hello friend link.'),
    ('Hi.\n```python\nsecret()\n```\nBye.', 'Hi. Bye.'),
    ('[Read this](https://example.org) and `hello`.', 'Read this and hello.'),
])
def test_clean(text, expected):
    from voice.output.text_clean import clean_for_speech
    assert clean_for_speech(text) == expected


@pytest.mark.parametrize('text', ['', '😊', '```\nx = 1\n```', '...'])
def test_empty_speech(text):
    from voice.output.text_clean import clean_for_speech
    with pytest.raises(SynthesisError, match='nothing to speak'):
        clean_for_speech(text)


@pytest.mark.parametrize('text,expected', [
    ('Dr. Smith paid 3.5 dollars. Next.', ['Dr. Smith paid 3.5 dollars.', 'Next.']),
    ('Try e.g. tea. Then rest.', ['Try e.g. tea.', 'Then rest.']),
    ('Wait... really? Yes!', ['Wait... really?', 'Yes!']),
    ('He said "Hello." Then left.', ['He said "Hello."', 'Then left.']),
    ('- One item\n- Two items', ['One item', 'Two items']),
])
def test_split(text, expected):
    from voice.output.text_clean import split_sentences
    assert split_sentences(text) == expected


def test_long_sentence_is_bounded_without_losing_words():
    from voice.output.text_clean import split_sentences
    text = ' '.join(['word'] * 200)
    parts = split_sentences(text)
    assert len(parts) > 1 and max(map(len, parts)) <= 300
    assert ' '.join(parts) == text


def fake_factory(**kwargs):
    class Pipeline:
        def load_voice(self, voice):
            if voice != 'af_heart':
                raise ValueError('unknown voice')

        def __call__(self, text, *, voice, speed, split_pattern):
            import numpy as np
            yield text, '', np.zeros(int(24000 / speed), dtype=np.float32)
    return Pipeline()


def test_lazy_loading_and_incremental_stream(tmp_path):
    from voice.output.kokoro_tts import KokoroSynthesizer
    calls = []
    def factory(**kwargs):
        calls.append(kwargs)
        return fake_factory(**kwargs)
    synth = KokoroSynthesizer(pipeline_factory=factory)
    assert not calls
    stream = synth.synthesize_stream('Hello. There.', str(tmp_path))
    first = next(stream)
    assert first.text == 'Hello.' and len(calls) == 1
    assert not (tmp_path / 'chunk_0001.wav').exists()
    assert next(stream).text == 'There.'
    with pytest.raises(StopIteration):
        next(stream)
    result = synth.synthesize('Hello. There.', str(tmp_path / 'one.wav'))
    with wave.open(result.audio_path) as wav:
        assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (24000, 1, 2)
        assert result.duration_s == wav.getnframes() / 24000 == 2.15
    assert len(calls) == 1


@pytest.mark.parametrize('speed', [0.4, 2.1, float('nan'), float('inf')])
def test_invalid_speed_before_loading(speed, tmp_path):
    from voice.output.kokoro_tts import KokoroSynthesizer
    with pytest.raises(ValueError):
        KokoroSynthesizer(pipeline_factory=fake_factory).synthesize('Hi', str(tmp_path / 'x.wav'), speed=speed)


def test_invalid_voice_and_model_failures(tmp_path):
    from voice.output.kokoro_tts import KokoroSynthesizer
    for voice in ['unknown', '../private.pt', 'af_heart,af_bella']:
        with pytest.raises(SynthesisError):
            KokoroSynthesizer(pipeline_factory=fake_factory).synthesize('Hi', str(tmp_path / 'x.wav'), voice=voice)
    def broken(**kwargs):
        raise RuntimeError('not available')
    with pytest.raises(SynthesisError):
        KokoroSynthesizer(pipeline_factory=broken).synthesize('Hi', str(tmp_path / 'x.wav'))


def test_warm_up_loads_pipeline_and_voice_without_writing_files(tmp_path):
    from voice.output.kokoro_tts import KokoroSynthesizer
    loads = []
    def factory(**kwargs):
        loads.append(kwargs)
        return fake_factory(**kwargs)
    synth = KokoroSynthesizer(pipeline_factory=factory)
    synth.warm_up()
    synth.warm_up()
    assert len(loads) == 1  # loaded once, reused by later calls
    assert not list(tmp_path.iterdir())
    assert synth.synthesize('Hi.', str(tmp_path / 'x.wav')).duration_s > 0
