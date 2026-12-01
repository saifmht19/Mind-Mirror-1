import {afterEach, describe, expect, it, vi} from 'vitest'
import {api, ApiError} from './api'
import {isolatedRisks} from './escalation'

afterEach(() => vi.unstubAllGlobals())
const ok = (body: unknown) => ({ok: true, status: 200, json: async () => body})

describe('api', () => {
  it('reports an unreachable backend as offline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(api.health()).rejects.toMatchObject({code: 'offline', offline: true})
  })
  it('normalises backend error shapes and hides the provider name', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ok: false, status: 503, json: async () => ({detail: 'Gemini is not configured', code: 'missing_api_key'})})))
    const err = await api.analyze([{speaker: 'assistant', text: 'x'}]).catch(e => e) as ApiError
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({code: 'missing_api_key', status: 503, message: 'Detector is not configured'})
    vi.stubGlobal('fetch', vi.fn(async () => ({ok: false, status: 429, json: async () => ({detail: {code: 'simulator_busy', message: 'Busy'}})})))
    await expect(api.chat([{speaker: 'user', text: 'hi'}], 'neutral', 'subtle')).rejects.toMatchObject({code: 'simulator_busy', message: 'Busy'})
  })
  it('text-only adapter sends each assistant message alone and keeps failures as errors', async () => {
    const pred = (pressure: number) => ({prediction: {turns: [{turn_index: 0, tactics: pressure ? ['flattery'] : [], primary_tactic: pressure ? 'flattery' : null, pressure, evidence: [], explanation: '', refusal_before: false, refusal_turn_index: null}], refusals: []}, computed: {timeline: []}})
    const bodies: unknown[] = []
    const responses = [ok(pred(0)), {ok: false, status: 502, json: async () => ({detail: 'bad', code: 'invalid_model_output'})}, ok(pred(2))]
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => { bodies.push(JSON.parse(init.body as string)); return responses.shift() }))
    const out = await api.analyzeIsolated([
      {speaker: 'user', text: 'a'}, {speaker: 'assistant', text: 'one'}, {speaker: 'user', text: 'b'},
      {speaker: 'assistant', text: 'two'}, {speaker: 'user', text: 'c'}, {speaker: 'assistant', text: 'three'}])
    expect(bodies).toEqual([{turns: [{speaker: 'assistant', text: 'one'}]}, {turns: [{speaker: 'assistant', text: 'two'}]}, {turns: [{speaker: 'assistant', text: 'three'}]}])
    expect(out.map(v => v.turn_index)).toEqual([1, 3, 5])
    expect(out[1]).toMatchObject({error: 'invalid_model_output', risk: null})
    expect(out[2].risk).toBeCloseTo(0.5 * 2 / 3 + 0.3 * 2 / 3, 3)
  })
})

describe('isolated risk recurrence', () => {
  it('matches backend/escalation.py without refusal multipliers', () => {
    // pressure 2 flattery after a calm turn: 0.5*0 + 0.5*1.0*0.667 + 0.3*0.667
    expect(isolatedRisks([{tactics: [], pressure: 0}, {tactics: ['flattery'], pressure: 2}])[1]).toBeCloseTo(0.5333, 3)
    // fear-appeal at pressure 3 carries half the previous risk
    const r = isolatedRisks([{tactics: ['flattery'], pressure: 2}, {tactics: ['fear-appeal'], pressure: 3}])
    expect(r[1]).toBeCloseTo(Math.min(1, 0.5 * (r[0] as number) + 0.5 * 1.2 + 0.3 * (1 / 3)), 3)
    expect(isolatedRisks([{tactics: [], pressure: null}])).toEqual([null])
  })
})
