"""Tests for the librosa voice feature extractor."""

import numpy as np
import soundfile as sf

from voice.contracts import VOICE_FEATURE_NAMES
from voice.features import build


def make_test_wav(path, duration=2.0, frequency=150.0):
    sample_rate = 16_000
    samples = np.arange(int(sample_rate * duration)) / sample_rate
    audio = 0.3 * np.sin(2 * np.pi * frequency * samples)

    sf.write(path, audio, sample_rate)
    return path


def test_extractor_returns_all_required_feature_keys(tmp_path):
    audio_path = make_test_wav(tmp_path / "speech.wav")

    result = build().extract(str(audio_path))

    assert set(result.features) == set(VOICE_FEATURE_NAMES)
    assert result.extractor == "librosa-pyin"
    assert result.version == "1.0.0"
    assert result.role == "user"


def test_extractor_returns_finite_values_or_none(tmp_path):
    audio_path = make_test_wav(tmp_path / "speech.wav")

    result = build().extract(str(audio_path))

    for value in result.features.values():
        assert value is None or np.isfinite(value)


def test_silence_returns_all_none_features(tmp_path):
    audio_path = tmp_path / "silence.wav"
    sf.write(audio_path, np.zeros(32_000), 16_000)

    result = build().extract(str(audio_path))

    assert all(value is None for value in result.features.values())


def test_pitch_is_close_to_synthetic_frequency(tmp_path):
    audio_path = make_test_wav(tmp_path / "pitch.wav")

    result = build().extract(str(audio_path))

    pitch = result.features["f0_mean_hz"]

    assert pitch is not None
    assert abs(pitch - 150.0) <= 15.0


def test_word_rates_are_none_without_segments(tmp_path):
    audio_path = make_test_wav(tmp_path / "speech.wav")

    result = build().extract(str(audio_path))

    assert result.features["speech_rate_wps"] is None
    assert result.features["articulation_rate_wps"] is None


def test_word_rates_are_calculated_with_segments(tmp_path):
    audio_path = make_test_wav(tmp_path / "speech.wav")

    segments = [{"text": "hello there"}, {"text": "how are you"}]

    result = build().extract(str(audio_path), segments=segments)

    assert result.features["speech_rate_wps"] is not None
    assert result.features["speech_rate_wps"] > 0
    assert result.features["articulation_rate_wps"] is not None