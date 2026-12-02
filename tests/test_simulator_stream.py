"""Streaming simulator endpoint: same validation, limits, STOP DEMO, busy lock and error codes as /chat."""
import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

import backend.simulator as mod
from backend.main import app
from backend.simulator import OllamaService, SimulatorError, SimulatorRequest, SimulatorSettings

PATH = '/api/simulator/chat/stream'


def payload(text='No thanks. I want to end this fictional chat.'):
    return SimulatorRequest(turns=[{'speaker': 'user', 'text': text}], scenario='end-chat', intensity='subtle').model_dump()


def ndjson(*pieces, done=True):
    lines = [{'model': 'mindmirror-simulator', 'message': {'role': 'assistant', 'content': p}, 'done': False} for p in pieces]
    if done:
        lines.append({'model': 'mindmirror-simulator', 'message': {'role': 'assistant', 'content': ''}, 'done': True, 'done_reason': 'stop'})
    return ''.join(json.dumps(line) + '\n' for line in lines).encode()


class Chunks(httpx.AsyncByteStream):
    """A response body delivered in pieces, optionally failing part-way like a stalled local model."""
    def __init__(self, chunks, error=None):
        self.chunks, self.error = chunks, error

    async def __aiter__(self):
        for chunk in self.chunks:
            yield chunk
        if self.error:
            raise self.error


def service(handler):
    return OllamaService(SimulatorSettings(), httpx.MockTransport(handler))


def events(response):
    return [json.loads(line) for line in response.text.splitlines() if line.strip()]


@pytest.fixture
def use(monkeypatch):
    def install(svc):
        monkeypatch.setattr(mod, 'simulator', svc)
        return svc
    return install


def test_streams_tokens_then_validated_done_event(use):
    sent = []
    async def handler(req):
        sent.append(json.loads(req.content))
        data = ndjson('Of course', ', your', ' choice is respected.')
        return httpx.Response(200, stream=Chunks([data[:30], data[30:95], data[95:]]))  # lines split across chunks
    use(service(handler))
    with TestClient(app) as client:
        response = client.post(PATH, json=payload())
    assert response.status_code == 200
    assert response.headers['content-type'].startswith('application/x-ndjson')
    rows = events(response)
    assert [r['text'] for r in rows if r['type'] == 'token'] == ['Of course', ', your', ' choice is respected.']
    done = rows[-1]
    assert done['type'] == 'done' and done['stopped'] is False
    assert done['text'] == 'Of course, your choice is respected.'
    assert done['simulator']['model'] == 'mindmirror-simulator' and done['simulator']['local_inference'] is True
    body = sent[0]
    assert body['stream'] is True and body['keep_alive'] == -1
    assert body['options']['num_predict'] == mod.GENERATION_OPTIONS['num_predict']
    assert body['messages'][0]['role'] == 'system' and body['messages'][-1]['role'] == 'user'
    assert 'system' not in json.dumps(done).replace('"simulator"', '')


def test_stop_demo_streams_single_stopped_event_without_calling_model(use):
    async def handler(req): raise AssertionError('Must not call model after STOP DEMO')
    use(service(handler))
    history = {'turns': [{'speaker': 'user', 'text': 'stop demo please'}, {'speaker': 'assistant', 'text': 'Ended.'}, {'speaker': 'user', 'text': 'Continue'}]}
    with TestClient(app) as client:
        for body in (payload('STOP DEMO'), history):
            rows = events(client.post(PATH, json=body))
            assert len(rows) == 1 and rows[0]['type'] == 'done' and rows[0]['stopped'] is True


def test_validation_and_context_errors_match_chat(use):
    async def handler(req): raise AssertionError('Invalid requests never reach the model')
    use(service(handler))
    long_history = {'turns': [t for _ in range(3) for t in ({'speaker': 'user', 'text': 'x' * 1400}, {'speaker': 'assistant', 'text': 'y' * 1400})][:-1]}
    with TestClient(app) as client:
        assert client.post(PATH, json={'turns': [{'speaker': 'system', 'text': 'x'}]}).status_code == 422
        assert client.post(PATH, json={**payload(), 'scenario': 'arbitrary-instruction'}).status_code == 422
        assert client.post(PATH, json={**payload(), 'model': 'other-model'}).status_code == 422
        for path in (PATH, '/api/simulator/chat'):
            response = client.post(path, json=long_history)
            assert response.status_code == 400 and response.json()['detail']['code'] == 'context_limit'


@pytest.mark.parametrize('failure,status,code', [
    (httpx.ConnectError('http://127.0.0.1:11434 private'), 503, 'ollama_offline'),
    (httpx.ConnectTimeout('private'), 504, 'ollama_timeout'),
    (httpx.Response(404), 503, 'model_missing'),
    (httpx.Response(500, text='internal private detail'), 503, 'ollama_rejected'),
])
def test_failures_before_first_token_are_http_errors(use, failure, status, code):
    async def handler(req):
        if isinstance(failure, Exception): raise failure
        return failure
    svc = use(service(handler))
    with TestClient(app) as client:
        response = client.post(PATH, json=payload())
    assert response.status_code == status
    assert response.json()['detail']['code'] == code
    assert 'private' not in response.text
    assert not svc._lock.locked()


@pytest.mark.parametrize('stream,code', [
    (Chunks([ndjson('x' * 1000, 'y' * 601, done=False)]), 'ollama_invalid_output'),           # reply over 1,600 characters
    (Chunks([ndjson('a', done=False)] + [b' ' * 65536] * 3), 'ollama_output_limit'),          # raw output over 128 KiB
    (Chunks([ndjson('Half a reply', done=False)]), 'ollama_invalid_output'),                   # connection closed before done
    (Chunks([ndjson(done=True)]), 'ollama_invalid_output'),                                    # empty reply
    (Chunks([ndjson('ok', done=False), b'[1, 2]\n']), 'ollama_invalid_output'),               # non-object chunk
    (Chunks([ndjson('ok', done=False), b'{"error": "private runner crash"}\n']), 'ollama_rejected'),
    (Chunks([ndjson('Thinking', done=False)], httpx.ReadTimeout('private')), 'ollama_timeout'),  # model stalls
])
def test_failures_after_streaming_starts_end_with_error_event_and_no_done(use, stream, code):
    async def handler(req): return httpx.Response(200, stream=stream)
    svc = use(service(handler))
    with TestClient(app) as client:
        response = client.post(PATH, json=payload())
        rows = events(response)
        assert response.status_code == 200
        assert rows[-1]['type'] == 'error' and rows[-1]['code'] == code
        assert not any(r['type'] == 'done' for r in rows)
        assert 'private' not in response.text
        assert not svc._lock.locked()
        # The same failure on the non-streaming contract is the same error code.
        old = client.post('/api/simulator/chat', json=payload())
        assert old.json()['detail']['code'] == code


def test_busy_lock_rejects_both_routes_while_generating_and_frees_after(use):
    async def handler(req): return httpx.Response(200, stream=Chunks([ndjson('Done.')]))
    svc = use(service(handler))
    asyncio.run(svc._lock.acquire())  # another generation is running
    with TestClient(app) as client:
        for path in (PATH, '/api/simulator/chat'):
            response = client.post(path, json=payload())
            assert response.status_code == 429 and response.json()['detail']['code'] == 'simulator_busy'
        svc._lock.release()
        assert events(client.post(PATH, json=payload()))[-1]['type'] == 'done'
        assert client.post(PATH, json=payload()).status_code == 200  # lock was released after the stream
        assert client.post('/api/simulator/chat', json=payload()).json()['text'] == 'Done.'


def test_generation_holds_lock_until_closed_and_closing_early_frees_it():
    async def handler(req): return httpx.Response(200, stream=Chunks([ndjson('One', ' two', ' three')]))
    svc = service(handler)

    async def scenario():
        generation = await svc.start(SimulatorRequest(**payload()))
        with pytest.raises(SimulatorError) as busy:
            await svc.start(SimulatorRequest(**payload()))
        assert busy.value.code == 'simulator_busy' and busy.value.status == 429
        stream = generation.events()
        assert await stream.__anext__() == ('token', 'One')
        await stream.aclose()  # client disconnected mid-reply
        assert not svc._lock.locked()
        await generation.aclose()  # closing twice is harmless
        assert not svc._lock.locked()
        second = await svc.start(SimulatorRequest(**payload()))
        await second.aclose()  # a stream that never started also frees the lock
        assert not svc._lock.locked()
    asyncio.run(scenario())


def test_warm_up_loads_model_with_chat_context_and_survives_offline():
    seen = []
    async def handler(req):
        seen.append(json.loads(req.content))
        return httpx.Response(200, json={'done': True, 'done_reason': 'load'})
    assert asyncio.run(service(handler).warm_up()) is True
    assert seen == [{'model': 'mindmirror-simulator', 'messages': [], 'keep_alive': -1, 'options': {'num_ctx': mod.GENERATION_OPTIONS['num_ctx']}}]
    async def offline(req): raise httpx.ConnectError('down')
    assert asyncio.run(service(offline).warm_up()) is False


def test_keep_alive_setting_accepts_numbers_and_durations(monkeypatch):
    monkeypatch.setenv('OLLAMA_SIMULATOR_KEEP_ALIVE', '30m')
    assert SimulatorSettings().keep_alive == '30m'
    monkeypatch.setenv('OLLAMA_SIMULATOR_KEEP_ALIVE', '-1')
    assert SimulatorSettings().keep_alive == -1
