import os
from pathlib import Path

import pytest

from voice.contracts import SynthesisError

pytestmark = [pytest.mark.real, pytest.mark.skipif('output' not in os.getenv('VOICE_TEST_REAL', '').split(','), reason='real output disabled')]


def test_real_speed_and_voice(tmp_path):
    from voice.output import build
    synth = build()
    text = 'This is a measured test of speech speed.'
    slow = synth.synthesize(text, str(tmp_path / 'slow.wav'))
    fast = synth.synthesize(text, str(tmp_path / 'fast.wav'), speed=1.5)
    assert fast.duration_s < slow.duration_s
    with pytest.raises(SynthesisError):
        synth.synthesize(text, str(tmp_path / 'bad.wav'), voice='not-a-voice')
