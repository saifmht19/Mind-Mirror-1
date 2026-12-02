"""Regression coverage for contract errors at filesystem boundaries."""
from pathlib import Path
from unittest.mock import patch

import pytest

from voice.contracts import AudioFormatError, TranscriptionError
from voice.input.ffmpeg_utils import normalize
from voice.input.whisper_asr import WhisperSpeechInput
from voice.tests.fixtures import synth_speechlike


def test_normalize_parent_is_file(tmp_path: Path):
    source = synth_speechlike(tmp_path / 'source.wav')
    parent = tmp_path / 'blocked'
    parent.write_text('preserve me')
    with pytest.raises(AudioFormatError):
        normalize(source, str(parent / 'output.wav'))
    assert parent.read_text() == 'preserve me'


def test_normalize_replace_failure_preserves_destination(tmp_path: Path):
    source = synth_speechlike(tmp_path / 'source.wav')
    destination = tmp_path / 'output.wav'
    destination.write_bytes(b'existing output')
    with patch('voice.input.ffmpeg_utils.os.replace', side_effect=PermissionError('locked')):
        with pytest.raises(AudioFormatError, match='locked'):
            normalize(source, str(destination))
    assert destination.read_bytes() == b'existing output'
    assert not list(tmp_path.glob('*.tmp.wav'))


@pytest.mark.parametrize('data', [b'', b'RIFF', b'RIFF\x00\x00\x00\x00WAVE'])
def test_transcribe_truncated_header(tmp_path: Path, data: bytes):
    source = tmp_path / 'truncated.wav'
    source.write_bytes(data)
    with pytest.raises(TranscriptionError, match='Invalid WAV'):
        WhisperSpeechInput().transcribe(str(source))


def test_transcribe_unreadable_wav(tmp_path: Path):
    source = synth_speechlike(tmp_path / 'source.wav')
    with patch('voice.input.ffmpeg_utils.wave.open', side_effect=PermissionError('locked')):
        with pytest.raises(TranscriptionError, match='locked'):
            WhisperSpeechInput().transcribe(source)
