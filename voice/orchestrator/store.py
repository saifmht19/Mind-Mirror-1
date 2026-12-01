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


@dataclass
class Session:
    results: list[TurnResult] = field(default_factory=list)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    touched: float = field(default_factory=time.monotonic)
    alive: bool = True
    workers: set = field(default_factory=set)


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

    def delete(self, sid):
        session = self.sessions.pop(sid, None)
        if session:
            session.alive = False
        folder = config.session_dir(sid)
        if folder.exists():
            shutil.rmtree(folder, ignore_errors=True)

    def sweep(self):
        for sid, session in list(self.sessions.items()):
            if not session.lock.locked() and time.monotonic() - session.touched > config.AUDIO_TTL_S:
                self.delete(sid)
