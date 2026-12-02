"""Unit and real-model tests for voice.input.whisper_asr and voice.input.build."""
from __future__ import annotations

import json
import sys
import threading
import types
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from voice.contracts import SpeechInput, TranscriptionError, Utterance
from voice.input import build
from voice.input.whisper_asr import WhisperSpeechInput
from voice.tests.conftest import real_enabled
from voice.tests.fixtures import synth_speechlike, write_wav


def _word(text: str, start: float, end: float, prob: float = 0.9) -> SimpleNamespace:
    return SimpleNamespace(word=text, start=start, end=end, probability=prob)


def _seg(words: list[SimpleNamespace], no_speech_prob: float = 0.05) -> SimpleNamespace:
    return SimpleNamespace(words=words, no_speech_prob=no_speech_prob)


def test_build_checks_ffmpeg_and_is_lazy() -> None:
    with patch("voice.input.shutil.which", return_value=None):
        with pytest.raises(RuntimeError, match="ffmpeg not found"):
            build()

    with patch("voice.input.shutil.which", return_value="C:/ffmpeg/bin/ffmpeg.exe"):
        impl = build()
        assert isinstance(impl, SpeechInput)
        assert isinstance(impl, WhisperSpeechInput)
        assert impl._model is None  # no model loaded at build() time


def test_transcribe_consumes_lazy_generator_and_builds_word_segments(tmp_path: Path) -> None:
    wav_path = synth_speechlike(tmp_path / "clip.wav", total_s=3.0)
    impl = WhisperSpeechInput(model_name="small", device="cpu", compute_type="int8")

    class FakeModel:
        def __init__(self, *args, **kwargs):
            self.calls = 0

        def transcribe(self, audio_path: str, **kwargs):
            self.calls += 1
            assert kwargs["word_timestamps"] is True
            assert kwargs["vad_filter"] is True

            def _gen():
                yield _seg([_word(" Hello", 0.1, 0.5, 0.8), _word("world ", 0.6, 1.0, 1.0)])
                # Deliberately out of order / slightly past duration to test sorting + clamping
                yield _seg([_word("!", 3.2, 3.5, 0.6), _word("", 1.1, 1.2, 0.5)])

            return _gen(), SimpleNamespace(language="en", duration=99.0)

    fake_model = FakeModel()
    fake_module = types.ModuleType("faster_whisper")
    init_calls = []

    def _factory(*args, **kwargs):
        init_calls.append((args, kwargs))
        return fake_model

    fake_module.WhisperModel = _factory

    with patch.dict(sys.modules, {"faster_whisper": fake_module}):
        utt1 = impl.transcribe(wav_path)
        utt2 = impl.transcribe(wav_path)

    assert len(init_calls) == 1  # cached after first call
    assert fake_model.calls == 2
    assert isinstance(utt1, Utterance)
    assert utt1.transcript == "Hello world !"
    assert [s.text for s in utt1.segments] == ["Hello", "world", "!"]
    assert utt1.segments[-1].end_s <= utt1.duration_s
    assert abs(utt1.duration_s - 3.0) < 0.05  # from WAV header, not Whisper's 99.0
    assert utt1.language == "en"
    assert utt1.asr_model == "faster-whisper:small"
    assert utt1.asr_confidence == pytest.approx((0.8 + 1.0 + 0.6) / 3)
    assert utt2.transcript == utt1.transcript


def test_transcribe_silence_and_high_no_speech_prob_return_empty(tmp_path: Path) -> None:
    wav_path = write_wav(tmp_path / "silence.wav", [0.0] * 16_000, 16_000)
    impl = WhisperSpeechInput()

    class SilenceModel:
        def __init__(self, mode: str):
            self.mode = mode

        def transcribe(self, audio_path: str, **kwargs):
            if self.mode == "empty":
                return iter([]), SimpleNamespace(language="en")
            return iter([_seg([_word("Thank", 0.1, 0.4)], no_speech_prob=0.85)]), SimpleNamespace(
                language="en"
            )

    impl._model = SilenceModel("empty")
    utt_empty = impl.transcribe(wav_path)
    assert utt_empty.transcript == ""
    assert utt_empty.segments == []
    assert utt_empty.asr_confidence is None

    impl._model = SilenceModel("hallucination")
    utt_hall = impl.transcribe(wav_path)
    assert utt_hall.transcript == ""
    assert utt_hall.segments == []


def test_transcribe_errors_raise_transcription_error(tmp_path: Path) -> None:
    impl = WhisperSpeechInput()

    with pytest.raises(TranscriptionError, match="not found"):
        impl.transcribe(str(tmp_path / "missing.wav"))

    bad_wav = tmp_path / "bad.wav"
    bad_wav.write_bytes(b"not a wav")
    with pytest.raises(TranscriptionError, match="Invalid WAV"):
        impl.transcribe(str(bad_wav))

    good_wav = write_wav(tmp_path / "good.wav", [0.0] * 8_000, 16_000)

    class BrokenModel:
        def transcribe(self, *args, **kwargs):
            raise RuntimeError("boom")

    impl._model = BrokenModel()
    with pytest.raises(TranscriptionError, match="boom"):
        impl.transcribe(good_wav)


def _word_error_rate(ref: str, hyp: str) -> float:
    r = ref.lower().split()
    h = hyp.lower().split()
    if not r:
        return 0.0 if not h else 1.0
    dp = list(range(len(h) + 1))
    for i, rw in enumerate(r, 1):
        prev = dp[0]
        dp[0] = i
        for j, hw in enumerate(h, 1):
            cur = dp[j]
            dp[j] = prev if rw == hw else 1 + min(prev, dp[j], dp[j - 1])
            prev = cur
    return dp[-1] / len(r)


@pytest.mark.real
@pytest.mark.skipif(not real_enabled("input"), reason="VOICE_TEST_REAL does not include 'input'")
def test_real_silence_and_concurrency(tmp_path: Path) -> None:
    impl = build()
    silence = write_wav(tmp_path / "silence_2s.wav", [0.0] * 32_000, 16_000)

    def _run():
        return impl.transcribe(silence)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: _run(), range(2)))

    for utt in results:
        assert utt.transcript == ""
        assert utt.segments == []


@pytest.mark.real
@pytest.mark.skipif(not real_enabled("input"), reason="VOICE_TEST_REAL does not include 'input'")
def test_real_manifest_clips() -> None:
    real_dir = Path("voice/tests/fixtures/real")
    manifest_path = real_dir / "MANIFEST.json"
    if not manifest_path.is_file():
        pytest.skip("No real fixtures MANIFEST.json present in voice/tests/fixtures/real/")

    entries = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not entries:
        pytest.skip("MANIFEST.json is empty")

    impl = build()
    for entry in entries:
        clip = real_dir / entry["file"]
        if not clip.is_file():
            pytest.skip(f"Missing real fixture file: {clip}")
        utt = impl.transcribe(str(clip))
        starts = [s.start_s for s in utt.segments]
        assert starts == sorted(starts)
        assert all(0.0 <= s.start_s <= s.end_s <= utt.duration_s + 0.05 for s in utt.segments)
        expected = entry.get("transcript", "").strip()
        if expected:
            assert _word_error_rate(expected, utt.transcript) < 0.30
        else:
            assert utt.transcript == ""


def test_decoding_is_greedy_and_english_models_skip_language_detection() -> None:
    english = WhisperSpeechInput(model_name="base.en")._decode_options()
    assert english["beam_size"] == 1 and english["language"] == "en"
    assert english["word_timestamps"] is True and english["vad_filter"] is True  # features need word timings
    multilingual = WhisperSpeechInput(model_name="small")._decode_options()
    assert multilingual["beam_size"] == 1 and multilingual["language"] is None


def test_warm_up_loads_once_and_consumes_the_decode() -> None:
    consumed = []

    class FakeModel:
        def transcribe(self, audio, **options):
            assert audio.ndim == 1 and options["beam_size"] == 1
            def segments():
                consumed.append(True)
                yield from ()
            return segments(), SimpleNamespace(language="en")

    impl = WhisperSpeechInput(model_name="base.en")
    impl._model = FakeModel()
    impl.warm_up()
    assert consumed == [True]
