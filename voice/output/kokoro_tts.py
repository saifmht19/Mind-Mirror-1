"""Lazy, serialized Kokoro synthesis with contract-format output."""
from __future__ import annotations

import math
import re
import threading
from pathlib import Path
from typing import Iterator, Optional

from voice import config
from voice.contracts import SynthesisError, TTSResult
from .text_clean import split_sentences


class KokoroSynthesizer:
    def __init__(self, *, pipeline_factory=None) -> None:
        self._factory = pipeline_factory
        self._pipeline = None
        self._lock = threading.Lock()

    def _validate(self, voice: Optional[str], speed: float) -> str:
        if isinstance(speed, bool) or not isinstance(speed, (float, int)) or not math.isfinite(speed) or not 0.5 <= speed <= 2.0:
            raise ValueError('speed must be finite and between 0.5 and 2.0')
        selected = config.KOKORO_VOICE if voice is None else voice
        if not isinstance(selected, str) or not re.fullmatch(r'[ab][fm]_[a-z]+', selected):
            raise SynthesisError('unsupported English voice')
        return selected

    def warm_up(self) -> None:
        """Load the Kokoro pipeline and default voice and synthesize one word (cold start measured 41-75 s)."""
        selected = self._validate(None, 1.0)
        with self._lock:
            self._audio('Hello.', selected, 1.0)

    def _load(self):
        if self._pipeline is None:
            factory = self._factory
            if factory is None:
                from kokoro import KPipeline
                factory = KPipeline
            self._pipeline = factory(lang_code=config.KOKORO_LANG_CODE)
        return self._pipeline

    def _audio(self, sentence: str, voice: str, speed: float):
        import numpy as np
        pipeline = self._load()
        pipeline.load_voice(voice)  # Resolve against actual available model voices.
        chunks = []
        for result in pipeline(sentence, voice=voice, speed=speed, split_pattern=None):
            audio = result[2]
            if hasattr(audio, 'detach'):
                audio = audio.detach().cpu().numpy()
            samples = np.asarray(audio, dtype=np.float32)
            if samples.ndim != 1 or not samples.size or not np.isfinite(samples).all():
                raise SynthesisError('Kokoro returned invalid audio')
            chunks.append(samples)
        if not chunks:
            raise SynthesisError('Kokoro returned no audio')
        return np.concatenate(chunks)

    def _write(self, audio, path: str, text: str, voice: str) -> TTSResult:
        import soundfile as sf
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        try:
            sf.write(str(target), audio, config.TTS_SAMPLE_RATE, format='WAV', subtype='PCM_16')
        except Exception:
            target.unlink(missing_ok=True)
            raise
        return TTSResult(audio_path=path, duration_s=len(audio) / config.TTS_SAMPLE_RATE,
                         text=text, voice=voice, engine='kokoro')

    def synthesize(self, text: str, out_path: str, *, voice: Optional[str] = None,
                   speed: float = 1.0) -> TTSResult:
        selected = self._validate(voice, speed)
        sentences = split_sentences(text)
        try:
            import numpy as np
            with self._lock:
                gap = np.zeros(round(config.TTS_SENTENCE_GAP_S * config.TTS_SAMPLE_RATE), dtype=np.float32)
                audio = []
                for sentence in sentences:
                    if audio:
                        audio.append(gap)
                    audio.append(self._audio(sentence, selected, speed))
                return self._write(np.concatenate(audio), out_path, ' '.join(sentences), selected)
        except SynthesisError:
            raise
        except Exception as exc:
            raise SynthesisError('Kokoro synthesis failed; check the voice, model cache and espeak-ng installation') from exc

    def synthesize_stream(self, text: str, out_dir: str, *, voice: Optional[str] = None,
                          speed: float = 1.0) -> Iterator[TTSResult]:
        selected = self._validate(voice, speed)
        sentences = split_sentences(text)
        for index, sentence in enumerate(sentences):
            try:
                # Release before yielding so a paused consumer cannot lock out other requests.
                with self._lock:
                    audio = self._audio(sentence, selected, speed)
                    result = self._write(audio, str(Path(out_dir) / f'chunk_{index:04d}.wav'), sentence, selected)
            except SynthesisError:
                raise
            except Exception as exc:
                raise SynthesisError('Kokoro streaming synthesis failed') from exc
            yield result
