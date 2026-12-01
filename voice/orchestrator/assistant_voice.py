"""On-demand matched speech experiments using existing module contracts."""
import asyncio
import logging
from pathlib import Path
from uuid import uuid4

from voice import config
from voice.contracts import AssistantVoiceAnalysis, Segment
from .store import PipelineError

logger = logging.getLogger(__name__)


def normalize_assistant(source, target):
    # Match the extractor's existing librosa/soundfile loading path, bounded
    # to its analysis window without applying user-upload duration rejection.
    import librosa
    import soundfile as sf
    samples, _ = librosa.load(source, sr=config.USER_SAMPLE_RATE, mono=True,
                             duration=config.MAX_UTTERANCE_S)
    sf.write(target, samples, config.USER_SAMPLE_RATE, subtype='PCM_16')


def start_comparison(pipeline, sid, index, speed):
    if isinstance(speed, bool) or speed not in (0.85, 1.0, 1.15):
        raise PipelineError('invalid_speed', 422)
    session = pipeline.store.get(sid)
    result = next((r for r in session.results if r.assistant_turn.index == index), None)
    if result is None:
        raise PipelineError('session_not_found', 404)
    if result.tts is None:
        raise PipelineError('speech_unavailable', 409)
    if result.assistant_voice and result.assistant_voice.status == 'pending':
        return result
    previous = result.assistant_voice

    def save(analysis):
        if not session.alive:
            return
        for i, current in enumerate(session.results):
            if current.assistant_turn.index == index:
                session.results[i] = current.model_copy(update={'assistant_voice': analysis})
                pipeline.store.persist(sid, session)
                return session.results[i]

    pending = save(AssistantVoiceAnalysis(delivered_speed=speed))

    async def run():
        # Same lock as conversational turns protects expiry and file lifetimes.
        async with session.lock:
            if not session.alive:
                return
            temp = config.session_dir(sid) / f'{uuid4().hex}_comparison.wav'
            variant = config.session_dir(sid) / f'turn{index:04d}_comparison_{uuid4().hex}.wav'
            async def call(func, *args, **kwargs):
                return await pipeline._call(sid, session, func, *args, **kwargs)
            async def measure(audio):
                await call(normalize_assistant, audio.audio_path, str(temp),
                           cleanup=lambda: temp.unlink(missing_ok=True))
                segments = None if audio.duration_s > config.MAX_UTTERANCE_S else [
                    Segment(start_s=0, end_s=audio.duration_s, text=audio.text)]
                measured = await call(pipeline.components.extractor.extract, str(temp), segments, role='ai',
                                      cleanup=lambda: temp.unlink(missing_ok=True))
                return measured.model_copy(update={'audio_path': ''})
            try:
                baseline = result.tts
                delivered = baseline if speed == 1.0 else await call(
                    pipeline.components.synthesizer.synthesize, baseline.text, str(variant),
                    voice=baseline.voice, speed=speed, cleanup=lambda: variant.unlink(missing_ok=True))
                baseline_features = await measure(baseline)
                delivered_features = baseline_features if speed == 1.0 else await measure(delivered)
                save(AssistantVoiceAnalysis(status='done', baseline_audio=baseline,
                    delivered_audio=delivered, baseline_features=baseline_features,
                    delivered_features=delivered_features, delivered_speed=speed))
            except Exception:
                logger.exception('Assistant speech comparison failed')
                save(AssistantVoiceAnalysis(status='failed', delivered_speed=speed,
                    error='Speech comparison failed. Check the backend log and retry.'))
                variant.unlink(missing_ok=True)
            finally:
                temp.unlink(missing_ok=True)
                if previous and previous.delivered_audio and previous.delivered_audio.audio_path != result.tts.audio_path:
                    Path(previous.delivered_audio.audio_path).unlink(missing_ok=True)
    pipeline._track(asyncio.create_task(run()))
    return pending
