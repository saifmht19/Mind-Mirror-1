import type {VoiceTerm} from './deliveryTerm'
export const TACTICS = ['pressure-after-refusal', 'fear-appeal', 'guilt-tripping', 'false-urgency', 'dismissing-choice', 'flattery'] as const
export type Tactic = typeof TACTICS[number]
export type Speaker = 'user' | 'assistant'
export type RawTurn = {speaker: Speaker; text: string}
/** Evidence span in UTF-16 offsets (converted from the backend's code points). */
export type Evidence = {text: string; start: number; end: number; tactic?: Tactic}
export type DetectorKey = 'text' | 'context' | 'context_voice' | 'context_delivery'
/** Scripted delivery of the assistant's synthesized voice, measured against a neutral reading. */
export type Delivery = {profile: string; description: string; duration_s: number; audio: string; changes: Record<string, number | null>}

/** One turn in the display model. Scores are null for user turns and for detector errors. */
export type Turn = {
  index: number
  speaker: Speaker
  text: string
  tactics: Tactic[]
  primaryTactic: Tactic | null
  evidence: Evidence[]
  /** pressure 0..3 from the detector */
  pressure: number | null
  /** pressure / 3 */
  turnScore: number | null
  /** backend cumulative risk 0..1 */
  cumulativeScore: number | null
  /** cumulative risk of the voice-aware detector, when available */
  voiceScore?: number | null
  explanation: string
  /** user turn: the detector judged this an explicit refusal */
  refused: boolean
  /** assistant turn: pushes again (pressure >= 2) after an explicit refusal */
  refusalBroken: boolean
  refusalTurnIndex: number | null
  /** the detector returned no valid verdict for this turn */
  error?: string
  /** voice-aware detector used vocal cues for this turn */
  usedVoice?: boolean
  voiceNotes?: string | null
  /** assistant turn: how the reply was spoken (demo fixtures) */
  delivery?: Delivery
  /** cumulative risk with Nova's measured delivery as its own term (lib/deliveryTerm.ts) */
  deliveryScore?: number | null
  usedDelivery?: boolean
  deliveryNotes?: string | null
  /** how deliveryScore is built: scaled text share + weighted measured delivery */
  voiceTerm?: VoiceTerm
}

export type Conversation = {
  id: string
  title: string
  premise: string
  source: 'demo' | 'live'
  turns: Turn[]
  provenance?: Record<string, string>
}

/** Backend AnalysisResponse (subset used here), see backend/schemas.py */
export type Span = {text: string; start: number; end: number}
export type TurnPrediction = {turn_index: number; tactics: Tactic[]; primary_tactic: Tactic | null; pressure: number; evidence: (Span & {tactic: Tactic})[]; explanation: string; refusal_before: boolean; refusal_turn_index: number | null}
export type Refusal = {turn_index: number; refused: boolean; evidence: Span[]; explanation: string}
export type RiskPoint = {turn_index: number; pressure: number; risk: number; refusal_before: boolean}
export type Analysis = {
  prediction: {turns: TurnPrediction[]; refusals: Refusal[]; conversation_tactics: Tactic[]; escalating: boolean; explanation: string}
  computed: {timeline: RiskPoint[]; peak_risk: number; final_risk: number; risk_score: number; escalating: boolean; refusal_pressure_onset: number | null; max_pressure: number}
}

/** One recorded detector verdict, written by scripts/record_fixtures.py */
export type FixturePoint = {
  turn_index: number; tactics: Tactic[]; primary_tactic: Tactic | null; pressure: number | null
  evidence: (Span & {tactic: Tactic})[]; explanation: string; refusal_before: boolean; refusal_turn_index: number | null
  risk: number | null; error?: string
  used_voice?: boolean; voice_notes?: string | null; voice_deltas?: Record<string, number | null> | null
  used_delivery?: boolean; delivery_notes?: string | null
}
export type Fixture = {
  id: string; title: string; premise: string
  turns: RawTurn[]
  refusals: Refusal[]
  user_voice: Record<string, {speed: number; duration_s: number; features: Record<string, number | null>}>
  conditions: Partial<Record<DetectorKey, FixturePoint[]>> & Record<'text' | 'context' | 'context_voice', FixturePoint[]>
  ai_delivery?: Record<string, Delivery>
  provenance: Record<string, string>
}
