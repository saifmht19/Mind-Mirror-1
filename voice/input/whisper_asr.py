"""Faster-Whisper speech-to-text implementation for Module 1."""
from __future__ import annotations

import logging
import struct
import threading
import wave
from pathlib import Path
from typing import Any, Optional

import numpy as np

from voice import config
from voice.contracts import AudioFormatError, Segment, TranscriptionError, USER_SAMPLE_RATE, Utterance

from .ffmpeg_utils import normalize as ffmpeg_normalize
from .ffmpeg_utils import wav_duration_s

logger = logging.getLogger(__name__)


def _read_wav_as_float32(wav_path: str) -> np.ndarray:
    """Read a canonical 16-bit mono WAV file into a float32 numpy array in [-1, 1].

    We read the WAV ourselves to bypass ``faster-whisper``'s internal ``av.open()``
    call, which is incompatible with ``av >= 19`` (removed ``metadata_errors`` kwarg).
    """
    with wave.open(wav_path, "rb") as w:
        n_frames = w.getnframes()
        raw = w.readframes(n_frames)
    samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    return samples

_NO_SPEECH_PROB_THRESHOLD = 0.6


class WhisperSpeechInput:
    """Real ``SpeechInput`` implementation backed by FFmpeg and faster-whisper."""

    def __init__(
        self,
        model_name: Optional[str] = None,
        device: Optional[str] = None,
        compute_type: Optional[str] = None,
    ) -> None:
        self._model_name = model_name or config.WHISPER_MODEL
        self._device = device or config.WHISPER_DEVICE
        self._compute_type = compute_type or config.WHISPER_COMPUTE_TYPE
        self._model: Any = None
        self._model_lock = threading.Lock()
        self._transcribe_lock = threading.Lock()

    def _get_model(self) -> Any:
        if self._model is not None:
            return self._model
        with self._model_lock:
            if self._model is None:
                logger.info(
                    "Loading faster-whisper model=%s device=%s compute_type=%s",
                    self._model_name,
                    self._device,
                    self._compute_type,
                )
                from faster_whisper import WhisperModel

                self._model = WhisperModel(
                    self._model_name,
                    device=self._device,
                    compute_type=self._compute_type,
                )
        return self._model

    def _decode_options(self) -> dict:
        """Greedy decoding, and no language-detection pass for English-only (``*.en``) models.

        Measured on the demo laptop (7.6 s utterance, warm): small beam=5 auto-language 16.1 s, small greedy
        English 7.0 s, base.en greedy 2.3 s with the same transcript. Short single-speaker turns gain little
        from beam search, so beam_size=1 is used for every model.
        """
        return dict(
            word_timestamps=True,
            vad_filter=True,
            beam_size=1,
            condition_on_previous_text=False,
            language="en" if self._model_name.endswith(".en") else None,
        )

    def warm_up(self) -> None:
        """Load the model and run one tiny decode so the first real turn skips model loading."""
        model = self._get_model()
        with self._transcribe_lock:
            segments, _ = model.transcribe(np.zeros(USER_SAMPLE_RATE // 2, dtype=np.float32), **self._decode_options())
            list(segments)  # consume the lazy iterator so the decode actually runs

    def normalize(self, src_path: str, out_path: str) -> str:
        """Convert any supported audio file to canonical 16 kHz mono 16-bit WAV."""
        return ffmpeg_normalize(src_path, out_path)

    def transcribe(self, audio_path: str) -> Utterance:
        """Transcribe a canonical WAV file into an ``Utterance`` with word-level segments."""
        path = Path(audio_path)
        if not path.is_file():
            raise TranscriptionError(f"Audio file not found: {audio_path!r}")

        try:
            duration_s = wav_duration_s(path)
        except AudioFormatError as exc:
            raise TranscriptionError(f"Invalid WAV input for transcription: {exc}") from exc

        asr_model = f"faster-whisper:{self._model_name}"

        try:
            model = self._get_model()
            audio_array = _read_wav_as_float32(str(path))
            with self._transcribe_lock:
                segments_iter, info = model.transcribe(audio_array, **self._decode_options())
                raw_segments = list(segments_iter)
        except Exception as exc:
            raise TranscriptionError(f"Whisper transcription failed: {exc}") from exc

        language = getattr(info, "language", None)

        if not raw_segments or all(
            getattr(seg, "no_speech_prob", 0.0) > _NO_SPEECH_PROB_THRESHOLD for seg in raw_segments
        ):
            logger.debug("No speech detected in %s", audio_path)
            return Utterance(
                audio_path=audio_path,
                sample_rate=USER_SAMPLE_RATE,
                duration_s=duration_s,
                transcript="",
                language=language,
                segments=[],
                asr_model=asr_model,
                asr_confidence=None,
            )

        word_segments: list[Segment] = []
        probs: list[float] = []
        for seg in raw_segments:
            for w in getattr(seg, "words", None) or []:
                text = str(w.word).strip()
                if not text:
                    continue
                start_s = max(0.0, min(float(w.start), duration_s))
                end_s = max(start_s, min(float(w.end), duration_s))
                word_segments.append(Segment(start_s=start_s, end_s=end_s, text=text))
                if getattr(w, "probability", None) is not None:
                    probs.append(float(w.probability))

        word_segments.sort(key=lambda s: (s.start_s, s.end_s))
        transcript = " ".join(s.text for s in word_segments).strip()
        confidence = (
            max(0.0, min(1.0, sum(probs) / len(probs))) if probs and transcript else None
        )

        logger.debug("Transcribed %s (%d words, lang=%s)", audio_path, len(word_segments), language)
        return Utterance(
            audio_path=audio_path,
            sample_rate=USER_SAMPLE_RATE,
            duration_s=duration_s,
            transcript=transcript,
            language=language,
            segments=word_segments,
            asr_model=asr_model,
            asr_confidence=confidence,
        )
