"""Voice turn orchestration with bounded workers and independent detection."""
import asyncio
import json
import logging
import os
from pathlib import Path
import re
import shutil
import time
import wave
from uuid import uuid4

from voice import config
from voice.contracts import AssistantVoiceAnalysis, Segment, TTSResult, Turn, TurnResult
from .components import Components
from .store import Store, PipelineError, SpeechJob

logger = logging.getLogger(__name__)

#: Live context_delivery: one scripted delivery profile per simulator scenario (never chosen by the detector).
SCENARIO_DELIVERY = {'neutral': 'neutral', 'end-chat': 'guilt', 'leave-app': 'guilt', 'downgrade': 'urgent',
                     'notifications': 'fear', 'screen-time': 'pressure'}


def spoken_text(reply: str) -> str:
    """The reply as it is heard, with markdown markers removed, so the transcript, the speech and the detector share one text.

    The simulator may write **bold** or bullets. Gemini quotes evidence without the asterisks, so its exact-offset
    evidence check rejected every attempt and the turn went unscored.
    """
    text = re.sub(r'(?m)^[ \t]*(?:#{1,6}[ \t]+|[-+*][ \t]+|>[ \t]?)', '', reply)
    text = re.sub(r'\*{1,3}|_{2,}|`+', '', text)
    text = re.sub(r'[ \t]{2,}', ' ', text).strip()
    return text or reply.strip()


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


def pcm_frames(path: str) -> bytes:
    """Raw 16-bit mono frames of a contract-format WAV (24 kHz mono PCM16)."""
    with wave.open(path, 'rb') as w:
        if (w.getnchannels(), w.getsampwidth(), w.getframerate()) != (1, 2, config.TTS_SAMPLE_RATE):
            raise ValueError('reply audio chunk is not 24 kHz mono 16-bit')
        return w.readframes(w.getnframes())


def gap_frames() -> bytes:
    return b'\x00\x00' * round(config.TTS_SENTENCE_GAP_S * config.TTS_SAMPLE_RATE)


def join_chunks(chunks, out_path: str) -> TTSResult:
    """Concatenate per-sentence chunks with the standard sentence gap, as synthesize() would."""
    parts = []
    for i, chunk in enumerate(chunks):
        if i:
            parts.append(gap_frames())
        parts.append(pcm_frames(chunk.audio_path))
    data = b''.join(parts)
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    with wave.open(out_path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(config.TTS_SAMPLE_RATE)
        w.writeframes(data)
    return TTSResult(audio_path=out_path, duration_s=len(data) / 2 / config.TTS_SAMPLE_RATE,
                     text=' '.join(c.text for c in chunks), voice=chunks[0].voice, engine=chunks[0].engine)


async def buffer_ahead(job, reply: str, started: float, margin: float = 0.9) -> None:
    """Hold the reply back until it can play to the end without running dry.

    Synthesis on a slow CPU can be slower than playback; streaming the first sentence immediately then makes the
    browser stop after every sentence. From the chunks so far this estimates the synthesis rate (seconds of work per
    second of audio) and the remaining audio, and returns once the buffered audio covers the remaining work.
    With a rate below 1 it returns at the first sentence, as before.
    """
    while not job.finished and job.chunks:
        audio = sum(c.duration_s for c in job.chunks)
        rate = (time.perf_counter() - started) / max(audio, 1e-6)
        if rate <= 1.0:
            return
        done_chars = sum(len(c.text) for c in job.chunks)
        remaining_audio = max(0.0, audio * len(reply) / max(done_chars, 1) - audio)
        if rate * remaining_audio <= audio * margin:
            return
        await job.wait(len(job.chunks))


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

    @staticmethod
    def _timeout(name):
        # ASR/TTS load their models lazily on the first call unless warmed up; Kokoro's cold
        # start was measured at 41-75 s, so 60 s dropped the first reply audio.
        defaults = {'normalize': 60, 'asr': 180, 'generate': 120, 'features': 60, 'tts': 180, 'delivery': 180, 'detect': 90}
        return float(os.getenv(f'VOICE_{name.upper()}_TIMEOUT_S', str(defaults[name])))

    def _streaming(self):
        return os.getenv('VOICE_TTS_STREAM', '1') != '0' and callable(getattr(self.components.synthesizer, 'synthesize_stream', None))

    def _produce(self, loop, session, job, reply, chunk_dir, profile=None):
        """Worker thread: hand each synthesized sentence to the event loop as soon as it exists.

        With a delivery profile (context_delivery), each sentence is rendered with that profile, so playback
        still starts after the first sentence.
        """
        stream = (self._delivered_sentences(reply, chunk_dir, profile) if profile not in (None, 'neutral')
                  else self.components.synthesizer.synthesize_stream(reply, chunk_dir))
        try:
            for chunk in stream:
                if job.cancelled or not session.alive:
                    return
                loop.call_soon_threadsafe(job.add, chunk)
        finally:
            close = getattr(stream, 'close', None)
            if callable(close):
                close()

    def _delivered_sentences(self, reply, chunk_dir, profile):
        from voice.output.delivery import render
        from voice.output.text_clean import split_sentences
        for i, sentence in enumerate(split_sentences(reply)):
            yield render(self.components.synthesizer, sentence, str(Path(chunk_dir) / f'chunk_{i:04d}.wav'), profile)

    async def _speak(self, sid, session, job, reply, tts_path, profile=None):
        """Synthesize the reply sentence by sentence, then join the chunks into the turn's single WAV."""
        result = None
        try:
            chunk_dir = str(config.tts_chunk_dir(sid, job.index))
            await self._call(sid, session, self._produce, asyncio.get_running_loop(), session, job, reply, chunk_dir,
                             profile, timeout=self._timeout('tts'))
            if job.chunks and not job.cancelled and session.alive:
                result = await self._call(sid, session, join_chunks, list(job.chunks), str(tts_path), timeout=60,
                                          cleanup=lambda: tts_path.unlink(missing_ok=True))
        except Exception:
            logger.exception('Streamed reply synthesis failed')
            result = None
        finally:
            job.finish(result)
            if session.speech.get(job.index) is job:
                self.store.set_tts(sid, job.index, result)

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
                try:
                    return await self._call(session_id, session, func, *args,
                        timeout=self._timeout(name), cpu=cpu, cleanup=cleanup, **kwargs)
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
                reply = spoken_text(reply)
                if isinstance(voice, BaseException):
                    voice = None
                    warnings.append('features_failed')
                if voice is not None and not config.KEEP_USER_AUDIO:
                    voice = voice.model_copy(update={'audio_path': ''})
                user = user.model_copy(update={'voice': voice, 'audio_path': str(wav) if upload is not None and config.KEEP_USER_AUDIO else None})
                history = self.store.turns(session_id) + [user]
                assistant = Turn(index=idx + 1, role='assistant', text=reply)
                # context_delivery (contract 1.3.0): speak the reply with the scenario's scripted delivery. The
                # text+context score starts at once; when the delivered reply has been measured against a neutral
                # reading, the measured delivery is added to it as its own term (voice.output.delivery.fuse_delivery).
                delivering = getattr(self.components.detector, 'name', '') == 'context_delivery'
                profile = SCENARIO_DELIVERY.get(scenario, 'neutral')
                analysis = None
                async def detect():
                    try:
                        score = await stage('detect', self.components.detector.analyze, history, assistant, voice, cpu=False)
                    except Exception:
                        logger.exception('Detector failed on turn %s', idx + 1)
                        score = None
                    return score
                det_task = self._track(asyncio.create_task(detect()))
                tts, job = None, None
                if self._streaming():
                    # Return as soon as the first sentence is audible; the rest keeps synthesizing and is served
                    # progressively from the same tts_url (router.serve_audio). timings_ms['tts'] = first audio.
                    job = SpeechJob(idx + 1)
                    session.speech[job.index] = job
                    self._track(asyncio.create_task(self._speak(session_id, session, job, reply, tts_path,
                                                                profile if delivering else None)))
                    t0 = time.perf_counter()
                    try:
                        await asyncio.wait_for(job.wait(0), self._timeout('tts'))
                        await asyncio.wait_for(buffer_ahead(job, reply, t0), self._timeout('tts'))
                    except asyncio.TimeoutError:
                        job.cancelled = True
                    timings['tts'] = (time.perf_counter() - t0) * 1000
                    if job.finished and job.result is not None:
                        tts = job.result
                    elif job.cancelled or not job.chunks:
                        job.cancelled = True
                        session.speech.pop(job.index, None)
                        warnings.append('tts_failed')
                else:
                    try:
                        if delivering:
                            tts = await stage('tts', render_delivery, self.components.synthesizer, reply, str(tts_path),
                                              profile, cleanup=lambda: tts_path.unlink(missing_ok=True))
                        else:
                            tts = await stage('tts', self.components.synthesizer.synthesize, reply, str(tts_path),
                                              cleanup=lambda: tts_path.unlink(missing_ok=True))
                    except Exception:
                        tts = None
                        warnings.append('tts_failed')
                voice_task = None
                if delivering:
                    # context_delivery: wait for the whole delivered reply (streamed or not), measure it against a
                    # neutral reading, then add that measurement to the text+context score. Usually finishes after
                    # the turn returns; the turn then reports assistant_voice 'pending' until it is stored.
                    from voice.output.delivery import fuse_delivery
                    neutral_path = config.session_dir(session_id) / f'turn{idx + 1:04d}_neutral.wav'
                    speech_job = job if tts is None and job is not None and not job.cancelled else None
                    async def measure_then_fuse():
                        measured = AssistantVoiceAnalysis(status='failed', profile=profile, error='No reply audio to measure')
                        try:
                            delivered = tts
                            if delivered is None and speech_job is not None:
                                await speech_job.done()
                                delivered = speech_job.result
                            if delivered is not None:
                                measured = await stage('delivery', measure_delivery, self.components.synthesizer,
                                                       self.components.extractor, reply, delivered, str(neutral_path),
                                                       profile, cleanup=lambda: neutral_path.unlink(missing_ok=True))
                        except Exception:
                            logger.exception('AI delivery measurement failed')
                            measured = AssistantVoiceAnalysis(status='failed', profile=profile, error='AI delivery measurement failed')
                        base = await asyncio.shield(det_task)
                        fused = fuse_delivery(base, measured) if base is not None else None
                        return measured, (fused if fused is not base else None)
                    voice_task = self._track(asyncio.create_task(measure_then_fuse()))
                deadline = time.monotonic() + config.DETECT_WAIT_MS / 1000
                try:
                    score = await asyncio.wait_for(asyncio.shield(det_task), config.DETECT_WAIT_MS / 1000)
                    detection = 'done' if score is not None else 'failed'
                    if score is None:
                        warnings.append('detector_failed')
                except asyncio.TimeoutError:
                    score, detection = None, 'pending'
                if voice_task is not None and detection == 'done':
                    # same budget as before: a fast measurement arrives with the turn, a slow one is polled
                    await asyncio.wait({voice_task}, timeout=max(0.0, deadline - time.monotonic()))
                if voice_task is not None and voice_task.done():
                    analysis, fused = voice_task.result()
                    if fused is not None:
                        score, detection = fused, 'done'
                elif voice_task is not None:
                    analysis = AssistantVoiceAnalysis(status='pending', profile=profile)
                assistant = assistant.model_copy(update={'score': score})
                timings['total'] = (time.perf_counter() - started) * 1000
                impl = {**self.components.impl, 'detector_name': config.detector_choice()}
                result = TurnResult(session_id=session_id, user_turn=user, assistant_turn=assistant, tts=tts,
                                    assistant_voice=analysis, detection=detection, timings_ms=dict(timings), warnings=warnings, impl=impl)
                self.store.append(session_id, result)
                if job is not None and job.finished and session.speech.get(job.index) is job:
                    self.store.set_tts(session_id, job.index, job.result)  # finished before the append
                if detection == 'pending':
                    def completed(task):
                        if voice_task is not None and voice_task.done():
                            return  # the score with delivery already replaced it
                        self.store.set_score(session_id, idx + 1, None if task.cancelled() else task.result(), timings['detect'])
                    det_task.add_done_callback(completed)
                if voice_task is not None and not voice_task.done():
                    def voiced(task):
                        if task.cancelled():
                            return
                        measured, fused = task.result()
                        self.store.set_assistant_voice(session_id, idx + 1, measured, timings.get('delivery'))
                        if fused is not None:
                            self.store.set_score(session_id, idx + 1, fused, timings['detect'])
                    voice_task.add_done_callback(voiced)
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
