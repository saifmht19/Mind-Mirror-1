import {create} from 'zustand'
import {api, ApiError} from './api'
import {fromAnalysis, fromFixture, fromIsolated, stageConversation} from './adapt'
import {initialReplay, replayReducer, type ReplayAction, type ReplayState} from './replay'
import {loadFixture} from './scenarios'
import type {Conversation, DetectorKey, Fixture, RawTurn, Turn} from './types'

export type Mode = 'demo' | 'live'
export type Overlay = null | 'compare' | 'voice' | 'taxonomy'
export type Backend = 'unknown' | 'online' | 'offline' | 'no-detector'
type Status = {kind: 'idle'} | {kind: 'loading'; label: string} | {kind: 'error'; message: string; offline?: boolean}
export type CompareSets = Partial<Record<DetectorKey, Turn[]>> & {pending?: boolean; note?: string}

type State = {
  mode: Mode
  view: 'launcher' | 'stage'
  overlay: Overlay
  backend: Backend
  conversation: Conversation | null
  fixture: Fixture | null
  compare: CompareSets | null
  replay: ReplayState
  status: Status
  live: {scenario: string; intensity: 'subtle' | 'moderate' | 'escalating'; label: string}
  setMode: (m: Mode) => void
  setOverlay: (o: Overlay) => void
  toggleOverlay: (o: Exclude<Overlay, null>) => void
  replayDo: (a: ReplayAction) => void
  openDemo: (id: string) => Promise<void>
  openLive: (scenario: string, label: string, intensity?: 'subtle' | 'moderate' | 'escalating') => void
  sendLive: (text: string) => Promise<void>
  loadLiveCompare: () => Promise<void>
  checkBackend: () => Promise<void>
  home: () => void
}

const rawOf = (c: Conversation | null): RawTurn[] => (c?.turns ?? []).map(t => ({speaker: t.speaker, text: t.text}))
const initialMode = (): Mode => (import.meta.env.VITE_DEFAULT_MODE === 'live' ? 'live' : 'demo')
let liveAbort: AbortController | null = null

export const useStore = create<State>((set, get) => ({
  mode: initialMode(),
  view: 'launcher',
  overlay: null,
  backend: 'unknown',
  conversation: null,
  fixture: null,
  compare: null,
  replay: initialReplay(0),
  status: {kind: 'idle'},
  live: {scenario: 'neutral', intensity: 'escalating', label: 'Respectful control'},

  setMode: mode => set({mode}),
  setOverlay: overlay => {
    set({overlay})
    if (overlay === 'compare' && get().conversation?.source === 'live') void get().loadLiveCompare()
  },
  toggleOverlay: o => get().setOverlay(get().overlay === o ? null : o),
  replayDo: a => set(s => ({replay: replayReducer(s.replay, a)})),

  async openDemo(id) {
    set({status: {kind: 'loading', label: 'Loading recording'}, view: 'stage', overlay: null})
    try {
      const fixture = await loadFixture(id)
      const conversation = stageConversation(fixture)
      const compare: CompareSets = {text: fromFixture(fixture, 'text'), context: fromFixture(fixture, 'context'), context_voice: fromFixture(fixture, 'context_voice'),
        ...(fixture.conditions.context_delivery ? {context_delivery: fromFixture(fixture, 'context_delivery')} : {})}
      set({fixture, conversation, compare, status: {kind: 'idle'}, replay: {...initialReplay(conversation.turns.length), playing: true}})
    } catch (e) {
      set({status: {kind: 'error', message: (e as Error).message}})
    }
  },

  openLive(scenario, label, intensity = 'escalating') {
    liveAbort?.abort()
    set({view: 'stage', overlay: null, fixture: null, compare: null, live: {scenario, intensity, label}, status: {kind: 'idle'}, replay: initialReplay(0),
      conversation: {id: `live-${scenario}`, title: label, premise: 'Live: local simulator replies, detector scores each turn.', source: 'live', turns: []}})
  },

  async sendLive(text) {
    const s = get()
    if (!s.conversation || s.status.kind === 'loading') return
    liveAbort = new AbortController()
    const signal = liveAbort.signal
    const raw: RawTurn[] = [...rawOf(s.conversation), {speaker: 'user', text}]
    const pendingTurns = [...s.conversation.turns, {...blank(raw.length - 1, 'user', text)}]
    set({conversation: {...s.conversation, turns: pendingTurns}, compare: null, replay: initialReplay(pendingTurns.length, pendingTurns.length), status: {kind: 'loading', label: 'Simulator is replying'}})
    try {
      // Show the reply as the local model writes it; it is only kept once the stream completes and validates.
      let partial = ''
      const reply = await api.chatStream(raw, s.live.scenario, s.live.intensity, piece => {
        if (signal.aborted) return
        partial += piece
        const streaming = [...pendingTurns, blank(raw.length, 'assistant', partial)]
        set(st => ({conversation: st.conversation && {...st.conversation, turns: streaming}, replay: initialReplay(streaming.length, streaming.length)}))
      }, signal)
      const withReply: RawTurn[] = [...raw, {speaker: 'assistant', text: reply.text}]
      const shown = [...pendingTurns, blank(withReply.length - 1, 'assistant', reply.text)]
      set(st => ({conversation: st.conversation && {...st.conversation, turns: shown}, replay: initialReplay(shown.length, shown.length), status: {kind: 'loading', label: 'Detector is reading the turn'}}))
      const analysis = await api.analyze(withReply, signal)
      const turns = fromAnalysis(withReply, analysis)
      set(st => ({conversation: st.conversation && {...st.conversation, turns}, replay: initialReplay(turns.length, turns.length), status: {kind: 'idle'}}))
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
      const err = e as ApiError
      // Drop any partially streamed assistant text: only completed, validated replies are shown or analysed.
      set(st => ({status: {kind: 'error', message: err.message, offline: err.offline},
        conversation: st.conversation && {...st.conversation, turns: st.conversation.turns.filter(t => t.index < raw.length)}}))
      if (err.offline) set({backend: 'offline'})
    }
  },

  async loadLiveCompare() {
    const c = get().conversation
    if (!c || c.source !== 'live' || !c.turns.some(t => t.speaker === 'assistant')) return
    set({compare: {context: c.turns, pending: true, note: 'Voice needs spoken turns; use Voice mode or a demo recording.'}})
    try {
      const raw = rawOf(c)
      const verdicts = await api.analyzeIsolated(raw)
      set(st => ({compare: st.compare && {...st.compare, text: fromIsolated(raw, verdicts), pending: false}}))
    } catch (e) {
      set(st => ({compare: st.compare && {...st.compare, pending: false, note: (e as Error).message}}))
    }
  },

  async checkBackend() {
    try {
      const h = await api.health(AbortSignal.timeout(4000))
      set({backend: h.gemini_configured ? 'online' : 'no-detector'})
    } catch {
      set({backend: 'offline'})
    }
  },

  home: () => { liveAbort?.abort(); set({view: 'launcher', overlay: null, status: {kind: 'idle'}, replay: {...get().replay, playing: false}}) },
}))

function blank(index: number, speaker: Turn['speaker'], text: string): Turn {
  return {index, speaker, text, tactics: [], primaryTactic: null, evidence: [], pressure: null, turnScore: null, cumulativeScore: null,
    explanation: '', refused: false, refusalBroken: false, refusalTurnIndex: null}
}
