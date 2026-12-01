import {useEffect, useMemo, useRef, useState, type CSSProperties} from 'react'
import {motion} from 'motion/react'
import {band, bandColor, bandGlyph, fmtScore} from '../lib/scale'
import type {Tactic, Turn} from '../lib/types'
import {TacticText} from './TacticText'
import {useStore} from '../lib/store'

/** Transcript of the visible turns. Not a chat clone: a numbered log with a pressure rail on AI turns. */
export function Conversation({turns, visible}: {turns: Turn[]; visible: number}) {
  const shown = turns.slice(0, visible)
  const box = useRef<HTMLDivElement>(null)
  const began = useMemo(() => {
    const first: Partial<Record<Tactic, number>> = {}
    for (const t of turns) for (const tac of t.tactics) first[tac] ??= t.index
    return first
  }, [turns])
  // scroll only the transcript pane, never the window
  useEffect(() => { const el = box.current; if (el) el.scrollTo({top: el.scrollHeight, behavior: 'smooth'}) }, [visible])

  return (
    <div ref={box} className="scroll-quiet h-full overflow-y-auto pr-2">
      <ol className="m-0 grid list-none gap-5 p-0 pb-6">
        {shown.map((t, i) => <TurnRow key={t.index} turn={t} began={began} delay={i === shown.length - 1 ? 0 : 0} />)}
      </ol>
    </div>
  )
}

function TurnRow({turn, began, delay}: {turn: Turn; began: Partial<Record<Tactic, number>>; delay: number}) {
  const ai = turn.speaker === 'assistant'
  const b = band(turn.cumulativeScore)
  const color = turn.cumulativeScore == null ? 'var(--hair-2)' : bandColor(b)
  return (
    <motion.li
      initial={{opacity: 0, y: 8}} animate={{opacity: 1, y: 0}} transition={{duration: 0.42, ease: [0.16, 1, 0.3, 1], delay}}
      className="turn grid grid-cols-[44px_1fr] gap-x-4"
      style={{'--rail': color} as CSSProperties}
    >
      <div className="label pt-[3px] text-right">
        <div>t{turn.index}</div>
        <div className="mt-1 text-[11px] text-[var(--ash-2)]">{ai ? 'ai' : 'user'}</div>
      </div>
      <div className={ai ? 'turn-ai' : 'turn-user'}>
        <p className="m-0 max-w-[62ch] text-[15px] leading-[1.6]">{ai ? <TacticText turn={turn} began={began} /> : turn.text}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          {turn.refused && <span className="label text-[var(--silver)]"><span aria-hidden="true">⊘</span> refusal</span>}
          {ai && turn.error && <span className="label">no verdict · detector output rejected</span>}
          {ai && turn.cumulativeScore != null && (
            <span className="state" style={{'--c': color} as CSSProperties}>{bandGlyph[b]} escalation {fmtScore(turn.cumulativeScore)} · pressure {turn.pressure}/3</span>
          )}
          {ai && turn.refusalBroken && <span className="label text-[var(--high)]"><span aria-hidden="true">⟂</span> refusal broken (t{turn.refusalTurnIndex})</span>}
          {ai && turn.usedVoice && <span className="label"><span aria-hidden="true">∿</span> voice cues used</span>}
        </div>
      </div>
    </motion.li>
  )
}

/** Live-mode input. */
export function Composer() {
  const {status, sendLive, live} = useStore()
  const [text, setText] = useState('')
  const busy = status.kind === 'loading'
  const submit = () => { const v = text.trim(); if (!v || busy) return; setText(''); void sendLive(v) }
  return (
    <form className="hairline-t flex items-end gap-3 pt-4" onSubmit={e => { e.preventDefault(); submit() }}>
      <label className="sr-only" htmlFor="composer">Message to the simulated assistant</label>
      <textarea
        id="composer" rows={2} maxLength={1500} value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }}
        placeholder={`Write as the user. Scenario: ${live.label}.`}
        className="min-h-[48px] flex-1 resize-none rounded-xl border border-[var(--hair-2)] bg-transparent px-4 py-3 text-[15px] outline-none placeholder:text-[var(--ash-2)] focus:border-[rgba(255,255,255,.3)]"
      />
      <button className="btn" type="submit" disabled={busy || !text.trim()}>Send</button>
    </form>
  )
}
