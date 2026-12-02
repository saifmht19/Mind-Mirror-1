"""Audio normalization utilities using FFmpeg."""
from __future__ import annotations

import logging
import os
import subprocess
import tempfile
import wave
from pathlib import Path

from voice.config import MAX_UTTERANCE_S, USER_SAMPLE_RATE
from voice.contracts import AudioFormatError

logger = logging.getLogger(__name__)


def wav_duration_s(wav_path: str | Path) -> float:
    """Read duration in seconds from a WAV file header."""
    try:
        with wave.open(str(wav_path), "rb") as w:
            rate = w.getframerate()
            if rate <= 0:
                raise AudioFormatError(f"Invalid sample rate in WAV: {rate}")
            return w.getnframes() / float(rate)
    except (wave.Error, EOFError, OSError) as exc:
        raise AudioFormatError(f"Invalid WAV file {wav_path!r}: {exc}") from exc


def normalize(src_path: str, out_path: str) -> str:
    """Normalize audio, translating filesystem failures to the public contract."""
    try:
        return _normalize(src_path, out_path)
    except OSError as exc:
        raise AudioFormatError(f"Unable to normalize audio: {exc}") from exc


def _normalize(src_path: str, out_path: str) -> str:
    """Convert any supported audio file to canonical WAV (16 kHz, mono, 16-bit PCM).

    Writes atomically via a temporary file in the destination directory and validates
    output size and duration against ``voice.config.MAX_UTTERANCE_S``.
    Raises ``AudioFormatError`` on missing input, FFmpeg failure, empty output, or
    audio longer than ``MAX_UTTERANCE_S``.
    """
    src = Path(src_path)
    if not src.is_file():
        raise AudioFormatError(f"Input audio file not found: {src_path!r}")

    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    fd, tmp_name = tempfile.mkstemp(prefix=f".{out.stem}_", suffix=".tmp.wav", dir=str(out.parent))
    tmp = Path(tmp_name)

    cmd = [
        "ffmpeg",
        "-nostdin",
        "-y",
        "-v",
        "error",
        "-i",
        str(src),
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(USER_SAMPLE_RATE),
        "-sample_fmt",
        "s16",
        "-f",
        "wav",
        str(tmp),
    ]

    try:
        os.close(fd)
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        except FileNotFoundError as exc:
            raise AudioFormatError("ffmpeg executable not found on PATH") from exc

        if proc.returncode != 0:
            stderr_lines = [line.strip() for line in proc.stderr.splitlines() if line.strip()]
            last_err = stderr_lines[-1] if stderr_lines else f"exit code {proc.returncode}"
            raise AudioFormatError(f"ffmpeg failed to normalize {src_path!r}: {last_err}")

        if not tmp.exists() or tmp.stat().st_size == 0:
            raise AudioFormatError(f"ffmpeg produced an empty output file for {src_path!r}")

        duration_s = wav_duration_s(tmp)
        if duration_s <= 0.0:
            raise AudioFormatError(f"Normalized audio has zero duration: {src_path!r}")
        if duration_s > MAX_UTTERANCE_S:
            raise AudioFormatError(
                f"Audio duration {duration_s:.2f}s exceeds maximum {MAX_UTTERANCE_S:.0f}s"
            )

        os.replace(tmp, out)
        logger.debug("Normalized %s -> %s (%.2fs)", src_path, out_path, duration_s)
        return out_path
    finally:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            logger.warning("Could not remove normalization temporary file %s", tmp, exc_info=True)
