import numpy as np
import pytest
import soundfile as sf

from voice import config
from voice.contracts import SynthesisError, TTSResult
from voice.output import delivery

SR = config.TTS_SAMPLE_RATE


def tone(seconds, amp=0.3):
    t = np.arange(int(seconds * SR)) / SR
    return (amp * np.sin(2 * np.pi * 220 * t)).astype(np.float32)


def speech_with_gap():
    # two "phrases" separated by a 300 ms silence
    return np.concatenate([tone(0.5), np.zeros(int(0.3 * SR), np.float32), tone(0.5)])


def test_profiles_are_bounded_and_neutral_is_identity():
    for name, p in delivery.PROFILES.items():
        assert 0.5 <= p.speed <= 2.0, name
        assert 0 <= p.pause_s <= 1.0 and -4 <= p.pitch_semitones <= 4 and -12 <= p.gain_db <= 6
    n = delivery.PROFILES['neutral']
    assert (n.speed, n.pause_s, n.pitch_semitones, n.gain_db) == (1.0, 0.0, 0.0, 0.0)


def test_extend_pauses_lengthens_internal_silence_only():
    y = speech_with_gap()
    out = delivery.extend_pauses(y, SR, extra_s=0.4)
    assert len(out) == pytest.approx(len(y) + 0.4 * SR, abs=SR * 0.02)
    # no silence added at the start: the clip still begins with sound
    assert np.abs(out[: int(0.05 * SR)]).max() > 0.1


def test_extend_pauses_zero_is_identity():
    y = speech_with_gap()
    assert np.array_equal(delivery.extend_pauses(y, SR, 0.0), y)


def test_loudness_is_relative_to_a_shared_reference_and_never_clips():
    quiet, loud = tone(0.4, amp=0.05), tone(0.4, amp=0.9)
    rms = lambda y: float(np.sqrt(np.mean(y ** 2)))
    # neutral (0 dB) lands on the same reference whatever the input level
    assert rms(delivery.set_loudness(quiet, 0.0)) == pytest.approx(rms(delivery.set_loudness(loud, 0.0)), rel=0.02)
    # +6 dB is about twice the RMS of 0 dB; -6 dB about half
    ref = rms(delivery.set_loudness(quiet, 0.0))
    assert rms(delivery.set_loudness(quiet, 6.0)) / ref == pytest.approx(2.0, rel=0.1)
    assert rms(delivery.set_loudness(quiet, -6.0)) / ref == pytest.approx(0.5, rel=0.05)
    assert np.abs(delivery.set_loudness(loud, 6.0)).max() <= 0.99


class FakeSynth:
    def __init__(self):
        self.calls = []

    def synthesize(self, text, out_path, *, voice=None, speed=1.0):
        self.calls.append(speed)
        sf.write(out_path, speech_with_gap(), SR, subtype='PCM_16')
        return TTSResult(audio_path=out_path, duration_s=1.3, text=text, voice=voice or 'af_heart', engine='fake')


def test_render_applies_profile_and_writes_canonical_wav(tmp_path):
    synth = FakeSynth()
    out = tmp_path / 'urgent.wav'
    res = delivery.render(synth, 'Act now.', str(out), 'guilt')
    p = delivery.PROFILES['guilt']
    assert synth.calls == [p.speed]
    info = sf.info(str(out))
    assert (info.samplerate, info.channels, info.subtype) == (SR, 1, 'PCM_16')
    assert res.duration_s == pytest.approx(info.duration, abs=1e-3)
    assert res.duration_s > 1.3  # guilt adds pause time
    assert res.text == 'Act now.'


def test_render_rejects_unknown_profile(tmp_path):
    with pytest.raises(SynthesisError):
        delivery.render(FakeSynth(), 'x', str(tmp_path / 'x.wav'), 'sarcastic')


def test_delivery_notes_name_measured_changes_and_skip_noise():
    base = {'speech_rate_wps': 3.0, 'mean_pause_s': 0.5, 'f0_mean_hz': 200.0, 'rms_mean': 0.05, 'pause_ratio': 0.2}
    fast = {'speech_rate_wps': 3.6, 'mean_pause_s': 0.3, 'f0_mean_hz': 202.0, 'rms_mean': 0.05, 'pause_ratio': 0.1}
    deltas = delivery.relative_changes(base, fast)
    assert deltas['speech_rate_wps'] == pytest.approx(0.2)
    note = delivery.render_notes(deltas)
    assert 'speaking pace up 20%' in note and 'pause length down 40%' in note
    assert 'pitch' not in note  # 1% change is below threshold
    assert delivery.render_notes(delivery.relative_changes(base, base)) is None
