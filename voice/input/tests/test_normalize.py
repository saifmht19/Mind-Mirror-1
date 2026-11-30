"""Unit tests for voice.input.ffmpeg_utils.normalize."""
from __future__ import annotations

import shutil
import subprocess
import wave
from pathlib import Path
from unittest.mock import patch

import pytest

from voice.config import USER_SAMPLE_RATE
from voice.contracts import AudioFormatError
from voice.input.ffmpeg_utils import normalize
from voice.tests.fixtures import synth_speechlike, wav_info

_HAS_FFMPEG = shutil.which("ffmpeg") is not None


def _make_stereo_wav(path: Path, sample_rate: int = 44_100, duration_s: float = 1.0) -> Path:
    """Create a valid stereo 16-bit WAV file using stdlib wave."""
    n_frames = int(sample_rate * duration_s)
    # 2 channels * 2 bytes = 4 zero bytes per frame (silence)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(b"\x00\x00\x00\x00" * n_frames)
    return path


@pytest.mark.skipif(not _HAS_FFMPEG, reason="ffmpeg not on PATH")
def test_normalize_stereo_44k_to_canonical(tmp_path: Path) -> None:
    src = _make_stereo_wav(tmp_path / "stereo 44k.wav", sample_rate=44_100, duration_s=1.5)
    out = tmp_path / "nested" / "out canonical.wav"

    ret = normalize(str(src), str(out))

    assert ret == str(out)
    assert out.exists()
    info = wav_info(out)
    assert (info["channels"], info["sample_width"], info["sample_rate"]) == (1, 2, USER_SAMPLE_RATE)
    assert abs(info["duration_s"] - 1.5) < 0.05
    # No leftover temp files
    assert list(out.parent.glob("*.tmp.wav")) == []


@pytest.mark.skipif(not _HAS_FFMPEG, reason="ffmpeg not on PATH")
@pytest.mark.parametrize(
    ("ext", "codec_args"),
    [
        ("mp3", ["-c:a", "libmp3lame"]),
        ("m4a", ["-c:a", "aac"]),
        ("webm", ["-c:a", "libopus"]),
    ],
)
def test_normalize_compressed_formats(tmp_path: Path, ext: str, codec_args: list[str]) -> None:
    base_wav = synth_speechlike(tmp_path / "base.wav", sample_rate=16_000)
    src = tmp_path / f"sample.{ext}"
    proc = subprocess.run(
        ["ffmpeg", "-nostdin", "-y", "-v", "error", "-i", base_wav, *codec_args, str(src)],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        pytest.skip(f"ffmpeg could not encode {ext}: {proc.stderr.strip()}")

    out = tmp_path / f"out_{ext}.wav"
    normalize(str(src), str(out))

    info = wav_info(out)
    assert (info["channels"], info["sample_width"], info["sample_rate"]) == (1, 2, USER_SAMPLE_RATE)
    assert abs(info["duration_s"] - 3.0) < 0.2


def test_normalize_missing_file_raises(tmp_path: Path) -> None:
    with pytest.raises(AudioFormatError, match="not found"):
        normalize(str(tmp_path / "missing.wav"), str(tmp_path / "out.wav"))


@pytest.mark.skipif(not _HAS_FFMPEG, reason="ffmpeg not on PATH")
def test_normalize_garbage_bytes_raises(tmp_path: Path) -> None:
    bad = tmp_path / "garbage.webm"
    bad.write_bytes(b"not-valid-audio-bytes-1234567890")
    out = tmp_path / "out.wav"

    with pytest.raises(AudioFormatError, match="ffmpeg failed"):
        normalize(str(bad), str(out))

    assert not out.exists()
    assert list(tmp_path.glob("*.tmp.wav")) == []


@pytest.mark.skipif(not _HAS_FFMPEG, reason="ffmpeg not on PATH")
def test_normalize_over_60s_raises(tmp_path: Path) -> None:
    long_wav = _make_stereo_wav(tmp_path / "long.wav", sample_rate=8_000, duration_s=61.0)
    out = tmp_path / "out.wav"

    with pytest.raises(AudioFormatError, match="exceeds maximum"):
        normalize(str(long_wav), str(out))

    assert not out.exists()
    assert list(tmp_path.glob("*.tmp.wav")) == []


def test_normalize_ffmpeg_failure_mocked(tmp_path: Path) -> None:
    src = tmp_path / "input.wav"
    src.write_bytes(b"RIFF....")
    out = tmp_path / "out.wav"

    fake_proc = subprocess.CompletedProcess(
        args=["ffmpeg"],
        returncode=1,
        stdout="",
        stderr="first warning\nInvalid data found when processing input\n",
    )
    with patch("voice.input.ffmpeg_utils.subprocess.run", return_value=fake_proc):
        with pytest.raises(AudioFormatError, match="Invalid data found when processing input"):
            normalize(str(src), str(out))

    assert not out.exists()
    assert list(tmp_path.glob("*.tmp.wav")) == []
