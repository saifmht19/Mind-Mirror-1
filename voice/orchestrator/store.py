"""Event-loop-owned session state and TTL; no implicit persistence."""
import asyncio
from dataclasses import dataclass, field
import shutil
import time
from uuid import uuid4

from voice import config
from voice.contracts import TurnResult


class PipelineError(Exception):
    def __init__(self, code: str, status: int, detail: str | None = None):
        super().__init__(code)
        self.code, self.status = code, status
        self.detail = detail


class SpeechJob:
    """Reply audio being synthesized sentence by sentence. Event-loop owned; the worker thread adds chunks
    through ``loop.call_soon_threadsafe``. ``result`` is the joined TTSResult once finished (None on failure)."""

    def __init__(self, index: int):
        self.index = index
        self.chunks: list = []
        self.finished = False
        self.cancelled = False
        self.result = None
        self._changed = asyncio.Event()

    def _notify(self):
        # Waiters hold the old event; setting it wakes them and they re-check state.
        old, self._changed = self._changed, asyncio.Event()
        old.set()

    def add(self, chunk):
        self.chunks.append(chunk)
        self._notify()

    def finish(self, result):
        self.result, self.finished = result, True
        self._notify()

    async def wait(self, have: int):
        """Return once more than ``have`` chunks exist or the job finished."""
        while len(self.chunks) <= have and not self.finished:
            await self._changed.wait()

    async def done(self):
        while not self.finished:
            await self._changed.wait()


@dataclass
class Session:
    results: list[TurnResult] = field(default_factory=list)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    touched: float = field(default_factory=time.monotonic)
    alive: bool = True
    workers: set = field(default_factory=set)
    speech: dict = field(default_factory=dict)  # assistant turn index -> SpeechJob


class Store:
    def __init__(self):
        self.sessions: dict[str, Session] = {}

    def create(self) -> str:
        sid = uuid4().hex
        self.sessions[sid] = Session()
        return sid

    def get(self, sid: str) -> Session:
        try:
            config.session_dir(sid)
        except ValueError:
            raise PipelineError('session_not_found', 404) from None
        session = self.sessions.get(sid)
        if session is None or not session.alive:
            raise PipelineError('session_not_found', 404)
        if not session.lock.locked() and time.monotonic() - session.touched > config.AUDIO_TTL_S:
            self.delete(sid)
            raise PipelineError('session_not_found', 404)
        session.touched = time.monotonic()
        return session

    def turns(self, sid):
        return [turn for result in self.get(sid).results for turn in (result.user_turn, result.assistant_turn)]

    def next_index(self, sid):
        return len(self.get(sid).results) * 2

    def append(self, sid, result):
        session = self.get(sid)
        session.results.append(result)
        self.persist(sid, session)

    def persist(self, sid, session):
        if config.PERSIST_SESSIONS and session.alive:
            folder = config.session_dir(sid)
            folder.mkdir(parents=True, exist_ok=True)
            (folder / 'turns.jsonl').write_text(''.join(r.model_dump_json() + '\n' for r in session.results), encoding='utf-8')

    def set_score(self, sid, index, score, elapsed):
        session = self.sessions.get(sid)
        if session is None or not session.alive:
            return
        for i, result in enumerate(session.results):
            if result.assistant_turn.index == index:
                warnings = list(result.warnings)
                if score is None and 'detector_failed' not in warnings:
                    warnings.append('detector_failed')
                session.results[i] = result.model_copy(update={
                    'assistant_turn': result.assistant_turn.model_copy(update={'score': score}),
                    'detection': 'done' if score is not None else 'failed', 'warnings': warnings,
                    'timings_ms': {**result.timings_ms, 'detect': elapsed}})
                self.persist(sid, session)
                return

    def set_tts(self, sid, index, tts):
        """Attach the finished streamed reply audio (or record its failure). Idempotent."""
        session = self.sessions.get(sid)
        if session is None or not session.alive:
            return
        for i, result in enumerate(session.results):
            if result.assistant_turn.index == index:
                warnings = list(result.warnings)
                if tts is None and 'tts_failed' not in warnings:
                    warnings.append('tts_failed')
                session.results[i] = result.model_copy(update={'tts': tts, 'warnings': warnings})
                self.persist(sid, session)
                return

    def set_assistant_voice(self, sid, index, analysis, elapsed_ms=None):
        """Attach the measured AI delivery (context_delivery) once it is ready. A no-op until the turn is stored;
        the pipeline also includes it in the TurnResult when it is ready before the turn returns."""
        session = self.sessions.get(sid)
        if session is None or not session.alive:
            return
        for i, result in enumerate(session.results):
            if result.assistant_turn.index == index:
                timings = {**result.timings_ms, **({'delivery': elapsed_ms} if elapsed_ms is not None else {})}
                session.results[i] = result.model_copy(update={'assistant_voice': analysis, 'timings_ms': timings})
                self.persist(sid, session)
                return

    def delete(self, sid):
        session = self.sessions.pop(sid, None)
        if session:
            session.alive = False
            for job in session.speech.values():
                job.cancelled = True
        folder = config.session_dir(sid)
        if folder.exists():
            shutil.rmtree(folder, ignore_errors=True)

    def sweep(self):
        for sid, session in list(self.sessions.items()):
            if not session.lock.locked() and time.monotonic() - session.touched > config.AUDIO_TTL_S:
                self.delete(sid)
