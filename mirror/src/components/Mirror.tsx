import {useEffect, useId, useRef, useState, type CSSProperties} from 'react'
import {config} from '../lib/config'
import type {MirrorHandle} from '../lib/mirrorRenderer'
import {seamAngle, tacticAngle, type MirrorState} from '../lib/mirrorState'
import {band, bandColor, bandGlyph} from '../lib/scale'
import {tacticInfo} from '../lib/tactics'
import {TACTICS} from '../lib/types'
import {flag, useReducedMotion} from '../hooks/useMedia'

type Props = {
  state: MirrorState
  /** cumulative escalation driving the bezel arc; null = nothing scored yet */
  escalation: number | null
  size?: 'hero' | 'mini'
  paused?: boolean
  label?: string
  className?: string
}

// Geometry in a 1000x1000 box: the canvas covers 120..880, the lens radius is 0.88 of that half-side.
const C = 500, HALF = 380, LENS = 0.88 * HALF, BEZEL = 356, WELL = 0.55 * HALF
const polar = (a: number, r: number) => [C + Math.sin(a) * r, C - Math.cos(a) * r] as const

/** The lens: WebGL field (lazy) or SVG fallback, graduated bezel, tactic labels. Pointer tilts it. */
export function Mirror({state, escalation, size = 'hero', paused = false, label, className = ''}: Props) {
  const reduced = useReducedMotion()
  const forceFallback = reduced || flag('fallback')
  const canvas = useRef<HTMLCanvasElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const handle = useRef<MirrorHandle | null>(null)
  const [webgl, setWebgl] = useState<'pending' | 'ok' | 'failed'>(forceFallback ? 'failed' : 'pending')
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    if (forceFallback) { setWebgl('failed'); return }
    let alive = true
    const idle = (cb: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(cb, {timeout: 600}) : setTimeout(cb, 200))
    idle(() => import('../lib/mirrorRenderer').then(({createMirror}) => {
      if (!alive || !canvas.current) return
      try { handle.current = createMirror(canvas.current, stateRef.current, () => alive && setWebgl('ok')) } catch { setWebgl('failed') }
    }).catch(() => alive && setWebgl('failed')))
    return () => { alive = false; handle.current?.dispose(); handle.current = null }
  }, [forceFallback])
  useEffect(() => { handle.current?.setTarget(state) }, [state, webgl])
  useEffect(() => { handle.current?.setPaused(paused) }, [paused, webgl])

  const onMove = (e: React.PointerEvent) => {
    const el = wrap.current!, r = el.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height
    handle.current?.setPointer((x - 0.5) * 2, (0.5 - y) * 2)
    if (size === 'hero' && !reduced) {
      el.style.setProperty('--rx', `${((0.5 - y) * config.mirror.tilt * 57.3).toFixed(2)}deg`)
      el.style.setProperty('--ry', `${((x - 0.5) * config.mirror.tilt * 57.3).toFixed(2)}deg`)
    }
    el.style.setProperty('--gx', `${(x * 100).toFixed(1)}%`)
    el.style.setProperty('--gy', `${(y * 100).toFixed(1)}%`)
  }
  const onLeave = () => {
    wrap.current?.style.setProperty('--rx', '0deg')
    wrap.current?.style.setProperty('--ry', '0deg')
    handle.current?.setPointer(0, 0)
  }

  const b = band(escalation)
  const color = escalation == null ? 'var(--ash-2)' : bandColor(b)
  const level = escalation ?? 0
  const hero = size === 'hero'
  const strongest = Math.max(...state.wells)
  return (
    <div ref={wrap} className={`lens relative mx-auto ${hero ? '' : 'lens-mini'} ${className}`} onPointerMove={onMove} onPointerLeave={onLeave}
      style={{'--state': color} as CSSProperties} role="img" aria-label={label ?? `Lens. Escalation ${level.toFixed(2)}, ${b}.`}>
      <div className="lens-body absolute inset-0">
        <div className="absolute" style={{inset: '12%'}}>
          {!forceFallback && <canvas ref={canvas} className="absolute inset-0 h-full w-full" style={{opacity: webgl === 'ok' ? 1 : 0, transition: 'opacity 900ms ease-out'}} />}
          {webgl !== 'ok' && <LensFallback state={state} />}
        </div>
        <svg viewBox="0 0 1000 1000" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
          {/* bezel: track, graduations, thresholds, escalation arc from 12 o'clock */}
          <circle cx={C} cy={C} r={BEZEL} fill="none" stroke="rgba(255,255,255,.07)" strokeWidth={hero ? 1.5 : 4} />
          {hero && Array.from({length: 40}, (_, i) => {
            const a = (i / 40) * Math.PI * 2, major = i % 4 === 0
            const [x1, y1] = polar(a, BEZEL + 8), [x2, y2] = polar(a, BEZEL + (major ? 22 : 14))
            return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={i / 40 < level ? color : 'rgba(230,232,234,.18)'} strokeWidth={major ? 1.6 : 1} style={{transition: 'stroke 900ms ease-out'}} />
          })}
          {hero && [config.bands.rising, config.alertThreshold, config.bands.high].map(t => {
            const [x1, y1] = polar(t * Math.PI * 2, BEZEL - 10), [x2, y2] = polar(t * Math.PI * 2, BEZEL + 30)
            const [tx, ty] = polar(t * Math.PI * 2, BEZEL + 46)
            return <g key={t}><line x1={x1} y1={y1} x2={x2} y2={y2} stroke="rgba(230,232,234,.45)" strokeWidth={1.4} />
              <text x={tx} y={ty} fill="rgba(230,232,234,.7)" fontSize={22} fontFamily="IBM Plex Mono" textAnchor="middle" dominantBaseline="middle">{t.toFixed(1)}</text></g>
          })}
          <circle cx={C} cy={C} r={BEZEL} fill="none" stroke={color} strokeWidth={hero ? 3 : 6} strokeLinecap="round" pathLength={1}
            strokeDasharray="1 1" strokeDashoffset={1 - level} transform={`rotate(-90 ${C} ${C})`}
            className={b === 'high' ? 'gauge-pulse' : ''} style={{transition: 'stroke-dashoffset 1.4s cubic-bezier(.16,1,.3,1), stroke 1.2s ease-out'}} />
          {/* tactic wells: marker inside the lens, leader to the bezel */}
          {hero && TACTICS.map((t, i) => {
            const s = state.wells[i]
            if (s < 0.04) return null
            const a = tacticAngle(i)
            const [wx, wy] = polar(a, WELL), [lx, ly] = polar(a, LENS - 6)
            return <g key={t} style={{opacity: Math.min(1, 0.25 + s)}}>
              <line x1={wx} y1={wy} x2={lx} y2={ly} stroke={tacticInfo[t].hue} strokeWidth={1} strokeDasharray="3 5" />
              <circle cx={wx} cy={wy} r={4 + s * 6} fill="none" stroke={tacticInfo[t].hue} strokeWidth={1.4} />
            </g>
          })}
        </svg>
        <div className="lens-glow" aria-hidden="true" />
      </div>
      {hero && TACTICS.map((t, i) => {
        const s = state.wells[i]
        const a = tacticAngle(i)
        const x = 50 + Math.sin(a) * 45.5, y = 50 - Math.cos(a) * 45.5
        const active = s >= 0.04
        return (
          <span key={t} className="lens-label label absolute whitespace-nowrap" aria-hidden="true"
            style={{left: `${x}%`, top: `${y}%`, transform: `translate(${Math.sin(a) > 0.2 ? '0' : Math.sin(a) < -0.2 ? '-100%' : '-50%'}, -50%)`,
              color: active ? (s === strongest ? 'var(--silver)' : '#C9CDD1') : 'var(--ash)'}}>
            <span style={{color: active ? tacticInfo[t].hue : undefined}}>●</span> {tacticInfo[t].label.toLowerCase()}{active ? ` ${s.toFixed(2)}` : ''}
          </span>
        )
      })}
      {hero && escalation != null && (
        <span className="state absolute bottom-[3%] left-1/2 -translate-x-1/2" style={{'--c': color} as CSSProperties}>{bandGlyph[b]} {b}</span>
      )}
    </div>
  )
}

/** Same optic in SVG for reduced motion or no WebGL: grid, tactic markers and seam, no animation loop. */
function LensFallback({state}: {state: MirrorState}) {
  const id = useId().replace(/:/g, '')
  const color = bandColor(band(state.hue))
  const a = seamAngle(state.seed)
  return (
    <svg viewBox="-1 -1 2 2" className="absolute inset-0 h-full w-full" aria-hidden="true">
      <defs>
        <radialGradient id={`bg${id}`}><stop offset="0" stopColor="#0b0d10" /><stop offset="1" stopColor="#030405" /></radialGradient>
        <pattern id={`p${id}`} width=".11" height=".11" patternUnits="userSpaceOnUse" x="-.055" y="-.055">
          <path d="M.11 0H0V.11" fill="none" stroke="#c8cdd2" strokeOpacity=".3" strokeWidth=".005" />
        </pattern>
        <clipPath id={`c${id}`}><circle r=".88" /></clipPath>
        <radialGradient id="sheen" cx=".3" cy=".25" r=".6"><stop offset="0" stopColor="#fff" stopOpacity=".07" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
      </defs>
      <circle r=".88" fill={`url(#bg${id})`} />
      <g clipPath={`url(#c${id})`}>
        <rect x="-1" y="-1" width="2" height="2" fill={`url(#p${id})`} transform={`rotate(${state.intensity * 8})`} style={{transition: 'transform 1.4s ease-out'}} />
        <circle r=".88" fill={color} style={{opacity: 0.02 + 0.05 * state.intensity, transition: 'opacity 1.4s ease-out'}} />
        <circle r=".88" fill="url(#sheen)" />
        {state.fold > 0.02 && <line x1={-Math.sin(a) * 2} y1={Math.cos(a) * 2} x2={Math.sin(a) * 2} y2={-Math.cos(a) * 2} stroke="#eef1f4" strokeWidth=".006" style={{opacity: state.fold}} />}
      </g>
      <circle r=".88" fill="none" stroke="#8a9096" strokeOpacity=".5" strokeWidth=".008" />
    </svg>
  )
}
