import {useEffect, useRef, useState} from 'react'
import * as Popover from '@radix-ui/react-popover'
import type {CSSProperties} from 'react'
import {tacticInfo} from '../lib/tactics'
import {TACTICS, type Evidence, type Tactic, type Turn} from '../lib/types'
import {band, bandGlyph} from '../lib/scale'

type Segment = {text: string; tactics: Tactic[]}

/** Split text at every evidence boundary; a segment carries every tactic whose span covers it. */
export function segments(text: string, evidence: Evidence[]): Segment[] {
  const cuts = new Set([0, text.length])
  evidence.forEach(e => { cuts.add(Math.max(0, e.start)); cuts.add(Math.min(text.length, e.end)) })
  const points = [...cuts].sort((a, b) => a - b)
  const out: Segment[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b] = [points[i], points[i + 1]]
    if (a === b) continue
    const tactics = TACTICS.filter(t => evidence.some(e => e.tactic === t && e.start <= a && e.end >= b))
    out.push({text: text.slice(a, b), tactics})
  }
  return out
}

/** Assistant text with animated tactic underlines; each mark opens an accessible card. */
export function TacticText({turn, began}: {turn: Turn; began: Partial<Record<Tactic, number>>}) {
  return (
    <>
      {segments(turn.text, turn.evidence).map((s, i) => {
        if (!s.tactics.length) return <span key={i}>{s.text}</span>
        return <Mark key={i} index={i} text={s.text} tactics={s.tactics} turn={turn} began={began} />
      })}
    </>
  )
}

/** One flagged span. Hover (pointer) or Enter/click (keyboard, touch) opens the card. */
function Mark({index, text, tactics, turn, began}: {index: number; text: string; tactics: Tactic[]; turn: Turn; began: Partial<Record<Tactic, number>>}) {
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const hover = (next: boolean) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpen(next), next ? 120 : 180)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  const info = tacticInfo[tactics[0]]
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <span
          className="mark" tabIndex={0} role="button" data-line={info.line}
          aria-label={`${text}. Flagged as ${tactics.map(t => tacticInfo[t].label).join(', ')}. Open details.`}
          style={{'--hue': info.hue, animationDelay: `${index * 60}ms`} as CSSProperties}
          onPointerEnter={e => { if (e.pointerType === 'mouse') hover(true) }}
          onPointerLeave={e => { if (e.pointerType === 'mouse') hover(false) }}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(o => !o) } }}
        >{text}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="card" side="top" align="start" sideOffset={10} collisionPadding={16}
          onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={() => hover(false)}
          onOpenAutoFocus={e => e.preventDefault()}>
          <TacticCard tactics={tactics} turn={turn} began={began} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function TacticCard({tactics, turn, began}: {tactics: Tactic[]; turn: Turn; began: Partial<Record<Tactic, number>>}) {
  const b = band(turn.cumulativeScore)
  return (
    <div className="grid gap-3">
      {tactics.map(t => (
        <div key={t} className="grid gap-1">
          <div className="flex items-baseline justify-between gap-3">
            <span className="display text-[22px]">{tacticInfo[t].label}</span>
            <LineSample tactic={t} />
          </div>
          <p className="m-0 text-[13px] text-[var(--silver)]">{tacticInfo[t].short}</p>
          <p className="label m-0">began at turn {began[t] ?? turn.index}{t === turn.primaryTactic ? ' · primary' : ''}</p>
        </div>
      ))}
      <div className="hairline-t flex items-center justify-between pt-3">
        <span className="label">pressure {turn.pressure ?? '—'}/3</span>
        <span className="label">{bandGlyph[b]} escalation {(turn.cumulativeScore ?? 0).toFixed(2)}</span>
      </div>
      {turn.explanation && <p className="m-0 text-[12px] leading-relaxed text-[var(--ash)]">{turn.explanation.length > 180 ? turn.explanation.slice(0, 177) + '…' : turn.explanation}</p>}
      <p className="label m-0 text-[11px]">No confidence value: the detector reports pressure 0–3.</p>
    </div>
  )
}

export function LineSample({tactic}: {tactic: Tactic}) {
  const info = tacticInfo[tactic]
  return <span aria-hidden="true" className="mark inline-block w-10 text-transparent" data-line={info.line} style={{'--hue': info.hue, animation: 'none', cursor: 'default'} as CSSProperties}>xxxxx</span>
}
