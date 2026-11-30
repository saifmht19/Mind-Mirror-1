"""Tests for the feature extraction command-line interface."""

import json

import numpy as np
import soundfile as sf

from voice.features.cli import main


def test_cli_extracts_features(tmp_path, monkeypatch, capsys):
    audio_path = tmp_path / "speech.wav"
    sf.write(
        audio_path,
        0.3 * np.sin(2 * np.pi * 150 * np.arange(32_000) / 16_000),
        16_000,
    )

    monkeypatch.setattr(
        "sys.argv",
        ["voice-features", "extract", str(audio_path)],
    )

    assert main() == 0

    output = json.loads(capsys.readouterr().out)
    assert output["extractor"] == "librosa-pyin"
    assert "features" in output


def test_cli_accepts_segments_file(tmp_path, monkeypatch, capsys):
    audio_path = tmp_path / "speech.wav"
    segments_path = tmp_path / "segments.json"

    sf.write(
        audio_path,
        0.3 * np.sin(2 * np.pi * 150 * np.arange(32_000) / 16_000),
        16_000,
    )

    segments_path.write_text(
        json.dumps([{"text": "hello there"}]),
        encoding="utf-8",
    )

    monkeypatch.setattr(
        "sys.argv",
        [
            "voice-features",
            "extract",
            str(audio_path),
            "--segments",
            str(segments_path),
        ],
    )

    assert main() == 0

    output = json.loads(capsys.readouterr().out)
    assert output["features"]["speech_rate_wps"] is not None