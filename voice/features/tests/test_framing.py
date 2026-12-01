"""Tests for speech-frame and pause detection."""

import numpy as np

from voice.features.framing import (
    detect_speech_frames,
    find_internal_pauses,
    get_speech_span,
)


def test_empty_rms_returns_empty_mask():
    result = detect_speech_frames(np.array([]))

    assert result.dtype == bool
    assert result.size == 0


def test_detect_speech_frames():
    rms = np.array([0.0] * 10 + [0.5] * 20 + [0.0] * 10)

    result = detect_speech_frames(rms)

    assert result.dtype == bool
    assert result.any()
    assert not result[:5].any()
    assert not result[-5:].any()


def test_get_speech_span():
    mask = np.array([False, True, True, False, True, False])

    assert get_speech_span(mask) == (1, 5)


def test_get_speech_span_without_speech():
    mask = np.zeros(10, dtype=bool)

    assert get_speech_span(mask) is None


def test_find_internal_pauses():
    # Two internal pauses: 30 frames (0.30 s) and 40 frames (0.40 s).
    mask = np.array(
        [False] * 5
        + [True] * 20
        + [False] * 30
        + [True] * 20
        + [False] * 40
        + [True] * 20
        + [False] * 5
    )

    pauses = find_internal_pauses(
        mask,
        pause_min_s=0.25,
    )

    assert len(pauses) == 2
    assert abs(pauses[0][2] - 0.30) < 0.001
    assert abs(pauses[1][2] - 0.40) < 0.001


def test_short_internal_gap_is_not_a_pause():
    mask = np.array([True] * 10 + [False] * 10 + [True] * 10)

    pauses = find_internal_pauses(
        mask,
        pause_min_s=0.25,
    )

    assert pauses == []


def test_leading_and_trailing_silence_are_not_pauses():
    mask = np.array([False] * 30 + [True] * 40 + [False] * 30)

    pauses = find_internal_pauses(
        mask,
        pause_min_s=0.25,
    )

    assert pauses == []