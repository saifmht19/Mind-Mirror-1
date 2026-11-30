"""Voice router mountable in the existing FastAPI application."""
import asyncio
from contextlib import asynccontextmanager, suppress
import re
import shutil

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, FileResponse, Response

from voice import config
from voice.contracts import CONTRACT_VERSION
from .pipeline import Pipeline
from .store import PipelineError

MIMES = {'audio/webm', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'video/webm'}


def public_result(result):
    data = result.model_dump()
    sid, index = result.session_id, result.assistant_turn.index
    data['tts_url'] = f'/api/voice/audio/{sid}/turn{index:04d}_assistant.wav' if result.tts else None
    data['user_turn']['audio_path'] = None
    if data['user_turn']['voice']:
        data['user_turn']['voice']['audio_path'] = ''
    if data['tts']:
        data['tts']['audio_path'] = data['tts_url']
    return data


def create_router(components=None) -> APIRouter:
    pipeline = Pipeline(components)
    async def sweep():
        while True:
            await asyncio.sleep(min(30., max(.05, config.AUDIO_TTL_S / 2)))
            pipeline.store.sweep()
    @asynccontextmanager
    async def lifespan(app):
        task = asyncio.create_task(sweep())
        try:
            yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
            await pipeline.close()
    router = APIRouter(lifespan=lifespan)

    def error(exc):
        return JSONResponse({'error': exc.code, 'detail': exc.code.replace('_', ' ')}, status_code=exc.status)

    @router.get('/health')
    async def health():
        return dict(contract_version=CONTRACT_VERSION, impl=pipeline.components.impl, detector=config.detector_choice(),
                    ffmpeg=shutil.which('ffmpeg') is not None, persist=config.PERSIST_SESSIONS)

    @router.post('/sessions')
    async def create():
        return {'session_id': pipeline.store.create()}

    @router.post('/sessions/{sid}/turns/audio')
    async def audio(sid: str, request: Request):
        try:
            pipeline.store.get(sid)
            chunks, size = [], 0
            async for chunk in request.stream():
                size += len(chunk)
                if size > config.MAX_UPLOAD_BYTES + 65536:
                    raise PipelineError('too_large', 413)
                chunks.append(chunk)
            request._body = b''.join(chunks)
            async with request.form(max_files=1, max_fields=0) as form:
                upload = form.get('audio')
                if upload is None or not hasattr(upload, 'read'):
                    raise PipelineError('bad_audio', 422)
                mime = (upload.content_type or '').split(';', 1)[0].strip().lower()
                if mime not in MIMES:
                    raise PipelineError('unsupported_media', 415)
                data = await upload.read(config.MAX_UPLOAD_BYTES + 1)
            if len(data) > config.MAX_UPLOAD_BYTES:
                raise PipelineError('too_large', 413)
            return public_result(await pipeline.run_turn(sid, data, mime))
        except PipelineError as exc:
            return error(exc)
        except Exception:
            return error(PipelineError('bad_audio', 422))

    @router.post('/sessions/{sid}/turns/text')
    async def text(sid: str, request: Request):
        try:
            body = await request.json()
            value = body.get('text') if isinstance(body, dict) else None
            if not isinstance(value, str) or not value.strip() or len(value) > 1500:
                return error(PipelineError('bad_text', 422))
            return public_result(await pipeline.run_turn(sid, text=value))
        except PipelineError as exc:
            return error(exc)
        except ValueError:
            return error(PipelineError('bad_text', 422))

    @router.get('/sessions/{sid}')
    async def history(sid: str):
        try:
            return {'session_id': sid, 'turns': [public_result(r) for r in pipeline.store.get(sid).results]}
        except PipelineError as exc:
            return error(exc)

    @router.get('/sessions/{sid}/turns/{index}')
    async def turn(sid: str, index: int):
        try:
            results = pipeline.store.get(sid).results
            found = next((r for r in results if r.assistant_turn.index == index), None)
            if found is None:
                raise PipelineError('session_not_found', 404)
            return public_result(found)
        except PipelineError as exc:
            return error(exc)

    @router.delete('/sessions/{sid}')
    async def delete(sid: str):
        try:
            pipeline.store.get(sid)
            pipeline.store.delete(sid)
            return Response(status_code=204)
        except PipelineError as exc:
            return error(exc)

    @router.get('/audio/{sid}/{filename}')
    async def serve_audio(sid: str, filename: str):
        try:
            session = pipeline.store.get(sid)
            if not re.fullmatch(r'[A-Za-z0-9_.-]+\.wav', filename):
                raise PipelineError('session_not_found', 404)
            # Only serve registered assistant audio, never retained user recordings.
            allowed = {f'turn{r.assistant_turn.index:04d}_assistant.wav' for r in session.results if r.tts}
            path = config.session_dir(sid) / filename
            if filename not in allowed or not path.is_file() or path.is_symlink():
                raise PipelineError('session_not_found', 404)
            return FileResponse(path, media_type='audio/wav', headers={'Cache-Control': 'no-store'})
        except PipelineError as exc:
            return error(exc)
    return router
