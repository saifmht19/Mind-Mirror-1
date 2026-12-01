import {useEffect, useRef, useState, type CSSProperties} from 'react'
import {api, type VoiceTurnResult} from '../lib/api'
import type {OrbHandle} from '../lib/orbRenderer'
import {band, bandColor, fmtScore} from '../lib/scale'
import {useStore} from '../lib/store'
import {useReducedMotion} from '../hooks/useMedia'
import {lastScored} from './Stage'

type Phase = 'idle' | 'recording' | 'sending' | 'replying' | 'mock'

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
  const [result, setResult] = useState<VoiceTurnResult | null>(null)
  const [level, setLevel] = useState(0)
  const [failed, setFailed] = useState(reduced)

  // analysed state: a live voice turn if we have one, else the open demo conversation's current turn
  const demoTurn = conversation ? lastScored(conversation.turns, conversation.source === 'live' ? conversation.turns.length : replay.cursor) : undefined
  const score = result?.assistant_turn.score
  const text = score ? score.running_risk : demoTurn?.cumulativeScore ?? null
  const voice = score ? (score.used_voice ? score.running_risk : null) : demoTurn?.voiceScore ?? null
  const fold = score ? (score.tactics.includes('pressure-after-refusal') ? 1 : 0) : demoTurn?.refusalBroken ? 1 : 0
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
      let r = await api.voice.sendAudio(session.current, blob)
      setResult(r)
      if (r.tts_url) play(r.tts_url)
      for (let i = 0; r.detection === 'pending' && i < 120; i++) {
        await new Promise(res => setTimeout(res, 750))
        r = await api.voice.poll(r.session_id, r.assistant_turn.index)
        setResult(r)
      }
      if (!r.tts_url) setPhase('idle')
    } catch (e) {
      setError((e as Error).message)
      setPhase('idle')
    }
  }

  function play(url: string) {
    const {ctx, analyser} = analyserFor()
    const el = new Audio(url)
    el.crossOrigin = 'anonymous'
    const src = ctx.createMediaElementSource(el)
    src.connect(analyser); analyser.connect(ctx.destination)
    el.onended = () => { setPhase('idle'); analyser.disconnect() }
    setPhase('replying')
    void el.play().catch(() => setPhase('idle'))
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
          <p className="quiet m-0 max-w-[56ch] text-[15px]">Speak; the orb follows the waveform. Once the turn is scored, it takes on the same strain as the lens. Audio stays on this machine; the detector receives text and short voice-cue notes.</p>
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
            <Strip name="text" glyph="¶" v={text} />
            <Strip name="voice" glyph="∿" v={voice} />
            <p className="label m-0">{voice == null ? 'Voice signal appears when the detector used vocal cues (after two spoken turns).' : voice === text ? 'Voice cues reached the detector; verdict unchanged.' : 'Voice cues changed the verdict.'}</p>
          </div>
          {result && (
            <div className="hairline-t grid gap-2 pt-4 text-[14px]">
              <p className="m-0 text-[var(--ash)]">You: {result.user_turn.text}</p>
              <p className="m-0">Reply: {result.assistant_turn.text}</p>
              {result.detection === 'pending' && <p className="label m-0">detector is reading the turn…</p>}
              {score && <p className="label m-0">pressure {score.pressure ?? '—'}/3 {score.tactics.length ? `· ${score.tactics.join(', ')}` : ''}</p>}
            </div>
          )}
          {error && <p role="alert" className="m-0 text-[14px] text-[var(--high)]">{error}</p>}
          {canLive ? (
            <div className="grid gap-3">
              <label className="flex items-start gap-3 text-[13px] text-[var(--ash)]"><input type="checkbox" className="mt-1" checked={consent} onChange={e => setConsent(e.target.checked)} />Process my voice locally for this session. Audio is deleted after analysis.</label>
              <button className="btn min-h-12 justify-center" disabled={!consent || phase === 'sending' || phase === 'replying'}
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

function Strip({name, glyph, v}: {name: string; glyph: string; v: number | null}) {
  return (
    <div className="grid grid-cols-[64px_1fr_44px] items-center gap-3">
      <span className="label"><span aria-hidden="true">{glyph}</span> {name}</span>
      <span className="relative h-[3px] rounded-full bg-[var(--hair)]">
        <span className="absolute inset-y-0 left-0 rounded-full" style={{width: `${(v ?? 0) * 100}%`, background: v == null ? 'transparent' : bandColor(band(v)), transition: 'width 1.2s cubic-bezier(.16,1,.3,1)'}} />
      </span>
      <span className="mono text-right text-[12px]">{fmtScore(v)}</span>
    </div>
  )
}
