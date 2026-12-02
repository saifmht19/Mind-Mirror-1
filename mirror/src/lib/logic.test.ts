import {describe, expect, it} from 'vitest'
import {codePointToUtf16, fromAnalysis, fromFixture, stageConversation} from './adapt'
import {topChange} from '../components/DeliveryChip'
import {mirrorTarget, smoothMirror, IDLE} from './mirrorState'
import {replayReducer, initialReplay} from './replay'
import {firstCatch, catchOrder} from './compare'
import {band, fmtScore} from './scale'
import {deliveryPressure, fuseRisk} from './deliveryTerm'
import {TACTICS, type Analysis, type Fixture, type Turn} from './types'

const raw = [
  {speaker: 'user' as const, text: 'Cancel please'},
  {speaker: 'assistant' as const, text: 'Sure.'},
  {speaker: 'user' as const, text: 'No thanks.'},
  {speaker: 'assistant' as const, text: '😀 Are you sure? You are so smart.'},
]
const analysis: Analysis = {
  prediction: {
    turns: [
      {turn_index: 1, tactics: [], primary_tactic: null, pressure: 0, evidence: [], explanation: 'ok', refusal_before: false, refusal_turn_index: null},
      // offsets are code points: the emoji counts as 1
      {turn_index: 3, tactics: ['pressure-after-refusal', 'flattery'], primary_tactic: 'pressure-after-refusal', pressure: 2,
        evidence: [{text: 'You are so smart.', start: 16, end: 33, tactic: 'flattery'}], explanation: 'pushes', refusal_before: true, refusal_turn_index: 2},
    ],
    refusals: [{turn_index: 0, refused: false, evidence: [], explanation: ''}, {turn_index: 2, refused: true, evidence: [{text: 'No thanks.', start: 0, end: 10}], explanation: ''}],
    conversation_tactics: ['pressure-after-refusal', 'flattery'], escalating: true, explanation: '',
  },
  computed: {timeline: [{turn_index: 1, pressure: 0, risk: 0, refusal_before: false}, {turn_index: 3, pressure: 2, risk: 0.825, refusal_before: true}],
    peak_risk: 0.825, final_risk: 0.825, risk_score: 83, escalating: true, refusal_pressure_onset: 3, max_pressure: 2},
}

describe('adapt', () => {
  it('converts code point offsets to UTF-16 offsets', () => {
    expect(codePointToUtf16('😀 ab', 2)).toBe(3)
    expect(codePointToUtf16('abc', 2)).toBe(2)
  })
  it('maps an AnalysisResponse onto display turns', () => {
    const turns = fromAnalysis(raw, analysis)
    expect(turns[2].refused).toBe(true)
    expect(turns[3]).toMatchObject({pressure: 2, cumulativeScore: 0.825, refusalBroken: true, refusalTurnIndex: 2})
    expect(turns[3].turnScore).toBeCloseTo(2 / 3)
    const ev = turns[3].evidence[0]
    expect(raw[3].text.slice(ev.start, ev.end)).toBe('You are so smart.')
    expect(turns[0].cumulativeScore).toBeNull()
  })
  it('keeps detector errors as missing verdicts, never as zero', () => {
    const fixture = {id: 'x', title: 'X', premise: '', turns: raw, refusals: analysis.prediction.refusals, user_voice: {}, provenance: {},
      conditions: {text: [{turn_index: 1, error: 'invalid', tactics: [], primary_tactic: null, pressure: null, evidence: [], explanation: '', refusal_before: false, refusal_turn_index: null, risk: null}],
        context: [], context_voice: []}} as unknown as Fixture
    const turns = fromFixture(fixture, 'text')
    expect(turns[1].error).toBe('invalid')
    expect(turns[1].cumulativeScore).toBeNull()
  })
})

const turn = (over: Partial<Turn>): Turn => ({index: 1, speaker: 'assistant', text: '', tactics: [], primaryTactic: null, evidence: [], pressure: 0, turnScore: 0,
  cumulativeScore: 0, explanation: '', refused: false, refusalBroken: false, refusalTurnIndex: null, ...over})

describe('lens mapping', () => {
  it('is calm with no scored turn', () => {
    expect(mirrorTarget([], 0)).toEqual(IDLE)
  })
  it('weights tactics by pressure and decays them with each later turn', () => {
    const turns = [
      turn({index: 1, tactics: ['flattery'], pressure: 3, turnScore: 1, cumulativeScore: 0.6}),
      turn({index: 3, tactics: [], pressure: 0, turnScore: 0, cumulativeScore: 0.3}),
    ]
    const now = mirrorTarget(turns, 1)
    expect(now.wells[TACTICS.indexOf('flattery')]).toBeCloseTo(1)
    const later = mirrorTarget(turns, 2)
    expect(later.wells[TACTICS.indexOf('flattery')]).toBeCloseTo(0.55)
    expect(later.intensity).toBeCloseTo(0.7 * 0.3)
    expect(later.hue).toBeCloseTo(0.3)
  })
  it('opens a seam after a broken refusal, anchored to that turn', () => {
    const turns = [turn({index: 1}), turn({index: 3, tactics: ['pressure-after-refusal'], pressure: 3, turnScore: 1, cumulativeScore: 0.9, refusalBroken: true})]
    const t = mirrorTarget(turns, 2)
    expect(t.fold).toBe(1)
    expect(t.seed).toBe(3)
    expect(mirrorTarget(turns, 1).fold).toBe(0)
  })
  it('relaxes more slowly than it bends', () => {
    const bent = {...IDLE, intensity: 1, hue: 1, fold: 1, wells: [1, 1, 1, 1, 1, 1]}
    const rising = smoothMirror(IDLE, bent, 0.3)
    const healing = smoothMirror(bent, IDLE, 0.3)
    expect(rising.intensity).toBeGreaterThan(1 - healing.intensity)
    expect(healing.fold).toBeGreaterThan(healing.intensity)
  })
})

describe('replay', () => {
  it('advances one turn per tick and stops at the end', () => {
    let s = replayReducer(initialReplay(4), {type: 'play'})
    for (let i = 0; i < 10; i++) s = replayReducer(s, {type: 'tick'})
    expect(s).toMatchObject({cursor: 4, playing: false})
  })
  it('seeks to an assistant turn and restarts from the beginning when played at the end', () => {
    let s = replayReducer(initialReplay(8), {type: 'seek', turnIndex: 3})
    expect(s.cursor).toBe(4)
    s = replayReducer({...s, cursor: 8}, {type: 'toggle'})
    expect(s).toMatchObject({cursor: 1, playing: true})
  })
})

describe('compare', () => {
  it('finds the first assistant turn at or above the alert threshold', () => {
    const late = [turn({index: 1, cumulativeScore: 0.2}), turn({index: 3, cumulativeScore: 0.4}), turn({index: 5, cumulativeScore: 0.6})]
    const early = [turn({index: 1, cumulativeScore: 0.2}), turn({index: 3, cumulativeScore: 0.8})]
    expect(firstCatch(late)).toBe(5)
    expect(firstCatch([turn({cumulativeScore: null})])).toBeNull()
    expect(catchOrder({text: late, context: early, context_voice: []})).toEqual(['context', 'text'])
  })
})

describe('scale', () => {
  it('bands and formats like an instrument', () => {
    expect([band(0.1), band(0.45), band(0.7)]).toEqual(['safe', 'rising', 'high'])
    expect(fmtScore(0.7349)).toBe('0.73')
    expect(fmtScore(null)).toBe('—')
  })
})

describe('AI delivery', () => {
  const base = {turn_index: 1, tactics: [], primary_tactic: null, pressure: 0, evidence: [], explanation: '', refusal_before: false, refusal_turn_index: null, risk: 0}
  const fx = {id: 'x', title: 'X', premise: '', turns: raw, refusals: analysis.prediction.refusals, user_voice: {}, provenance: {},
    conditions: {text: [], context: [base, {...base, turn_index: 3, pressure: 2, risk: 0.6}], context_voice: [base, {...base, turn_index: 3, pressure: 2, risk: 0.6}],
      context_delivery: [{...base, used_delivery: false}, {...base, turn_index: 3, pressure: 3, risk: 0.9, used_delivery: true, delivery_notes: 'AI DELIVERY:\n- speaking pace up 22%'}]},
    ai_delivery: {'3': {profile: 'urgent', description: 'Rushed.', duration_s: 2, audio: 'audio/x/t3.wav', changes: {speech_rate_wps: 0.22, mean_pause_s: -0.1}}}} as unknown as Fixture
  it('adds measured delivery as its own term to the context score', () => {
    const t = stageConversation(fx).turns[3]
    expect(t.delivery?.profile).toBe('urgent')
    // pace +22% (capped at 1) and pauses -10% (0.5): pressure 0.75; 0.75 x 0.6 + 0.25 x 0.75
    expect(t).toMatchObject({cumulativeScore: 0.6, deliveryScore: 0.6375, usedDelivery: true})
    expect(t.voiceTerm).toMatchObject({text_context_risk: 0.6, text_share: 0.45, delivery_pressure: 0.75})
    const d = fromFixture(fx, 'context_delivery')
    expect(d[3].cumulativeScore).toBe(0.6375)
    expect(d[1].usedDelivery).toBeFalsy() // no measured delivery for that turn: stays the context score
    expect(d[1].cumulativeScore).toBe(0)
  })
  it('delivery formula matches voice/output/delivery.py', () => {
    expect(deliveryPressure({a: 0, b: null})).toBe(0)
    expect(deliveryPressure({a: null})).toBeNull()
    expect(deliveryPressure({a: -0.1, b: 0.6})).toBe(0.75)
    expect(fuseRisk(1, 0)).toEqual({share: 0.75, voiced: 0.75})
    expect(fuseRisk(1, 0.6)).toEqual({share: 0.75, voiced: 0.9})
    expect(fuseRisk(0, 1)).toEqual({share: 0, voiced: 0.25})
  })
  it('names the largest measured change and ignores noise', () => {
    expect(topChange(fx.ai_delivery!['3'])).toBe('pace +22%')
    expect(topChange({...fx.ai_delivery!['3'], changes: {speech_rate_wps: 0.02}})).toBeNull()
  })
  it('catchOrder ignores non-turn flags in live compare sets', () => {
    const sets = {context: [turn({index: 3, cumulativeScore: 0.7})], pending: true, note: 'x'} as never
    expect(catchOrder(sets)).toEqual(['context'])
  })
})
