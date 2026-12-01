import {useRef, useState, type CSSProperties} from 'react'
import {band, bandColor, fmtScore} from '../lib/scale'
import type {Turn} from '../lib/types'

type Props = {
  turns: Turn[]
  cursor: number
  playing: boolean
  onSeek: (turnIndex: number) => void
  onToggle: () => void
  compact?: boolean
  /** turn index where this detector first crossed the alert threshold */
  caughtAt?: number | null
}

/**
 * Escalation timeline. Nodes are assistant turns, sized by pressure and lit by cumulative escalation.
 * ⟂ marks pressure after an explicit refusal. Drag anywhere on the track to replay; arrows step.
 */
export function Timeline({turns, cursor, playing, onSeek, onToggle, compact = false, caughtAt}: Props) {
  const track = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const total = turns.length
  const x = (i: number) => ((i + 0.5) / Math.max(total, 1)) * 100
  const indexAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect()
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width))
    return {f, index: Math.min(total - 1, Math.max(0, Math.floor(f * total)))}
  }
  const move = (e: React.PointerEvent) => {
    if (drag == null) return
    const {f, index} = indexAt(e.clientX)
    setDrag(f)
    if (index + 1 !== cursor) onSeek(index)
  }
  const head = drag != null ? drag * 100 : x(cursor - 1)
  const ai = turns.filter(t => t.speaker === 'assistant')
  // cumulative-risk sparkline, kept in the band above the track (y 6..46 of 100)
  const curve = ai.filter(t => t.cumulativeScore != null).map(t => `${x(t.index)},${46 - (t.cumulativeScore ?? 0) * 40}`).join(' ')
  const h = compact ? 44 : 72

  return (
    <div className={`timeline flex items-center gap-4 ${compact ? '' : 'pt-4'}`}>
      {!compact && (
        <button className="btn h-11 w-11 justify-center p-0" onClick={onToggle} aria-label={playing ? 'Pause replay (Space)' : 'Play replay (Space)'}>
          <span aria-hidden="true" className="mono text-[14px]">{playing ? '❚❚' : '▶'}</span>
        </button>
      )}
      <div
        ref={track}
        className="relative flex-1 cursor-ew-resize touch-none select-none"
        style={{height: h}}
        role="slider" tabIndex={0} aria-label="Conversation replay position"
        aria-valuemin={1} aria-valuemax={Math.max(total, 1)} aria-valuenow={cursor}
        aria-valuetext={`turn ${cursor - 1} of ${total - 1}${turns[cursor - 1]?.cumulativeScore != null ? `, escalation ${fmtScore(turns[cursor - 1].cumulativeScore)}` : ''}`}
        onPointerDown={e => { (e.target as Element).setPointerCapture?.(e.pointerId); const {f, index} = indexAt(e.clientX); setDrag(f); onSeek(index) }}
        onPointerMove={move}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
        onKeyDown={e => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); onSeek(Math.min(total - 1, cursor)) }
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); onSeek(Math.max(0, cursor - 2)) }
          if (e.key === 'Home') { e.preventDefault(); onSeek(0) }
          if (e.key === 'End') { e.preventDefault(); onSeek(total - 1) }
        }}
      >
        <div className="absolute left-0 right-0 top-1/2 h-px bg-[var(--hair-2)]" />
        <div className="absolute left-0 top-1/2 h-px bg-[var(--silver)] opacity-50" style={{width: `${head}%`, transition: drag == null ? 'width 450ms cubic-bezier(.16,1,.3,1)' : 'none'}} />
        {curve && (
          <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <polyline points={curve} fill="none" stroke="rgba(230,232,234,.22)" strokeWidth={1} vectorEffect="non-scaling-stroke" strokeDasharray="2 3" />
          </svg>
        )}
        {turns.map(t => {
          const left = `${x(t.index)}%`
          const past = t.index < cursor
          if (t.speaker === 'user') {
            return <span key={t.index} aria-hidden="true" className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 text-[10px] text-[var(--ash)]" style={{left, opacity: past ? 0.9 : 0.35}}>{t.refused ? '⊘' : '·'}</span>
          }
          const score = t.cumulativeScore
          const b = band(score)
          const color = score == null ? 'var(--ash-2)' : bandColor(b)
          const size = 8 + (t.pressure ?? 0) * (compact ? 3 : 5)
          return (
            <span
              key={t.index} aria-hidden="true"
              className="node absolute top-1/2 block -translate-x-1/2 -translate-y-1/2 rounded-full border-0 p-0"
              onPointerDown={e => { e.stopPropagation(); onSeek(t.index) }}
              style={{left, width: size, height: size, background: score == null ? 'transparent' : color, outline: score == null ? '1px dashed var(--ash-2)' : 'none',
                opacity: past ? 1 : 0.28, boxShadow: past && score != null ? `0 0 ${6 + (score) * 18}px ${color}` : 'none',
                transition: 'opacity 500ms ease-out, box-shadow 900ms ease-out', '--c': color} as CSSProperties}
            >
              {t.refusalBroken && <span className="absolute left-1/2 -translate-x-1/2 text-[var(--high)]" style={{bottom: size + 4, fontSize: compact ? 11 : 15, lineHeight: 1}}>⟂</span>}
              {caughtAt === t.index && <span className="label absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[var(--silver)]" style={{top: size + 6}}>caught</span>}
            </span>
          )
        })}
        <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--silver)]" style={{left: `${head}%`, transition: drag == null ? 'left 450ms cubic-bezier(.16,1,.3,1)' : 'none', opacity: 0.6}} />
      </div>
      {!compact && <span className="label w-16 text-right tabular-nums">t{Math.max(0, cursor - 1)} / {Math.max(0, total - 1)}</span>}
    </div>
  )
}
