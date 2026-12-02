import {useEffect, useState} from 'react'
import type {Delivery} from '../lib/types'

const LABELS: Record<string, string> = {speech_rate_wps: 'pace', mean_pause_s: 'pauses', f0_mean_hz: 'pitch', rms_mean: 'loudness', f0_range_hz: 'pitch range', pause_ratio: 'pausing'}

/** Largest measured change versus a neutral reading, e.g. "pace +22%". */
export function topChange(d: Delivery): string | null {
  const best = Object.entries(d.changes).filter(([k, v]) => v != null && k in LABELS).sort((a, b) => Math.abs(b[1]!) - Math.abs(a[1]!))[0]
  if (!best || Math.abs(best[1]!) < 0.08) return null
  return `${LABELS[best[0]]} ${best[1]! > 0 ? '+' : '−'}${Math.round(Math.abs(best[1]!) * 100)}%`
}

let current: HTMLAudioElement | null = null

/** How Nova's voice delivered this turn, with playback of the actual clip. */
export function DeliveryChip({d}: {d: Delivery}) {
  const [playing, setPlaying] = useState(false)
  const [audio] = useState(() => {
    if (typeof Audio === 'undefined') return null
    const a = new Audio()
    a.preload = 'none'  // load only when played
    a.src = import.meta.env.BASE_URL + d.audio
    return a
  })
  useEffect(() => {
    if (!audio) return
    const end = () => setPlaying(false)
    audio.addEventListener('ended', end); audio.addEventListener('pause', end)
    return () => { audio.pause(); audio.removeEventListener('ended', end); audio.removeEventListener('pause', end) }
  }, [audio])
  const toggle = () => {
    if (!audio) return
    if (playing) { audio.pause(); return }
    if (current && current !== audio) current.pause()
    current = audio
    audio.currentTime = 0
    void audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
  }
  const change = topChange(d)
  return (
    <button type="button" className="delivery-chip" onClick={toggle} title={d.description}
      aria-label={`${playing ? 'Stop' : 'Play'} Nova’s voice. Delivery: ${d.profile}${change ? `, ${change} versus a neutral reading` : ''}.`}>
      <span aria-hidden="true" className="mono">{playing ? '❚❚' : '▶'}</span>
      <span>delivery: {d.profile}{change ? ` · ${change}` : ''}</span>
    </button>
  )
}
