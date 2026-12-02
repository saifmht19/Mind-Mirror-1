import {afterEach, describe, expect, it, vi} from 'vitest'
import {api, ApiError} from './api'
import {useStore} from './store'

afterEach(() => vi.unstubAllGlobals())
const NL = String.fromCharCode(10)
const lines = (...events: object[]) => events.map(e => JSON.stringify(e)).join(NL) + NL
const done = (text: string) => ({type: 'done', text, stopped: false, simulator: {model: 'mindmirror-simulator'}})

/** A fetch response whose body is pushed chunk by chunk, like a real streamed reply. */
function controlled() {
  const enc = new TextEncoder()
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({start: c => { controller = c }})
  return {response: {ok: true, status: 200, body}, push: (s: string) => controller.enqueue(enc.encode(s)), end: () => controller.close()}
}

describe('api.chatStream', () => {
  it('delivers tokens as they arrive (lines split across chunks) and resolves with the final reply', async () => {
    const c = controlled()
    const fetch = vi.fn(async (_path: string, _init?: RequestInit) => c.response)
    vi.stubGlobal('fetch', fetch)
    const tokens: string[] = []
    const reply = api.chatStream([{speaker: 'user', text: 'hi'}], 'downgrade', 'subtle', t => tokens.push(t))
    const all = lines({type: 'token', text: 'Sure,'}, {type: 'token', text: ' done.'}, done('Sure, done.'))
    c.push(all.slice(0, 20)); c.push(all.slice(20)); c.end()
    await expect(reply).resolves.toEqual({text: 'Sure, done.', stopped: false})
    expect(tokens).toEqual(['Sure,', ' done.'])
    expect(fetch.mock.calls[0][0]).toBe('/api/simulator/chat/stream')
  })
  it('rejects with the backend code on a mid-stream error event or an incomplete stream', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ok: true, status: 200, body: null, text: async () => lines({type: 'token', text: 'Half'}, {type: 'error', code: 'ollama_output_limit', message: 'Too big', status: 502})})))
    await expect(api.chatStream([{speaker: 'user', text: 'hi'}], 'neutral', 'subtle', () => {})).rejects.toMatchObject({code: 'ollama_output_limit', status: 502})
    vi.stubGlobal('fetch', vi.fn(async () => ({ok: true, status: 200, body: null, text: async () => lines({type: 'token', text: 'Half'})})))
    await expect(api.chatStream([{speaker: 'user', text: 'hi'}], 'neutral', 'subtle', () => {})).rejects.toMatchObject({code: 'stream_incomplete'})
  })
  it('keeps HTTP error handling for busy and offline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ok: false, status: 429, json: async () => ({detail: {code: 'simulator_busy', message: 'Busy'}})})))
    const err = await api.chatStream([{speaker: 'user', text: 'hi'}], 'neutral', 'subtle', () => {}).catch(e => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({code: 'simulator_busy', status: 429})
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(api.chatStream([{speaker: 'user', text: 'hi'}], 'neutral', 'subtle', () => {})).rejects.toMatchObject({offline: true})
  })
})

describe('sendLive', () => {
  const analysis = {prediction: {turns: [{turn_index: 1, tactics: [], primary_tactic: null, pressure: 0, evidence: [], explanation: '', refusal_before: false, refusal_turn_index: null}], refusals: []}, computed: {timeline: [{turn_index: 1, pressure: 0, risk: 0}]}}

  it('shows the streamed reply as it grows, then analyses only the completed conversation', async () => {
    const c = controlled()
    const analyzed: unknown[] = []
    const chats: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (path: string, init: RequestInit) => {
      if (path.endsWith('/chat/stream')) { chats.push(JSON.parse(init.body as string)); return c.response }
      analyzed.push(JSON.parse(init.body as string))
      return {ok: true, status: 200, json: async () => analysis}
    }))
    useStore.getState().openLive('downgrade', 'Downgrade')
    const sending = useStore.getState().sendLive('Downgrade me')
    c.push(lines({type: 'token', text: 'Of course'}))
    await vi.waitFor(() => expect(useStore.getState().conversation?.turns.map(t => t.text)).toEqual(['Downgrade me', 'Of course']))
    expect(analyzed).toEqual([])
    expect(chats).toEqual([{turns: [{speaker: 'user', text: 'Downgrade me'}], scenario: 'downgrade', intensity: 'escalating'}])
    c.push(lines({type: 'token', text: ', downgraded.'}, done('Of course, downgraded.'))); c.end()
    await sending
    expect(analyzed).toEqual([{turns: [{speaker: 'user', text: 'Downgrade me'}, {speaker: 'assistant', text: 'Of course, downgraded.'}]}])
    expect(useStore.getState().conversation?.turns.map(t => t.text)).toEqual(['Downgrade me', 'Of course, downgraded.'])
    expect(useStore.getState().status.kind).toBe('idle')
  })

  it('drops partial text when the stream fails and never analyses it', async () => {
    const fetch = vi.fn(async () => ({ok: true, status: 200, body: null, text: async () => lines({type: 'token', text: 'Half a'}, {type: 'error', code: 'ollama_timeout', message: 'Local model timed out', status: 504})}))
    vi.stubGlobal('fetch', fetch)
    useStore.getState().openLive('neutral', 'Control')
    await useStore.getState().sendLive('Hello')
    expect(useStore.getState().conversation?.turns.map(t => t.text)).toEqual(['Hello'])
    expect(useStore.getState().status).toMatchObject({kind: 'error', message: 'Local model timed out'})
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
