"""Speech-frame detection and internal-pause calculations."""

import numpy as np
from scipy.ndimage import median_filter


FRAME_LENGTH = 400  # 25 ms at 16 kHz
HOP_LENGTH = 160    # 10 ms at 16 kHz
SAMPLE_RATE = 16_000


def detect_speech_frames(rms: np.ndarray) -> np.ndarray:
    """Return a median-filtered boolean mask identifying speech frames."""
    rms = np.asarray(rms, dtype=float)

    if rms.ndim != 1:
        raise ValueError("rms must be a one-dimensional array")

    if rms.size == 0:
        return np.zeros(0, dtype=bool)

    threshold = max(0.1 * float(np.percentile(rms, 95)), 1e-4)
    speech = rms > threshold

    filtered = median_filter(
        speech.astype(np.uint8),
        size=5,
        mode="nearest",
    )

    return filtered.astype(bool)


def get_speech_span(
    speech_mask: np.ndarray,
    *,
    frame_length: int = FRAME_LENGTH,
) -> tuple[int, int] | None:
    """Return the first speech frame and last speech frame (exclusive)."""
    mask = np.asarray(speech_mask, dtype=bool)

    if mask.ndim != 1:
        raise ValueError("speech_mask must be one-dimensional")

    speech_indices = np.flatnonzero(mask)

    if speech_indices.size == 0:
        return None

    return int(speech_indices[0]), int(speech_indices[-1]) + 1


def find_internal_pauses(
    speech_mask: np.ndarray,
    *,
    pause_min_s: float,
    hop_length: int = HOP_LENGTH,
    sample_rate: int = SAMPLE_RATE,
) -> list[tuple[int, int, float]]:
    """
    Find qualifying non-speech runs strictly inside the speech span.

    Each result contains (start_frame, end_frame, duration_seconds).
    The end frame is exclusive.
    """
    mask = np.asarray(speech_mask, dtype=bool)

    if mask.ndim != 1:
        raise ValueError("speech_mask must be one-dimensional")

    if hop_length <= 0 or sample_rate <= 0:
        raise ValueError("hop_length and sample_rate must be positive")

    if pause_min_s < 0:
        raise ValueError("pause_min_s cannot be negative")

    span = get_speech_span(mask)

    if span is None:
        return []

    first_speech, last_speech_exclusive = span
    minimum_frames = int(np.ceil(pause_min_s * sample_rate / hop_length))

    pauses = []
    index = first_speech

    while index < last_speech_exclusive:
        if mask[index]:
            index += 1
            continue

        run_start = index

        while index < last_speech_exclusive and not mask[index]:
            index += 1

        run_end = index
        run_length = run_end - run_start

        if run_length >= minimum_frames:
            duration_s = run_length * hop_length / sample_rate
            pauses.append((run_start, run_end, duration_s))

    return pauses