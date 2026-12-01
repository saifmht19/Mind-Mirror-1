"""Module 1: Speech Input (FFmpeg normalization + faster-whisper ASR)."""
from __future__ import annotations

import shutil

from voice.contracts import SpeechInput

from .whisper_asr import WhisperSpeechInput


def build() -> SpeechInput:
    """Return the real SpeechInput implementation after verifying ffmpeg is available."""
    if shutil.which("ffmpeg") is None:
        raise RuntimeError(
            "ffmpeg not found on PATH; install it (e.g. 'winget install Gyan.FFmpeg') "
            "and reopen your terminal."
        )
    return WhisperSpeechInput()
