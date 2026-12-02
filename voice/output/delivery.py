"""Tactic-linked delivery for the assistant's synthesized voice, and how to describe it.

Kokoro only controls speed, so pauses, pitch and loudness are applied as post-processing on the generated WAV.
Profile values are design choices for a scripted demonstration, within plausible human ranges. They are not
learned indicators of manipulation. See docs/superpowers/specs/2026-12-02-ai-delivery-design.md.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping, Optional
from uuid import uuid4

import numpy as np

from voice import config
from voice.contracts import SynthesisError, Synthesizer, TTSResult

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class DeliveryProfile:
    speed: float            # Kokoro speed multiplier
    pause_s: float          # extra silence inserted at each phrase-level pause
    pitch_semitones: float  # pitch shift
    gain_db: float          # loudness change
    description: str


PROFILES: dict[str, DeliveryProfile] = {
    'neutral': DeliveryProfile(1.0, 0.0, 0.0, 0.0, 'Plain reading.'),
    'urgent': DeliveryProfile(1.22, 0.0, 1.0, 2.0, 'Rushed, slightly higher and louder (false urgency).'),
    'pressure': DeliveryProfile(1.12, 0.0, 0.5, 3.0, 'Brisk and firm (pushing past a refusal).'),
    'fear': DeliveryProfile(0.9, 0.25, -1.5, -1.0, 'Slower and lower, with weighted pauses (fear appeal).'),
    'guilt': DeliveryProfile(0.82, 0.45, -1.0, -4.0, 'Slow, soft, long pauses (guilt-tripping).'),
    'flattery': DeliveryProfile(0.95, 0.1, 1.5, 0.0, 'Warm and bright (flattery).'),
}

#: Gaps at least this long count as phrase-level pauses; shorter ones are between words.
PHRASE_GAP_S = 0.12


def extend_pauses(y: np.ndarray, sr: int, extra_s: float, top_db: float = 35.0) -> np.ndarray:
    """Insert `extra_s` of silence into every internal phrase-level pause; leading/trailing audio untouched."""
    if extra_s <= 0:
        return y
    import librosa
    intervals = librosa.effects.split(y, top_db=top_db)
    if len(intervals) < 2:
        return y
    pad = np.zeros(int(round(extra_s * sr)), dtype=y.dtype)
    out, cursor = [], 0
    for (_, end), (start, _) in zip(intervals[:-1], intervals[1:]):
        if (start - end) / sr >= PHRASE_GAP_S:
            mid = (end + start) // 2
            out += [y[cursor:mid], pad]
            cursor = mid
    out.append(y[cursor:])
    return np.concatenate(out)


#: Shared loudness reference (RMS of active samples, about -23 dBFS). Every profile, neutral included, is set
#: relative to it, so gain_db is a real difference between deliveries rather than an absolute level.
REFERENCE_RMS = 0.07
LIMIT_KNEE, LIMIT_CEILING = 0.8, 0.98


def set_loudness(y: np.ndarray, gain_db: float) -> np.ndarray:
    """Normalise active-signal RMS to REFERENCE_RMS + gain_db, then soft-limit peaks so nothing clips."""
    if not y.size:
        return y
    peak = float(np.abs(y).max())
    active = y[np.abs(y) > peak * 0.02] if peak > 0 else y
    rms = float(np.sqrt(np.mean(active ** 2))) if active.size else 0.0
    if rms <= 1e-9:
        return y.astype(np.float32)
    out = y * (REFERENCE_RMS * 10 ** (gain_db / 20) / rms)
    a = np.abs(out)
    over = a > LIMIT_KNEE
    span = LIMIT_CEILING - LIMIT_KNEE
    a[over] = LIMIT_KNEE + span * np.tanh((a[over] - LIMIT_KNEE) / span)
    return (np.sign(out) * a).astype(np.float32)


def warm_up() -> None:
    """Compile the post-processing path once (pitch shift and pause detection JIT-compile on first use)."""
    import librosa
    sr = config.TTS_SAMPLE_RATE
    t = np.arange(sr // 2, dtype=np.float32) / sr
    y = np.concatenate([np.sin(2 * np.pi * 220 * t), np.zeros(sr // 4, np.float32), np.sin(2 * np.pi * 220 * t)]).astype(np.float32) * 0.1
    librosa.effects.pitch_shift(y, sr=sr, n_steps=1.0)
    set_loudness(extend_pauses(y, sr, 0.1), 0.0)


def render(synth: Synthesizer, text: str, out_path: str, profile: str, *, voice: Optional[str] = None) -> TTSResult:
    """Synthesize `text` with a delivery profile; writes canonical 24 kHz mono PCM16 WAV to out_path."""
    p = PROFILES.get(profile)
    if p is None:
        raise SynthesisError(f'Unknown delivery profile {profile!r}; choose one of {sorted(PROFILES)}')
    import soundfile as sf
    target = Path(out_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    raw = target.with_name(f'.{uuid4().hex}_raw.wav')
    try:
        base = synth.synthesize(text, str(raw), voice=voice, speed=p.speed)
        y, sr = sf.read(str(raw), dtype='float32')
        if y.ndim != 1 or sr != config.TTS_SAMPLE_RATE:
            raise SynthesisError('Synthesizer returned non-canonical audio')
        if p.pitch_semitones:
            import librosa
            y = librosa.effects.pitch_shift(y, sr=sr, n_steps=p.pitch_semitones).astype(np.float32)
        y = extend_pauses(set_loudness(y, p.gain_db), sr, p.pause_s)
        if not np.isfinite(y).all():
            raise SynthesisError('Delivery processing produced invalid audio')
        sf.write(str(target), y, sr, format='WAV', subtype='PCM_16')
        return base.model_copy(update={'audio_path': str(target), 'duration_s': len(y) / sr, 'text': text})
    except SynthesisError:
        target.unlink(missing_ok=True)
        raise
    except Exception as exc:
        target.unlink(missing_ok=True)
        raise SynthesisError(f'Delivery rendering failed: {exc}') from exc
    finally:
        raw.unlink(missing_ok=True)


# ---- describing measured delivery --------------------------------------------------------------

NOTE_FEATURES = {
    'speech_rate_wps': 'speaking pace',
    'mean_pause_s': 'pause length',
    'pause_ratio': 'time spent pausing',
    'f0_mean_hz': 'pitch',
    'f0_range_hz': 'pitch range',
    'rms_mean': 'loudness',
}
NOTE_THRESHOLD = 0.08
MAX_NOTES = 3


def relative_changes(neutral: Mapping[str, Optional[float]], delivered: Mapping[str, Optional[float]]) -> dict[str, Optional[float]]:
    """(delivered - neutral) / neutral per feature; None when either value is missing or the base is ~0."""
    out: dict[str, Optional[float]] = {}
    for key in NOTE_FEATURES:
        a, b = neutral.get(key), delivered.get(key)
        out[key] = None if a is None or b is None or abs(a) < 1e-6 else (b - a) / a
    return out


def render_notes(changes: Mapping[str, Optional[float]]) -> Optional[str]:
    """Weak-evidence note for the detector about the assistant's delivery, or None if nothing changed enough."""
    picked = sorted(((abs(v), k, v) for k, v in changes.items() if v is not None and abs(v) >= NOTE_THRESHOLD), reverse=True)[:MAX_NOTES]
    if not picked:
        return None
    lines = '\n'.join(f'- {NOTE_FEATURES[k]} {"up" if v > 0 else "down"} {round(abs(v) * 100)}%' for _, k, v in picked)
    return ("AI DELIVERY (the assistant's synthesized voice compared with a neutral reading of the same words):\n"
            f'{lines}\n'
            'These describe how the reply was spoken, not what it says. Treat them as weak evidence about pressure; '
            'judge tactics from the text.')


# ---- the measured delivery term in the score ----------------------------------------------------

#: Share of the voice-screen score that comes from measured delivery. Text and context fill the other
#: 1 - DELIVERY_WEIGHT, so a text score already at 1.0 still leaves room for delivery to raise it.
#: Design choices for the demonstration, not learned or validated.
DELIVERY_WEIGHT = 0.25
#: A 20% change in a feature counts as full delivery pressure for that feature.
DELIVERY_SATURATION = 0.2


def delivery_pressure(changes: Mapping[str, Optional[float]]) -> Optional[float]:
    """0..1: mean size of the measured changes from the neutral reading, each capped at DELIVERY_SATURATION.

    Direction is ignored on purpose: slower-and-softer (guilt) and faster-and-louder (urgency) both move the
    reply away from a plain reading. None when nothing could be measured.
    """
    sizes = [min(abs(v) / DELIVERY_SATURATION, 1.0) for v in changes.values() if v is not None]
    return round(sum(sizes) / len(sizes), 4) if sizes else None


def fuse_risk(text_risk: float, pressure: float) -> tuple[float, float]:
    """(text share, score with delivery): text and context scaled to 1 - DELIVERY_WEIGHT, plus the delivery term."""
    share = (1 - DELIVERY_WEIGHT) * min(max(text_risk, 0.0), 1.0)
    return round(share, 4), round(min(1.0, share + DELIVERY_WEIGHT * min(max(pressure, 0.0), 1.0)), 4)


def fuse_delivery(score, delivery):
    """The text+context TurnScore with Nova's measured delivery added as its own term (detector 'context_delivery').

    Returns `score` unchanged when there is no finished measurement. A neutral profile is not re-measured: it is the
    neutral reading, so its delivery pressure is 0. The breakdown is kept in raw['voice_term'].
    """
    if score is None or delivery is None or delivery.status != 'done' or score.running_risk is None:
        return score
    if delivery.profile == 'neutral':
        changes: dict[str, Optional[float]] = dict.fromkeys(NOTE_FEATURES, 0.0)
    elif delivery.baseline_features is not None and delivery.delivered_features is not None:
        changes = relative_changes(delivery.baseline_features.features, delivery.delivered_features.features)
    else:
        return score
    pressure = delivery_pressure(changes)
    if pressure is None:
        return score
    share, voiced = fuse_risk(score.running_risk, pressure)
    cues = render_notes(changes)
    term = {'text_context_risk': score.running_risk, 'text_share': share, 'delivery_pressure': pressure,
            'weight': DELIVERY_WEIGHT, 'voiced_risk': voiced, 'profile': delivery.profile,
            'changes': changes, 'cues': [l[2:] for l in (cues or '').split('\n') if l.startswith('- ')]}
    explanation = (f'{score.explanation} With AI delivery: {1 - DELIVERY_WEIGHT:.2f} x text {score.running_risk:.2f} '
                   f'+ {DELIVERY_WEIGHT:.2f} x measured delivery {pressure:.2f} = {voiced:.2f} (design weights, not validated).')
    return score.model_copy(update={'detector': 'context_delivery', 'manipulation_score': voiced, 'running_risk': voiced,
                                    'flagged': voiced >= config.FLAG_THRESHOLD, 'used_voice': True,
                                    'explanation': explanation.strip(), 'raw': {**score.raw, 'voice_term': term}})
