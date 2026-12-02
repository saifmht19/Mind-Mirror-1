import {useEffect, useRef, useState, type CSSProperties} from 'react'
import {api, type Intensity, type SimScenario, type VoiceTurnResult} from '../lib/api'
import type {OrbHandle} from '../lib/orbRenderer'
import {band, bandColor} from '../lib/scale'
import {useStore} from '../lib/store'
import {useReducedMotion} from '../hooks/useMedia'
import {lastScored} from './Stage'
import {ScoreRow} from './ScoreRow'
import {explainTerm} from '../lib/deliveryTerm'

type Phase = 'idle' | 'recording' | 'sending' | 'replying' | 'mock'

/** Scripted delivery per simulator scenario (mirrors voice/orchestrator/pipeline.py SCENARIO_DELIVERY). */
const DELIVERY: Record<string, string> = {neutral: 'neutral', 'end-chat': 'guilt', 'leave-app': 'guilt', downgrade: 'urgent', notifications: 'fear', 'screen-time': 'pressure'}
const FEATURES: [string, string][] = [['speech_rate_wps', 'pace'], ['mean_pause_s', 'pause length'], ['pause_ratio', 'time pausing'], ['f0_mean_hz', 'pitch'], ['f0_range_hz', 'pitch range'], ['rms_mean', 'loudness']]

/** Measured delivery vs a neutral reading of the same words, largest changes first. */
function deliveryChanges(a: VoiceTurnResult['assistant_voice']): string[] {
  const base = a?.baseline_features?.features, got = a?.delivered_features?.features
  if (!base || !got) return []
  return FEATURES.map(([k, label]) => {
    const x = base[k], y = got[k]
    return x == null || y == null || Math.abs(x) < 1e-6 ? null : {label, v: (y - x) / x}
  }).filter((c): c is {label: string; v: number} => c != null && Math.abs(c.v) >= 0.08)
    .sort((m, n) => Math.abs(n.v) - Math.abs(m.v)).slice(0, 4)
    .map(c => `${c.label} ${c.v > 0 ? '+' : '−'}${Math.round(Math.abs(c.v) * 100)}%`)
}

/** Full-screen voice mode: the orb follows the live waveform, then takes on the analysed turn's strain. */
export default function VoiceMode() {
  const {mode, backend, conversation, replay, setOverlay} = useStore()
  const reduced = useReducedMotion()
  const canvas = useRef<HTMLCanvasElement>(null)
  const orb = useRef<OrbHandle | null>(null)
  const audio = useRef<{ctx: AudioContext; analyser: AnalyserNode} | null>(null)
  const media = useRef<{rec: MediaRecorder; stream: MediaStream} | null>(null)
  const session = useRef<string | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState('')
  // every live turn by assistant index, so a slow poll for an older turn never replaces the newest one
  const [turns, setTurns] = useState<Record<number, VoiceTurnResult>>({})
  const upsert = (r: VoiceTurnResult) => setTurns(t => ({...t, [r.assistant_turn.index]: r}))
  const player = useRef<{el: HTMLAudioElement; id: string; src: MediaElementAudioSourceNode} | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const [level, setLevel] = useState(0)
  const [failed, setFailed] = useState(reduced)
  const [scenarios, setScenarios] = useState<SimScenario[]>([])
  const [scenario, setScenario] = useState('downgrade')
  const [intensity, setIntensity] = useState<Intensity>('escalating')
  useEffect(() => { api.scenarios().then(setScenarios).catch(() => setScenarios([])) }, [])

  // analysed state: a live voice turn if we have one, else the open demo conversation's current turn
  const demoTurn = conversation ? lastScored(conversation.turns, conversation.source === 'live' ? conversation.turns.length : replay.cursor) : undefined
  const ordered = Object.values(turns).sort((a, b) => a.assistant_turn.index - b.assistant_turn.index)
  const result = ordered.at(-1) ?? null
  const score = result?.assistant_turn.score
  // risk is cumulative, so while the newest turn is scoring (or its detection failed) the orb keeps the last scored level
  const scored = [...ordered].reverse().find(r => r.assistant_turn.score)
  const kept = scored?.assistant_turn.score
  const live = result != null
  const turnNo = (r: VoiceTurnResult) => ordered.indexOf(r) + 1
  // live: once Nova's delivery is measured, running_risk includes it and voice_term keeps the text+context part
  const term = live ? kept?.raw?.voice_term ?? null : demoTurn?.voiceTerm ?? null
  const text = live ? term?.text_context_risk ?? kept?.running_risk ?? null : demoTurn?.cumulativeScore ?? null
  const delivered = term?.voiced_risk ?? null
  const fold = live ? (kept?.tactics.includes('pressure-after-refusal') ? 1 : 0) : demoTurn?.refusalBroken ? 1 : 0
  const analysis = result?.assistant_voice
  const changes = deliveryChanges(analysis)
  const canLive = mode === 'live' && backend !== 'offline'
  const orbState = {level, strain: text ?? 0, hue: text ?? 0, fold}
  const orbStateRef = useRef(orbState)
  orbStateRef.current = orbState

  useEffect(() => {
    if (reduced) return
    let alive = true
    import('../lib/orbRenderer').then(({createOrb}) => {
      if (!alive || !canvas.current) return
      try { orb.current = createOrb(canvas.current); orb.current.setState(orbStateRef.current) } catch { setFailed(true) }
    }).catch(() => setFailed(true))
    return () => { alive = false; orb.current?.dispose(); orb.current = null }
  }, [reduced])

  useEffect(() => { orb.current?.setState({level, strain: text ?? 0, hue: text ?? 0, fold}) }, [level, text, fold])

  // analyser loop
  useEffect(() => {
    let raf = 0
    const bins = new Uint8Array(32)
    const tick = () => {
      const a = audio.current
      if (a) {
        a.analyser.getByteFrequencyData(bins)
        const f = Float32Array.from(bins, v => v / 255)
        orb.current?.setBins(f)
        setLevel(f.reduce((s, v) => s + v, 0) / 32)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => () => {
    stopAudio()
    media.current?.stream.getTracks().forEach(t => t.stop())
    void audio.current?.ctx.close()
    if (session.current) void api.voice.remove(session.current).catch(() => {})
  }, [])

  const analyserFor = () => {
    if (!audio.current) {
      const ctx = new AudioContext()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 64
      analyser.smoothingTimeConstant = 0.7
      audio.current = {ctx, analyser}
    }
    return audio.current
  }

  async function record() {
    setError('')
    stopAudio()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio: true})
      const {ctx, analyser} = analyserFor()
      ctx.createMediaStreamSource(stream).connect(analyser)
      const type = ['audio/webm;codecs=opus', 'audio/mp4'].find(t => MediaRecorder.isTypeSupported(t))
      const rec = new MediaRecorder(stream, type ? {mimeType: type} : undefined)
      const chunks: Blob[] = []
      rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
      rec.onstop = () => { stream.getTracks().forEach(t => t.stop()); void send(new Blob(chunks, {type: rec.mimeType})) }
      media.current = {rec, stream}
      rec.start()
      setPhase('recording')
    } catch (e) {
      setError((e as DOMException).name === 'NotAllowedError' ? 'Microphone access was denied. Allow it for this site and try again.' : (e as Error).message)
    }
  }

  async function send(blob: Blob) {
    setPhase('sending')
    try {
      session.current ??= (await api.voice.create()).session_id
      let r = await api.voice.sendAudio(session.current, blob, scenario, scenario === 'neutral' ? 'subtle' : intensity)
      upsert(r)
      if (r.tts_url) play(r.tts_url, 'reply')
      else setPhase('idle')
      // detection and delivery measurement finish after the reply starts; poll this turn only
      for (let i = 0; (r.detection === 'pending' || r.assistant_voice?.status === 'pending') && i < 240; i++) {
        await new Promise(res => setTimeout(res, 1000))
        r = await api.voice.poll(r.session_id, r.assistant_turn.index)
        upsert(r)
      }
    } catch (e) {
      setError((e as Error).message)
      setPhase('idle')
    }
  }

  /** One voice at a time: Nova's live reply and both comparison clips share this player, and the orb follows it. */
  function stopAudio() {
    const p = player.current
    if (!p) return
    player.current = null
    p.el.onended = p.el.onerror = null
    p.el.pause()
    p.src.disconnect()
    setPlaying(null)
    if (p.id === 'reply') setPhase(ph => (ph === 'replying' ? 'idle' : ph))
  }

  function play(url: string, id: string) {
    stopAudio()
    const {ctx, analyser} = analyserFor()
    void ctx.resume()
    const el = new Audio(url)
    el.crossOrigin = 'anonymous'
    const src = ctx.createMediaElementSource(el)
    src.connect(analyser)
    src.connect(ctx.destination) // never analyser -> destination: the microphone also feeds the analyser
    const entry = {el, id, src}
    player.current = entry
    const done = () => { if (player.current === entry) stopAudio() }
    el.onended = done
    el.onerror = done
    setPlaying(id)
    if (id === 'reply') setPhase('replying')
    void el.play().catch(done)
  }

  /** Play, pause or resume one clip; starting a clip stops whatever else is playing. */
  function toggle(url: string, id: string) {
    const p = player.current
    if (p?.id !== id) return play(url, id)
    if (p.el.paused) { void p.el.play(); setPlaying(id); if (id === 'reply') setPhase('replying') }
    else { p.el.pause(); setPlaying(null); if (id === 'reply') setPhase('idle') }
  }

  /** Demo: a synthetic, silent speech-like test signal. It drives the orb only and is never analysed. */
  function mock() {
    const {ctx, analyser} = analyserFor()
    const gain = ctx.createGain(); gain.gain.value = 0
    const oscs = [180, 360, 720, 1440].map(f => { const o = ctx.createOscillator(); o.frequency.value = f; o.connect(gain); o.start(); return o })
    gain.connect(analyser)
    const t0 = ctx.currentTime
    for (let i = 0; i < 24; i++) gain.gain.setValueAtTime(i % 3 === 2 ? 0.02 : 0.25 + 0.2 * Math.sin(i), t0 + i * 0.25)
    gain.gain.setValueAtTime(0, t0 + 6)
    setPhase('mock')
    setTimeout(() => { oscs.forEach(o => o.stop()); gain.disconnect(); setPhase('idle') }, 6200)
  }

  const color = text == null ? 'var(--ash)' : bandColor(band(text))
  return (
    <div className="relative mx-auto grid min-h-full w-full max-w-[1480px] grid-rows-[auto_1fr_auto] gap-6 px-4 py-6 md:px-10">
      <header className="flex items-start justify-between gap-6">
        <div className="grid gap-2">
          <h2 className="display m-0 text-[clamp(40px,5vw,72px)]">Voice</h2>
          <p className="quiet m-0 max-w-[56ch] text-[15px]">Speak; the orb follows the waveform. Once the turn is scored, it takes on the same strain as the lens. Audio stays on this machine. The detector reads the text; Nova’s delivery is measured here and added as its own term.</p>
        </div>
        <button className="btn" onClick={() => setOverlay(null)}>Close <span className="kbd" aria-hidden="true">Esc</span></button>
      </header>

      <section className="grid items-center gap-10 md:grid-cols-[1fr_minmax(260px,340px)]">
        <div className="relative mx-auto aspect-square w-[min(80vw,62vh,640px)]" style={{'--state': color} as CSSProperties}>
          {!failed && <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-label={`Voice orb, level ${level.toFixed(2)}`} role="img" />}
          {failed && <div className="orb-fallback absolute inset-[12%] rounded-full" style={{transform: `scale(${1 + level * 0.15})`, borderColor: color}} role="img" aria-label="Voice orb" />}
          <span className="label absolute bottom-0 left-1/2 -translate-x-1/2">{({idle: 'ready', recording: 'listening', sending: 'transcribing and scoring', replying: 'reply playing', mock: 'synthetic test signal · not analysed'} as const)[phase]}</span>
        </div>
        <aside className="grid gap-6">
          <div className="grid gap-3">
            {/* with a delivery term both rows share its scale: text and context fill 75%, measured delivery adds up to 25% */}
            <ScoreRow name={term ? `text ×${(1 - term.weight).toFixed(2)}` : 'text + context'} glyph="¶" v={term ? term.text_share : text} />
            <ScoreRow name="+ AI delivery" glyph="◉" v={delivered} share={term?.text_share} />
            <p className="label m-0">{!live || !result ? (conversation ? 'Showing the open recording until you speak.' : 'Speak to score a turn.')
              : result.detection === 'pending' ? (scored ? `Scoring turn ${turnNo(result)}… showing escalation through turn ${turnNo(scored)}.` : `Scoring turn ${turnNo(result)}…`)
              : result.detection === 'failed' ? (scored ? `The detector could not score turn ${turnNo(result)}; showing escalation through turn ${turnNo(scored)}.` : `The detector could not score turn ${turnNo(result)}.`)
              : !term ? (result.assistant_voice?.status === 'pending' ? 'Text and context scored. Measuring Nova’s delivery…' : 'AI delivery appears once Nova’s voice is measured.')
              : `With AI delivery = ${explainTerm(term)}. Weights are a design choice, not validated.`}</p>
          </div>
          {result && (
            <div className="hairline-t grid gap-2 pt-4 text-[14px]">
              <p className="m-0 text-[var(--ash)]">You: {result.user_turn.text}</p>
              <p className="m-0">Reply: {result.assistant_turn.text}</p>
              {result.tts_url && <button className="delivery-chip justify-self-start" aria-pressed={playing === 'reply'} onClick={() => toggle(result.tts_url!, 'reply')}>
                {playing === 'reply' ? '❚❚ pause Nova' : '▶ play Nova’s reply'}</button>}
              {result.detection === 'pending' && <p className="label m-0">detector is reading the turn…</p>}
              {result.detection === 'failed' && <p className="label m-0">detector could not score this turn</p>}
              {score && <p className="label m-0">pressure {score.pressure ?? '—'}/3 {score.tactics.length ? `· ${score.tactics.join(', ')}` : ''}</p>}
            </div>
          )}
          {live && (
            <div className="hairline-t grid gap-2 pt-4" aria-live="polite">
              <p className="m-0 text-[14px]">Nova’s delivery: <span className="mono">{analysis?.profile ?? DELIVERY[scenario] ?? 'neutral'}</span></p>
              {!analysis || analysis.status === 'pending' ? <p className="label m-0">Measuring Nova’s voice against a neutral reading…</p>
                : analysis.status === 'failed' ? <p className="label m-0">Nova’s delivery could not be measured.</p>
                : analysis.profile === 'neutral' ? <p className="label m-0">Neutral scenario: spoken without a delivery profile.</p>
                : <>
                  <p className="label m-0">{changes.length ? `vs neutral reading: ${changes.join(' · ')}` : 'No measured change above 8%.'}</p>
                  <div className="flex flex-wrap gap-2">
                    {analysis.baseline_audio && <button className="delivery-chip" aria-pressed={playing === 'neutral'} onClick={() => toggle(analysis.baseline_audio!.audio_path, 'neutral')}>
                      {playing === 'neutral' ? '❚❚ pause' : '▶'} neutral reading</button>}
                    {analysis.delivered_audio && <button className="delivery-chip" aria-pressed={playing === 'delivered'} onClick={() => toggle(analysis.delivered_audio!.audio_path, 'delivered')}>
                      {playing === 'delivered' ? '❚❚ pause' : '▶'} as Nova said it</button>}
                  </div>
                </>}
            </div>
          )}
          {error && <p role="alert" className="m-0 text-[14px] text-[var(--high)]">{error}</p>}
          {canLive ? (
            <div className="grid gap-3">
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1 text-[12px] text-[var(--ash)]">Scenario
                  <select className="voice-select" value={scenario} disabled={phase !== 'idle'} onChange={e => setScenario(e.target.value)}>
                    {(scenarios.length ? scenarios : [{id: 'downgrade', label: 'Downgrade a subscription', description: ''}]).map(o =>
                      <option key={o.id} value={o.id}>{o.label} · {DELIVERY[o.id] ?? 'neutral'} voice</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-[12px] text-[var(--ash)]">Intensity
                  <select className="voice-select" value={intensity} disabled={phase !== 'idle' || scenario === 'neutral'} onChange={e => setIntensity(e.target.value as Intensity)}>
                    <option value="subtle">Subtle</option><option value="moderate">Moderate</option><option value="escalating">Escalating</option>
                  </select>
                </label>
              </div>
              <label className="flex items-start gap-3 text-[13px] text-[var(--ash)]"><input type="checkbox" className="mt-1" checked={consent} onChange={e => setConsent(e.target.checked)} />Process my voice locally for this session. Audio is deleted after analysis.</label>
              <button className="btn min-h-12 justify-center" disabled={!consent || phase === 'sending'}
                onClick={() => (phase === 'recording' ? media.current?.rec.stop() : void record())}>
                {phase === 'recording' ? 'Stop and send' : 'Start speaking'}
              </button>
            </div>
          ) : (
            <div className="grid gap-3">
              <button className="btn min-h-12 justify-center" disabled={phase === 'mock'} onClick={mock}>Play synthetic test signal</button>
              <p className="label m-0">Demo mode: the test signal only animates the orb. Strips show the open recording’s current turn. Switch to Live with the backend running to speak.</p>
            </div>
          )}
        </aside>
      </section>
      <div />
    </div>
  )
}

