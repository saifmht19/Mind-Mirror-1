"""Librosa-based voice feature extraction."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Optional, Sequence

import librosa
import numpy as np
import soundfile as sf

from voice.config import MAX_UTTERANCE_S, PAUSE_MIN_S, USER_SAMPLE_RATE
from voice.contracts import (
    VOICE_FEATURE_NAMES,
    FeatureExtractionError,
    VoiceFeatures,
    VoiceRole,
)

from .framing import (
    FRAME_LENGTH,
    HOP_LENGTH,
    detect_speech_frames,
    find_internal_pauses,
    get_speech_span,
)

logger = logging.getLogger(__name__)

EXTRACTOR_NAME = "librosa-pyin"
EXTRACTOR_VERSION = "1.0.0"


class LibrosaFeatureExtractor:
    """Stateless extractor for canonical 16 kHz mono WAV audio."""

    def extract(
        self,
        audio_path: str,
        segments: Optional[Sequence] = None,
        *,
        role: VoiceRole = "user",
    ) -> VoiceFeatures:
        path = str(audio_path)

        try:
            file_info = sf.info(path)
            duration_s = float(file_info.duration)

            if file_info.frames <= 0 or duration_s <= 0:
                raise ValueError("Audio file is empty")

            y, sr = librosa.load(
                path,
                sr=USER_SAMPLE_RATE,
                mono=True,
            )

            if y.size == 0:
                raise ValueError("Audio file contains no samples")

            if not np.all(np.isfinite(y)):
                raise ValueError("Audio contains non-finite samples")

            # Keep the original duration, but limit expensive pitch analysis.
            analysis_length = min(
                len(y),
                int(MAX_UTTERANCE_S * sr),
            )
            analysis_y = y[:analysis_length]

            rms = librosa.feature.rms(
                y=analysis_y,
                frame_length=FRAME_LENGTH,
                hop_length=HOP_LENGTH,
                center=True,
            )[0]

            speech_mask = detect_speech_frames(rms)
            span = get_speech_span(speech_mask)

            if span is None:
                return self._make_result(
                    path, duration_s, role, self._empty_features()
                )

            first_frame, last_frame_exclusive = span

            speech_indices = np.flatnonzero(speech_mask)
            span_start_sample = max(0, first_frame * HOP_LENGTH)
            span_end_sample = min(
                len(analysis_y),
                (last_frame_exclusive - 1) * HOP_LENGTH + FRAME_LENGTH,
            )
            span_s = (span_end_sample - span_start_sample) / sr

            pauses = find_internal_pauses(
                speech_mask,
                pause_min_s=PAUSE_MIN_S,
                hop_length=HOP_LENGTH,
                sample_rate=sr,
            )
            pause_durations = [pause[2] for pause in pauses]
            total_pause_s = float(sum(pause_durations))

            pause_count = float(len(pauses))
            mean_pause_s = (
                float(np.mean(pause_durations)) if pauses else None
            )
            pause_ratio = (
                total_pause_s / span_s if span_s > 0 else 0.0
            )

            speech_rms = rms[speech_mask]
            rms_mean = float(np.mean(speech_rms))
            rms_std = float(np.std(speech_rms))

            # pYIN runs only on the speech span, not leading/trailing silence.
            pitch_y = analysis_y[span_start_sample:span_end_sample]

            f0_mean = None
            f0_std = None
            f0_range = None
            voiced_ratio = None

            if pitch_y.size:
                f0, voiced_flag, _ = librosa.pyin(
                    pitch_y,
                    fmin=65,
                    fmax=400,
                    sr=sr,
                    frame_length=1024,
                    hop_length=HOP_LENGTH,
                )

                # Align pYIN frame centers to the RMS speech-frame mask.
                pitch_times = librosa.frames_to_time(
                    np.arange(len(f0)),
                    sr=sr,
                    hop_length=HOP_LENGTH,
                )
                rms_indices = np.rint(
                    (pitch_times * sr) / HOP_LENGTH
                ).astype(int) + first_frame

                valid_indices = (
                    (rms_indices >= 0)
                    & (rms_indices < len(speech_mask))
                )
                aligned_speech = np.zeros(len(f0), dtype=bool)
                aligned_speech[valid_indices] = speech_mask[
                    rms_indices[valid_indices]
                ]

                voiced = (
                    aligned_speech
                    & np.asarray(voiced_flag, dtype=bool)
                    & np.isfinite(f0)
                )
                voiced_f0 = np.asarray(f0)[voiced]

                voiced_ratio = (
                    float(np.count_nonzero(voiced))
                    / float(len(speech_indices))
                    if len(speech_indices)
                    else None
                )

                if voiced_f0.size >= 10:
                    f0_mean = float(np.mean(voiced_f0))
                    f0_std = float(np.std(voiced_f0))
                    f0_range = float(
                        np.percentile(voiced_f0, 95)
                        - np.percentile(voiced_f0, 5)
                    )

            word_count = self._count_words(segments)

            speech_rate = None
            articulation_rate = None

            if word_count is not None and span_s > 0:
                speech_rate = float(word_count / span_s)
                articulation_duration = span_s - total_pause_s

                if articulation_duration > 0:
                    articulation_rate = float(
                        word_count / articulation_duration
                    )

            features = {
                "f0_mean_hz": f0_mean,
                "f0_std_hz": f0_std,
                "f0_range_hz": f0_range,
                "rms_mean": rms_mean,
                "rms_std": rms_std,
                "speech_rate_wps": speech_rate,
                "articulation_rate_wps": articulation_rate,
                "pause_count": pause_count,
                "pause_ratio": float(pause_ratio),
                "mean_pause_s": mean_pause_s,
                "voiced_ratio": voiced_ratio,
                "jitter_local": None,
                "shimmer_local": None,
            }

            return self._make_result(path, duration_s, role, features)

        except FeatureExtractionError:
            raise
        except Exception as exc:
            logger.exception("Voice feature extraction failed for %s", path)
            raise FeatureExtractionError(
                f"Could not extract voice features from {path}: {exc}"
            ) from exc

    @staticmethod
    def _count_words(segments: Optional[Sequence]) -> Optional[int]:
        if not segments:
            return None

        count = 0

        for segment in segments:
            if isinstance(segment, dict):
                text = segment.get("text", "")
            else:
                text = getattr(segment, "text", "")

            count += len(str(text).split())

        return count

    @staticmethod
    def _empty_features() -> dict:
        return {name: None for name in VOICE_FEATURE_NAMES}

    @staticmethod
    def _make_result(
        path: str,
        duration_s: float,
        role: VoiceRole,
        features: dict,
    ) -> VoiceFeatures:
        clean_features = {}

        for name in VOICE_FEATURE_NAMES:
            value = features.get(name)

            if value is None:
                clean_features[name] = None
            else:
                number = float(value)
                clean_features[name] = (
                    number if np.isfinite(number) else None
                )

        return VoiceFeatures(
            role=role,
            audio_path=path,
            duration_s=duration_s,
            features=clean_features,
            extractor=EXTRACTOR_NAME,
            version=EXTRACTOR_VERSION,
        )