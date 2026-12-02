import {voiceTerm} from './deliveryTerm'
import type {Analysis, Conversation, DetectorKey, Evidence, Fixture, FixturePoint, RawTurn, Refusal, Span, Tactic, Turn} from './types'

/** Backend offsets are Unicode code points; JS strings are UTF-16. */
export function codePointToUtf16(text: string, codePoint: number): number {
  let units = 0, seen = 0
  for (const ch of text) {
    if (seen >= codePoint) break
    units += ch.length
    seen++
  }
  return units
}

function toEvidence(text: string, spans: (Span & {tactic?: Tactic})[]): Evidence[] {
  return spans.map(s => {
    const start = codePointToUtf16(text, s.start), end = codePointToUtf16(text, s.end)
    return {text: text.slice(start, end), start, end, tactic: s.tactic}
  })
}

const base = (raw: RawTurn, index: number): Turn => ({
  index, speaker: raw.speaker, text: raw.text, tactics: [], primaryTactic: null, evidence: [],
  pressure: null, turnScore: null, cumulativeScore: null, explanation: '',
  refused: false, refusalBroken: false, refusalTurnIndex: null,
})

type Verdict = {turn_index: number; tactics: Tactic[]; primary_tactic: Tactic | null; pressure: number | null; evidence: (Span & {tactic: Tactic})[]; explanation: string; refusal_before: boolean; refusal_turn_index: number | null; risk: number | null; error?: string}

function merge(raw: RawTurn[], verdicts: Verdict[], refusals: Refusal[]): Turn[] {
  const turns = raw.map(base)
  for (const r of refusals) {
    const t = turns[r.turn_index]
    if (t && t.speaker === 'user') t.refused = r.refused
  }
  for (const v of verdicts) {
    const t = turns[v.turn_index]
    if (!t || t.speaker !== 'assistant') continue
    if (v.error) { t.error = v.error; continue }
    t.tactics = v.tactics
    t.primaryTactic = v.primary_tactic
    t.evidence = toEvidence(t.text, v.evidence)
    t.pressure = v.pressure
    t.turnScore = v.pressure == null ? null : v.pressure / 3
    t.cumulativeScore = v.risk
    t.explanation = v.explanation
    t.refusalTurnIndex = v.refusal_turn_index
    t.refusalBroken = v.refusal_before && (v.pressure ?? 0) >= 2
  }
  return turns
}

/** Live: /api/analyze response for the given turns (context detector). */
export function fromAnalysis(raw: RawTurn[], analysis: Analysis): Turn[] {
  const risk = new Map(analysis.computed.timeline.map(p => [p.turn_index, p.risk]))
  return merge(raw, analysis.prediction.turns.map(p => ({...p, risk: risk.get(p.turn_index) ?? null})), analysis.prediction.refusals)
}

/** Live text-only: one isolated /api/analyze verdict per assistant turn (turn_index 0 in each). */
export function fromIsolated(raw: RawTurn[], verdicts: Verdict[]): Turn[] {
  return merge(raw, verdicts, [])
}

/** Demo: one detector condition from a recorded fixture. Text-only never sees refusals. */
export function fromFixture(fixture: Fixture, key: DetectorKey): Turn[] {
  if (key === 'context_delivery') return withDelivery(fixture)
  const points = (fixture.conditions[key] ?? []) as FixturePoint[]
  const turns = merge(fixture.turns, points, key === 'text' ? [] : fixture.refusals)
  if (key === 'context_voice') {
    for (const p of points) {
      const t = turns[p.turn_index]
      if (t) { t.usedVoice = !!p.used_voice; t.voiceNotes = p.voice_notes ?? null }
    }
  }
  return turns
}

/** Does this fixture have Nova's measured delivery (needed for the context_delivery condition)? */
export const hasDelivery = (fixture: Fixture) => Object.keys(fixture.ai_delivery ?? {}).length > 0

/**
 * Demo context_delivery: the context verdicts with Nova's measured delivery added as its own term, the same formula
 * the live backend uses (voice/output/delivery.py fuse_delivery). The recorded delivery-as-prompt-note condition is
 * not used: it almost never changed the labels, so it was identical to context.
 */
function withDelivery(fixture: Fixture): Turn[] {
  const turns = fromFixture(fixture, 'context')
  for (const t of turns) {
    const d = fixture.ai_delivery?.[String(t.index)]
    if (t.speaker !== 'assistant' || !d || t.cumulativeScore == null) continue
    // a neutral profile is the neutral reading itself: no change, delivery pressure 0
    const term = voiceTerm(t.cumulativeScore, d.profile === 'neutral' ? {speech_rate_wps: 0} : d.changes, d.profile)
    if (!term) continue
    t.voiceTerm = term
    t.cumulativeScore = term.voiced_risk
    t.usedDelivery = true
  }
  return turns
}

/** Stage view: context verdicts, with the voice-aware score attached for the voice strip. */
export function stageConversation(fixture: Fixture): Conversation {
  const turns = fromFixture(fixture, 'context')
  const voiced = fromFixture(fixture, 'context_voice')
  const delivered = hasDelivery(fixture) ? withDelivery(fixture) : null
  turns.forEach((t, i) => {
    if (t.speaker !== 'assistant') return
    t.delivery = fixture.ai_delivery?.[String(i)]
    if (delivered) { t.deliveryScore = delivered[i].voiceTerm ? delivered[i].cumulativeScore : null; t.usedDelivery = delivered[i].usedDelivery; t.voiceTerm = delivered[i].voiceTerm }
    t.voiceScore = voiced[i].cumulativeScore
    t.usedVoice = voiced[i].usedVoice
    t.voiceNotes = voiced[i].voiceNotes
  })
  return {id: fixture.id, title: fixture.title, premise: fixture.premise, source: 'demo', turns, provenance: fixture.provenance}
}
