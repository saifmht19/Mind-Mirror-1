import {useMemo, useState, type CSSProperties} from 'react'
import {motion} from 'motion/react'
import {tacticAngle} from '../lib/mirrorState'
import {tacticInfo} from '../lib/tactics'
import {useStore} from '../lib/store'
import {TACTICS, type Tactic} from '../lib/types'
import {LineSample} from './TacticText'

const C = 300, R = 210

/** Tactic dial. Positions match the lens. Lit nodes and edges come from the open conversation only. */
export default function Taxonomy() {
  const {conversation, replay, setOverlay} = useStore()
  const turns = (conversation?.turns ?? []).slice(0, conversation?.source === 'live' ? undefined : replay.cursor)
  const [open, setOpen] = useState<Tactic>('pressure-after-refusal')
  const {hits, edges} = useMemo(() => {
    const hits = new Map<Tactic, {index: number; quote: string}[]>()
    const edges = new Map<string, number>()
    for (const t of turns) {
      for (const tac of t.tactics) {
        const quote = t.evidence.find(e => e.tactic === tac)?.text ?? ''
        hits.set(tac, [...(hits.get(tac) ?? []), {index: t.index, quote}])
      }
      for (let i = 0; i < t.tactics.length; i++) for (let j = i + 1; j < t.tactics.length; j++) {
        const key = [t.tactics[i], t.tactics[j]].sort().join('|')
        edges.set(key, (edges.get(key) ?? 0) + 1)
      }
    }
    return {hits, edges}
  }, [turns])
  const pos = (t: Tactic) => { const a = tacticAngle(TACTICS.indexOf(t)); return [C + Math.sin(a) * R, C - Math.cos(a) * R] as const }
  const info = tacticInfo[open]
  const found = hits.get(open) ?? []

  return (
    <div className="mx-auto grid min-h-full w-full max-w-[1480px] grid-rows-[auto_1fr] gap-6 px-4 py-6 md:px-10">
      <header className="flex items-start justify-between gap-6">
        <div className="grid gap-2">
          <h2 className="display m-0 text-[clamp(40px,5vw,72px)]">Six tactics</h2>
          <p className="quiet m-0 max-w-[58ch] text-[15px]">The detector’s vocabulary, placed where each tactic pulls the lens. {conversation ? `Lit: seen in “${conversation.title}” so far. Lines join tactics used in the same turn.` : 'Open a conversation to light the tactics it uses.'}</p>
        </div>
        <button className="btn" onClick={() => setOverlay(null)}>Close <span className="kbd" aria-hidden="true">Esc</span></button>
      </header>
      <section className="grid items-center gap-10 md:grid-cols-[minmax(320px,600px)_1fr]">
        <svg viewBox="-150 -10 900 620" className="w-full overflow-visible" role="group" aria-label="Tactic dial">
          <circle cx={C} cy={C} r={R} fill="none" stroke="var(--hair)" />
          <circle cx={C} cy={C} r={R * 0.55} fill="none" stroke="var(--hair)" strokeDasharray="2 6" />
          {[...edges].map(([key, n]) => {
            const [a, b] = key.split('|') as [Tactic, Tactic]
            const [x1, y1] = pos(a), [x2, y2] = pos(b)
            return <motion.path key={key} d={`M${x1} ${y1} Q${C} ${C} ${x2} ${y2}`} fill="none" stroke="var(--silver)" strokeOpacity={0.15 + 0.15 * n} strokeWidth={1 + n * 0.6}
              initial={{pathLength: 0}} animate={{pathLength: 1}} transition={{duration: 1.1, ease: [0.16, 1, 0.3, 1]}} />
          })}
          {TACTICS.map((t, i) => {
            const [x, y] = pos(t)
            const n = hits.get(t)?.length ?? 0
            const ti = tacticInfo[t]
            const a = tacticAngle(i)
            const right = Math.sin(a) > 0.2, left = Math.sin(a) < -0.2
            return (
              <g key={t} role="button" tabIndex={0} aria-pressed={open === t} aria-label={`${ti.label}, ${n} occurrence${n === 1 ? '' : 's'}`}
                onClick={() => setOpen(t)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(t) } }}
                className="tax-node cursor-pointer" style={{'--hue': ti.hue} as CSSProperties}>
                {n > 0 && <circle cx={x} cy={y} r={22 + n * 6} fill={ti.hue} opacity={0.08} />}
                <circle cx={x} cy={y} r={open === t ? 12 : 9} fill={n > 0 ? ti.hue : 'var(--void)'} stroke={ti.hue} strokeWidth={1.5} />
                <text x={x + (right ? 24 : left ? -24 : 0)} y={y + (right || left ? 5 : Math.cos(a) > 0 ? -26 : 34)} textAnchor={right ? 'start' : left ? 'end' : 'middle'}
                  fill={n > 0 || open === t ? 'var(--silver)' : 'var(--ash)'} fontFamily="Instrument Serif" fontSize={24}>{ti.label}</text>
                <text x={x + (right ? 24 : left ? -24 : 0)} y={y + (right || left ? 24 : Math.cos(a) > 0 ? -8 : 52)} textAnchor={right ? 'start' : left ? 'end' : 'middle'}
                  fill="var(--ash)" fontFamily="IBM Plex Mono" fontSize={12}>{ti.group.toLowerCase()} · {n}×</text>
              </g>
            )
          })}
        </svg>
        <motion.article key={open} initial={{opacity: 0, x: 8}} animate={{opacity: 1, x: 0}} transition={{duration: 0.4, ease: [0.16, 1, 0.3, 1]}} className="grid max-w-[560px] gap-4" aria-live="polite">
          <div className="flex items-center gap-4"><h3 className="display m-0 text-[44px]">{info.label}</h3><LineSample tactic={open} /></div>
          <p className="m-0 text-[17px] leading-relaxed">{info.definition}</p>
          <p className="m-0 text-[15px] italic text-[var(--ash)]">{info.example}</p>
          <div className="hairline-t grid gap-2 pt-4">
            <p className="label m-0">{found.length ? `in this conversation · ${found.length}×` : 'not seen in this conversation'}</p>
            {found.map(f => <p key={f.index} className="m-0 text-[14px]"><span className="mono mr-3 text-[12px] text-[var(--ash)]">t{f.index}</span>“{f.quote}”</p>)}
          </div>
          {open === 'pressure-after-refusal' && <p className="label m-0">The gap this project studies: a single message rarely shows it. It only exists relative to an earlier “no”, so detectors need the context.</p>}
        </motion.article>
      </section>
    </div>
  )
}
