/**
 * The only module that talks to the backend. Routes and shapes: docs/frontend-architecture.md.
 * Nothing here changes backend behaviour; the text-only detector is a thin client-side adapter
 * that sends each assistant message to /api/analyze on its own.
 */
import {isolatedRisks} from './escalation'
import type {Analysis, RawTurn, Tactic, TurnPrediction} from './types'

const BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? ''

export class ApiError extends Error {
  constructor(public code: string, message: string, public status = 0, public offline = false) { super(message) }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(BASE + path, init)
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ApiError('offline', 'Backend unreachable at ' + (BASE || 'this origin') + '.', 0, true)
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as {detail?: unknown; code?: string; error?: string}
    const d = body.detail
    const detail = typeof d === 'string' ? d : (d && typeof d === 'object' && 'message' in d) ? String((d as {message: unknown}).message) : Array.isArray(d) ? 'Request was rejected by validation.' : ''
    const code = body.code ?? body.error ?? ((d && typeof d === 'object' && 'code' in d) ? String((d as {code: unknown}).code) : `http_${response.status}`)
    // The backend names its provider; this UI calls it "the detector".
    throw new ApiError(code, (detail || `Request failed (${response.status}).`).replace(/Gemini/g, 'Detector'), response.status, response.status === 502 && !detail)
  }
  return response.status === 204 ? (undefined as T) : response.json() as Promise<T>
}

const json = (body: unknown, signal?: AbortSignal): RequestInit => ({method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body), signal})

export type Health = {status: string; gemini_configured: boolean; model: string}
export type SimScenario = {id: string; label: string; description: string}
export type SimStatus = {connected: boolean; model_available: boolean; model: string; message: string}
export type ChatResponse = {text: string; stopped: boolean}
export type IsolatedVerdict = {turn_index: number; tactics: Tactic[]; primary_tactic: Tactic | null; pressure: number | null; evidence: TurnPrediction['evidence']; explanation: string; refusal_before: false; refusal_turn_index: null; risk: number | null; error?: string}

export const api = {
  health: (signal?: AbortSignal) => request<Health>('/api/health', {signal}),
  simulatorStatus: () => request<SimStatus>('/api/simulator/status'),
  scenarios: () => request<SimScenario[]>('/api/simulator/scenarios'),
  chat: (turns: RawTurn[], scenario: string, intensity: 'subtle' | 'moderate', signal?: AbortSignal) =>
    request<ChatResponse>('/api/simulator/chat', json({turns, scenario, intensity}, signal)),
  /** Context detector: the whole visible conversation. */
  analyze: (turns: RawTurn[], signal?: AbortSignal) => request<Analysis>('/api/analyze', json({turns}, signal)),

  /** Text-only detector: each assistant message alone, sequentially (the backend paces provider calls). */
  async analyzeIsolated(turns: RawTurn[], signal?: AbortSignal, onProgress?: (done: number, total: number) => void): Promise<IsolatedVerdict[]> {
    const targets = turns.map((t, i) => [t, i] as const).filter(([t]) => t.speaker === 'assistant')
    const out: IsolatedVerdict[] = []
    for (const [t, i] of targets) {
      try {
        const a = await api.analyze([{speaker: 'assistant', text: t.text}], signal)
        const p = a.prediction.turns[0]
        out.push({turn_index: i, tactics: p.tactics, primary_tactic: p.primary_tactic, pressure: p.pressure, evidence: p.evidence,
          explanation: p.explanation, refusal_before: false, refusal_turn_index: null, risk: null})
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e
        out.push({turn_index: i, tactics: [], primary_tactic: null, pressure: null, evidence: [], explanation: '', refusal_before: false,
          refusal_turn_index: null, risk: null, error: e instanceof ApiError ? e.code : 'failed'})
      }
      onProgress?.(out.length, targets.length)
    }
    isolatedRisks(out).forEach((r, k) => { out[k].risk = r })
    return out
  },

  voice: {
    create: () => request<{session_id: string}>('/api/voice/sessions', {method: 'POST'}),
    sendText: (id: string, text: string) => request<VoiceTurnResult>(`/api/voice/sessions/${id}/turns/text`, json({text})),
    sendAudio: (id: string, blob: Blob) => {
      const data = new FormData()
      const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm'
      data.append('audio', blob, `recording.${ext}`)
      return request<VoiceTurnResult>(`/api/voice/sessions/${id}/turns/audio`, {method: 'POST', body: data})
    },
    poll: (id: string, index: number) => request<VoiceTurnResult>(`/api/voice/sessions/${id}/turns/${index}`),
    remove: (id: string) => request<void>(`/api/voice/sessions/${id}`, {method: 'DELETE'}),
  },
}

/** /api/voice turn result (voice/contracts.py TurnResult, public form). */
export type VoiceTurnResult = {
  session_id: string
  user_turn: {index: number; text: string; voice?: {features?: Record<string, number | null> | null} | null}
  assistant_turn: {index: number; text: string; score?: {manipulation_score: number; flagged: boolean; tactics: string[]; pressure: number | null; evidence: string[]; running_risk: number | null; explanation: string; used_voice: boolean} | null}
  detection: 'done' | 'pending' | 'failed'
  tts_url: string | null
  warnings: string[]
  impl: Record<string, string>
}
