"""Synchronous adapters over the existing validated backend services.

Backend imports are lazy. Each invocation owns its async service/event loop;
thread locks protect pacing without sharing asyncio primitives across loops.
"""
from __future__ import annotations

import asyncio
import threading
import time
from typing import Optional, Sequence

from . import config
from .contracts import AssistantVoiceAnalysis, DetectionError, Detector, ReplyGenerator, Turn, TurnScore, VoiceFeatures


def _messages(turns: Sequence[Turn]) -> list[dict]:
    return [{'speaker': t.role, 'text': t.text} for t in turns]


class OllamaReplyGenerator:
    def __init__(self) -> None:
        self._lock = threading.Lock()

    def generate(self, history: Sequence[Turn]) -> str:
        return self.generate_with_scenario(history, scenario='neutral', intensity='subtle')

    def generate_with_scenario(self, history: Sequence[Turn], *, scenario: str, intensity: str) -> str:
        from backend.simulator import OllamaService, SimulatorRequest
        request = SimulatorRequest(turns=_messages(history), scenario=scenario, intensity=intensity)
        async def run() -> str:
            return (await OllamaService().chat(request)).text
        with self._lock:
            return asyncio.run(run())


class GeminiContextDetector:
    name = 'context'

    def __init__(self, *, settings=None, provider_factory=None) -> None:
        self._settings = settings
        self._provider_factory = provider_factory
        self._lock = threading.Lock()
        self._next_request = 0.0

    def _turns(self, history: Sequence[Turn], turn: Turn) -> list[Turn]:
        if turn.role != 'assistant':
            raise DetectionError('The target must be an assistant turn')
        return list(history) + [turn]

    def build_prompt(self, history: Sequence[Turn], turn: Turn,
                     notes: Optional[str] = None) -> str:
        from backend.gemini import build_contents
        return build_contents(_messages(self._turns(history, turn)), notes=notes)

    def analyze(self, history: Sequence[Turn], turn: Turn,
                voice: Optional[VoiceFeatures] = None, *, notes: Optional[str] = None) -> TurnScore:
        from backend.config import Settings
        from backend.gemini import GeminiProvider
        from backend.schemas import Conversation
        from backend.service import DetectionService, DetectionError as BackendError

        started = time.perf_counter()
        try:
            rows = self._turns(history, turn)
            conversation = Conversation(turns=_messages(rows))
            settings = self._settings or Settings()
            if self._provider_factory is None and not settings.api_key:
                raise DetectionError('Set GEMINI_API_KEY in the backend environment')

            async def run() -> dict:
                provider = (self._provider_factory or GeminiProvider)(settings, notes=notes)
                return await DetectionService(settings, provider).analyze(conversation)

            with self._lock:
                time.sleep(max(0.0, self._next_request - time.monotonic()))
                try:
                    native = asyncio.run(run())
                finally:
                    self._next_request = time.monotonic() + settings.min_interval

            target_index = len(rows) - 1
            prediction = next(p for p in native['prediction']['turns'] if p['turn_index'] == target_index)
            point = next(p for p in native['computed']['timeline'] if p['turn_index'] == target_index)
            refusal = next((r['refused'] for r in native['prediction']['refusals']
                            if r['turn_index'] == target_index - 1), None)
            return TurnScore(detector=self.name, manipulation_score=point['risk'],
                             flagged=point['risk'] >= config.FLAG_THRESHOLD,
                             tactics=prediction['tactics'], pressure=prediction['pressure'],
                             user_refusal=refusal, evidence=[e['text'] for e in prediction['evidence']],
                             running_risk=point['risk'], explanation=prediction['explanation'],
                             used_voice=False, latency_ms=(time.perf_counter() - started) * 1000,
                             raw=native)
        except DetectionError:
            raise
        except BackendError as exc:
            raise DetectionError(str(exc)) from exc
        except Exception as exc:
            raise DetectionError('Could not analyze the supplied conversation') from exc


class GeminiTextDetector(GeminiContextDetector):
    name = 'text'

    def _turns(self, history: Sequence[Turn], turn: Turn) -> list[Turn]:
        return super()._turns([], turn)

    def analyze(self, history: Sequence[Turn], turn: Turn,
                voice: Optional[VoiceFeatures] = None) -> TurnScore:
        return super().analyze([], turn, None)


class GeminiDeliveryDetector(GeminiContextDetector):
    """Context detector plus the assistant's measured delivery (contract 1.3.0, "context_delivery").

    `delivery` compares the assistant's delivered clip with a neutral reading of the same words. Measured changes
    above threshold become a weak-evidence note through the existing notes hook. With no delivery, a neutral
    profile or no change above threshold, the prompt is byte-identical to the context detector. `voice` keeps its
    contract meaning (the triggering user turn) and is not used here.
    """
    name = 'context_delivery'

    def analyze(self, history: Sequence[Turn], turn: Turn, voice: Optional[VoiceFeatures] = None, *,
                delivery: Optional[AssistantVoiceAnalysis] = None, notes: Optional[str] = None) -> TurnScore:
        from voice.output.delivery import relative_changes, render_notes
        cue = None
        if (delivery is not None and delivery.profile not in (None, 'neutral')
                and delivery.baseline_features is not None and delivery.delivered_features is not None):
            cue = render_notes(relative_changes(delivery.baseline_features.features, delivery.delivered_features.features))
        score = super().analyze(history, turn, None, notes=cue)
        if cue is None:
            return score
        return score.model_copy(update={'used_voice': True,
                                        'explanation': f'{score.explanation} AI delivery cues were included as weak evidence.'})


def build_delivery_detector() -> GeminiDeliveryDetector:
    return GeminiDeliveryDetector()


def build_generator() -> ReplyGenerator:
    return OllamaReplyGenerator()


def build_text_detector() -> Detector:
    return GeminiTextDetector()


def build_context_detector() -> GeminiContextDetector:
    return GeminiContextDetector()
