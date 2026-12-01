"""Unit tests for voice.input.cli."""
from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import MagicMock, patch

from voice.contracts import AudioFormatError, Segment, TranscriptionError, Utterance
from voice.input.cli import main


def test_cli_normalize_success(capsys, tmp_path: Path) -> None:
    fake = MagicMock()
    fake.normalize.return_value = str(tmp_path / "out.wav")

    with patch("voice.input.cli.build", return_value=fake):
        rc = main(["normalize", "in.mp3", str(tmp_path / "out.wav")])

    assert rc == 0
    captured = capsys.readouterr()
    assert str(tmp_path / "out.wav") in captured.out
    assert captured.err == ""


def test_cli_transcribe_success(capsys) -> None:
    utt = Utterance(
        audio_path="clip.wav",
        duration_s=1.2,
        transcript="hello world",
        language="en",
        segments=[
            Segment(start_s=0.1, end_s=0.5, text="hello"),
            Segment(start_s=0.6, end_s=1.0, text="world"),
        ],
        asr_model="faster-whisper:small",
        asr_confidence=0.95,
    )
    fake = MagicMock()
    fake.transcribe.return_value = utt

    with patch("voice.input.cli.build", return_value=fake):
        rc = main(["transcribe", "clip.wav"])

    assert rc == 0
    captured = capsys.readouterr()
    data = json.loads(captured.out)
    assert data["transcript"] == "hello world"
    assert len(data["segments"]) == 2


def test_cli_user_errors_no_traceback(capsys) -> None:
    fake = MagicMock()
    fake.normalize.side_effect = AudioFormatError("bad audio")
    fake.transcribe.side_effect = TranscriptionError("missing wav")

    with patch("voice.input.cli.build", return_value=fake):
        rc1 = main(["normalize", "bad.mp3", "out.wav"])
        err1 = capsys.readouterr().err
        rc2 = main(["transcribe", "missing.wav"])
        err2 = capsys.readouterr().err

    assert rc1 == 1
    assert "Error: bad audio" in err1
    assert "Traceback" not in err1

    assert rc2 == 1
    assert "Error: missing wav" in err2
    assert "Traceback" not in err2
