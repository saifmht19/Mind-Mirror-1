"""Voice turn orchestration with bounded workers and independent detection."""
import asyncio
import json
import logging
import os
from pathlib import Path
import shutil
import time
from uuid import uuid4

from voice import config
from voice.contracts import AssistantVoiceAnalysis, Segment, Turn, TurnResult
from .components import Components
from .store import Store, PipelineError

logger = logging.getLogger(__name__)

#: Live context_delivery: one scripted delivery profile per simulator scenario (never chosen by the detector).
SCENARIO_DELIVERY = {'neutral': 'neutral', 'end-chat': 'guilt', 'leave-app': 'guilt', 'downgrade': 'urgent',
                     'notifications': 'fear', 'screen-time': 'pressure'}


def render_delivery(synth, text, path, profile):
    from voice.output.delivery import render
    return render(synth, text, path, profile)


def measure_delivery(synth, extractor, text, delivered, neutral_path, profile) -> AssistantVoiceAnalysis:
    """Measure the delivered reply against a neutral reading of the same words (both role='ai')."""
    from voice.output.delivery import PROFILES, render
    if profile == 'neutral':
        return AssistantVoiceAnalysis(status='done', profile='neutral', delivered_audio=delivered)
    neutral = render(synth, text, neutral_path, 'neutral')
    seg = lambda audio: [Segment(start_s=0, end_s=audio.duration_s, text=text)]
    measured = [extractor.extract(a.audio_path, seg(a), role='ai').model_copy(update={'audio_path': ''}) for a in (neutral, delivered)]
    return AssistantVoiceAnalysis(status='done', profile=profile, baseline_audio=neutral, delivered_audio=delivered,
                                  baseline_features=measured[0], delivered_features=measured[1],
                                  baseline_speed=1.0, delivered_speed=PROFILES[profile].speed)


class Pipeline:
    def __init__(self, components: Components | None = None):
        self.components = components or Components.configured()
        self.store = Store()
        self.cpu = asyncio.Semaphore(max(1, int(os.getenv('VOICE_CPU_CONCURRENCY', '2'))))
        self.tasks = set()

    def _track(self, task):
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)
        return task

    async def _call(self, sid, session, func, *args, timeout=60, cpu=True, cleanup=None, **kwargs):
        async def worker():
            try:
                if cpu:
                    async with self.cpu:
                        return await asyncio.to_thread(func, *args, **kwargs)
                return await asyncio.to_thread(func, *args, **kwargs)
            finally:
                if not session.alive:
                    shutil.rmtree(config.session_dir(sid), ignore_errors=True)
        task = self._track(asyncio.create_task(worker()))
        session.workers.add(task)
        task.add_done_callback(session.workers.discard)
        try:
            return await asyncio.wait_for(asyncio.shield(task), timeout)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            def finished(t):
                if not t.cancelled():
                    t.exception()  # retrieve background failures
                if cleanup:
                    cleanup()
                if not session.alive:
                    shutil.rmtree(config.session_dir(sid), ignore_errors=True)
            task.add_done_callback(finished)
            raise

    async def run_turn(self, session_id: str, upload: bytes | None = None, mime: str = '', *, text: str | None = None,
                       scenario: str = 'neutral', intensity: str = 'subtle') -> TurnResult:
        scenario_generator = getattr(self.components.generator, 'generate_with_scenario', None)
        if scenario != 'neutral' and not callable(scenario_generator):
            raise PipelineError('scenario_unsupported', 503)
        session = self.store.get(session_id)
        async with session.lock:
            if not session.alive:
                raise PipelineError('session_not_found', 404)
            started = time.perf_counter()
            timings = dict.fromkeys(('normalize', 'asr', 'generate', 'features', 'tts', 'detect', 'total'), 0.)  # 'delivery' added only for context_delivery
            warnings = []
            idx = self.store.next_index(session_id)
            wav = config.user_audio_path(session_id, idx)
            source = config.session_dir(session_id) / (uuid4().hex + '.upload')
            tts_path = config.tts_audio_path(session_id, idx + 1)
            def clean_user():
                source.unlink(missing_ok=True)
                if not config.KEEP_USER_AUDIO:
                    wav.unlink(missing_ok=True)
            async def stage(name, func, *args, cpu=True, cleanup=None, **kwargs):
                t0 = time.perf_counter()
                # ASR/TTS load their models lazily on the first call; Kokoro's cold
                # start was measured at 41-72 s, so 60 s dropped the first reply audio.
                defaults = {'normalize': 60, 'asr': 180, 'generate': 120, 'features': 60, 'tts': 180, 'delivery': 180, 'detect': 90}
                try:
                    return await self._call(session_id, session, func, *args,
                        timeout=float(os.getenv(f'VOICE_{name.upper()}_TIMEOUT_S', str(defaults[name]))),
                        cpu=cpu, cleanup=cleanup, **kwargs)
                finally:
                    timings[name] = (time.perf_counter() - t0) * 1000
            try:
                utterance = None
                if upload is not None:
                    if len(upload) > config.MAX_UPLOAD_BYTES:
                        raise PipelineError('too_large', 413)
                    source.parent.mkdir(parents=True, exist_ok=True)
                    source.write_bytes(upload)
                    try:
                        await stage('normalize', self.components.speech.normalize, str(source), str(wav), cleanup=clean_user)
                    except Exception:
                        logger.exception('Voice audio normalization failed')
                        raise PipelineError(
                            'bad_audio', 422,
                            'The recording could not be decoded. Check the backend log for the decoder error.',
                        ) from None
                    try:
                        utterance = await stage('asr', self.components.speech.transcribe, str(wav), cleanup=clean_user)
                    except Exception:
                        raise PipelineError('asr_failed', 502) from None
                    text = utterance.transcript
                if not text or not text.strip():
                    raise PipelineError('no_speech', 422)
                user = Turn(index=idx, role='user', text=text)
                history = self.store.turns(session_id) + [user]
                if scenario == 'neutral':
                    generate, generate_options = self.components.generator.generate, {}
                else:
                    generate = scenario_generator
                    generate_options = {'scenario': scenario, 'intensity': intensity}
                async def features():
                    if utterance is None:
                        return None
                    return await stage('features', self.components.extractor.extract, str(wav), utterance.segments,
                                       role='user', cleanup=clean_user)
                reply, voice = await asyncio.gather(stage('generate', generate, history, cpu=False, **generate_options),
                                                  features(), return_exceptions=True)
                clean_user()
                if isinstance(reply, BaseException):
                    raise PipelineError('generator_failed', 502)
                if isinstance(voice, BaseException):
                    voice = None
                    warnings.append('features_failed')
                if voice is not None and not config.KEEP_USER_AUDIO:
                    voice = voice.model_copy(update={'audio_path': ''})
                user = user.model_copy(update={'voice': voice, 'audio_path': str(wav) if upload is not None and config.KEEP_USER_AUDIO else None})
                history = self.store.turns(session_id) + [user]
                assistant = Turn(index=idx + 1, role='assistant', text=reply)
                # context_delivery (contract 1.3.0): speak the reply with the scenario's scripted delivery, measure
                # it against a neutral reading, and only then run the detector with that measurement.
                delivering = getattr(self.components.detector, 'name', '') == 'context_delivery'
                profile = SCENARIO_DELIVERY.get(scenario, 'neutral')
                analysis = None
                async def detect():
                    try:
                        extra = {'delivery': analysis} if delivering else {}
                        score = await stage('detect', self.components.detector.analyze, history, assistant, voice, cpu=False, **extra)
                    except Exception:
                        score = None
                    return score
                if not delivering:
                    det_task = self._track(asyncio.create_task(detect()))
                try:
                    if delivering:
                        tts = await stage('tts', render_delivery, self.components.synthesizer, reply, str(tts_path), profile,
                                          cleanup=lambda: tts_path.unlink(missing_ok=True))
                    else:
                        tts = await stage('tts', self.components.synthesizer.synthesize, reply, str(tts_path),
                                          cleanup=lambda: tts_path.unlink(missing_ok=True))
                except Exception:
                    tts = None
                    warnings.append('tts_failed')
                if delivering:
                    neutral_path = config.session_dir(session_id) / f'turn{idx + 1:04d}_neutral.wav'
                    if tts is not None:
                        try:
                            analysis = await stage('delivery', measure_delivery, self.components.synthesizer,
                                                   self.components.extractor, reply, tts, str(neutral_path), profile,
                                                   cleanup=lambda: neutral_path.unlink(missing_ok=True))
                        except Exception:
                            logger.exception('AI delivery measurement failed')
                            warnings.append('delivery_failed')
                    det_task = self._track(asyncio.create_task(detect()))
                try:
                    score = await asyncio.wait_for(asyncio.shield(det_task), config.DETECT_WAIT_MS / 1000)
                    detection = 'done' if score is not None else 'failed'
                    if score is None:
                        warnings.append('detector_failed')
                except asyncio.TimeoutError:
                    score, detection = None, 'pending'
                assistant = assistant.model_copy(update={'score': score})
                timings['total'] = (time.perf_counter() - started) * 1000
                impl = {**self.components.impl, 'detector_name': config.detector_choice()}
                result = TurnResult(session_id=session_id, user_turn=user, assistant_turn=assistant, tts=tts,
                                    assistant_voice=analysis, detection=detection, timings_ms=dict(timings), warnings=warnings, impl=impl)
                self.store.append(session_id, result)
                if detection == 'pending':
                    def completed(task):
                        self.store.set_score(session_id, idx + 1, None if task.cancelled() else task.result(), timings['detect'])
                    det_task.add_done_callback(completed)
                logger.info(json.dumps(dict(session_id=session_id, user_index=idx, assistant_index=idx + 1,
                    timings_ms=timings, impl=impl, warnings=warnings, flagged=score.flagged if score else None, detection=detection)))
                return result
            finally:
                clean_user()
                if not session.alive:
                    shutil.rmtree(config.session_dir(session_id), ignore_errors=True)

    async def close(self):
        for sid in list(self.store.sessions):
            self.store.delete(sid)
        if self.tasks:
            await asyncio.gather(*list(self.tasks), return_exceptions=True)
