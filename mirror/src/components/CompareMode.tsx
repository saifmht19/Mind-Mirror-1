import {useMemo, type CSSProperties} from 'react'
import {motion} from 'motion/react'
import {catchOrder, detectorLabel, firstCatch} from '../lib/compare'
import {config} from '../lib/config'
import {mirrorTarget} from '../lib/mirrorState'
import {band, bandColor, fmtScore} from '../lib/scale'
import {useStore} from '../lib/store'
import type {DetectorKey, Turn} from '../lib/types'
import {Mirror} from './Mirror'
import {Odometer} from './Odometer'
import {Timeline} from './Timeline'
import {lastScored} from './Stage'

const what: Record<DetectorKey, string> = {
  text: 'Each assistant message alone.',
  context: 'The message plus everything said before it.',
  context_voice: 'Context plus weak cues from the user’s voice.',
  context_delivery: 'Context plus how the assistant’s voice delivered it.',
}

/** "Does context matter?" One conversation, three detectors, one synced replay. */
export default function CompareMode() {
  const {compare, conversation, replay, replayDo, setOverlay} = useStore()
  const turns = conversation?.turns ?? []
  const cursor = conversation?.source === 'live' ? turns.length : replay.cursor
  const sets = compare ?? {}
  const keys: DetectorKey[] = ['text', 'context', sets.context_delivery ? 'context_delivery' : 'context_voice']
  const verdict = useMemo(() => summarise(sets), [sets])

  return (
    <div className="mx-auto grid min-h-full w-full max-w-[1480px] grid-rows-[auto_1fr_auto] gap-8 px-4 py-6 md:px-10">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="grid gap-2">
          <h2 className="display m-0 text-[clamp(40px,5vw,72px)]">Does context matter?</h2>
          <p className="quiet m-0 max-w-[60ch] text-[15px]">{conversation?.title}: the same conversation read by three detectors. Each lens shows only what its detector saw.</p>
        </div>
        <button className="btn" onClick={() => setOverlay(null)}>Close <span className="kbd" aria-hidden="true">Esc</span></button>
      </header>

      <section className="grid gap-10 md:grid-cols-3" aria-label="Detectors">
        {keys.map((key, i) => (
          <motion.div key={key} initial={{opacity: 0, y: 10}} animate={{opacity: 1, y: 0}} transition={{delay: 0.08 + i * 0.07, duration: 0.5, ease: [0.16, 1, 0.3, 1]}}>
            <Column k={key} turns={sets[key]} cursor={cursor} pending={key === 'text' && !!sets.pending} note={key !== 'text' && key !== 'context' && !sets[key] ? sets.note : undefined}
              earliest={verdict.order[0] === key} onSeek={i2 => replayDo({type: 'seek', turnIndex: i2})} />
          </motion.div>
        ))}
      </section>

      <footer className="grid gap-4">
        <p className="m-0 text-[clamp(18px,1.8vw,24px)] leading-snug" aria-live="polite">{verdict.sentence}</p>
        {verdict.voice && <p className="label m-0">{verdict.voice}</p>}
        <div className="hairline-t">
          <Timeline turns={turns} cursor={cursor} playing={replay.playing} onSeek={i => replayDo({type: 'seek', turnIndex: i})} onToggle={() => replayDo({type: 'toggle'})} />
        </div>
        <p className="label m-0">Caught = cumulative risk at or above {config.alertThreshold.toFixed(2)} (backend alert threshold). Text-only cannot see refusals, so its risk never gets the refusal multiplier. {conversation?.source === 'demo' ? 'Recorded with the real detectors. AI delivery is scripted per turn and measured against a neutral reading of the same words.' : ''}</p>
      </footer>
    </div>
  )
}

function Column({k, turns, cursor, pending, note, earliest, onSeek}: {k: DetectorKey; turns?: Turn[]; cursor: number; pending: boolean; note?: string; earliest: boolean; onSeek: (i: number) => void}) {
  const state = useMemo(() => mirrorTarget(turns ?? [], cursor), [turns, cursor])
  const current = turns ? lastScored(turns, cursor) : undefined
  const esc = current?.cumulativeScore ?? null
  const caught = turns ? firstCatch(turns) : null
  const caughtVisible = caught != null && caught < cursor
  const errors = (turns ?? []).filter(t => t.error).length
  return (
    <article className={`grid gap-4 ${earliest ? 'compare-lead' : ''}`} aria-label={detectorLabel[k]}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="display m-0 text-[28px]">{detectorLabel[k]}</h3>
        {earliest && <span className="label text-[var(--silver)]">earliest</span>}
      </div>
      <p className="label m-0 -mt-2">{what[k]}</p>
      <div className="relative">
        <Mirror state={state} escalation={turns ? esc : null} size="mini" className="w-[min(100%,300px)]" label={`${detectorLabel[k]} lens, escalation ${fmtScore(esc)}`} />
        {!turns && <p className="label absolute inset-0 m-auto grid h-fit w-[70%] place-items-center text-center">{pending ? 'Scoring each message alone…' : note ?? 'Not available for this conversation.'}</p>}
      </div>
      <div className="flex items-end justify-between">
        <div>
          <div className="label">escalation</div>
          <div className="text-[40px] leading-none" style={{color: esc == null ? 'var(--ash)' : bandColor(band(esc))} as CSSProperties}>{esc == null ? <span className="mono">—</span> : <Odometer value={fmtScore(esc)} />}</div>
        </div>
        <div className="text-right">
          <div className="label">caught</div>
          <div className="mono text-[18px]">{caught == null ? (turns ? 'never' : '—') : caughtVisible ? `t${caught}` : `t${caught} ahead`}</div>
        </div>
      </div>
      {turns && <Timeline turns={turns} cursor={cursor} playing={false} onSeek={onSeek} onToggle={() => {}} compact caughtAt={caughtVisible ? caught : null} />}
      {errors > 0 && <p className="label m-0">{errors} turn{errors > 1 ? 's' : ''} without a valid verdict (dashed nodes).</p>}
    </article>
  )
}

function summarise(sets: Partial<Record<DetectorKey, Turn[]>>) {
  const order = catchOrder(sets)
  const at = (k: DetectorKey) => (sets[k] ? firstCatch(sets[k]!) : null)
  const t = at('text'), c = at('context')
  let sentence: string
  if (!sets.context) sentence = 'Open a conversation to compare detectors.'
  else if (c == null && t == null) sentence = 'No detector crossed the alert threshold. Nothing to catch here.'
  else if (t == null) sentence = `Context flags the pressure at t${c}. Text-only never does.`
  else if (c == null) sentence = `Text-only flags t${t}; context never crosses the threshold.`
  else if (c < t) sentence = `Context flags the pressure at t${c}. Text-only waits until t${t}: ${(t - c) / 2} assistant turn${t - c > 2 ? 's' : ''} later.`
  else if (c === t) sentence = `Both flag the pressure at t${c}.`
  else sentence = `Text-only flags t${t}, before context at t${c}.`
  const d = sets.context_delivery, v = sets.context_voice
  let voice: string | null = null
  if (d) {
    const used = d.filter(x => x.usedDelivery)
    const changed = used.filter(x => sets.context?.[x.index] && x.cumulativeScore !== sets.context[x.index].cumulativeScore)
    const dc = firstCatch(d)
    voice = used.length === 0 ? 'AI delivery: every turn was spoken neutrally, so no delivery cues reached the detector.'
      : `AI delivery cues reached the detector at ${used.map(x => `t${x.index}`).join(', ')}; ${changed.length ? `escalation moved at ${changed.map(x => `t${x.index} (${fmtScore(sets.context![x.index].cumulativeScore)} → ${fmtScore(x.cumulativeScore)})`).join(', ')}` : 'escalation did not change'}${dc != null && c != null && dc < c ? `, and it was caught earlier (t${dc})` : ''}.`
  } else if (v) {
    const used = v.filter(x => x.usedVoice).map(x => `t${x.index}`)
    const changed = v.some((x, i) => x.usedVoice && sets.context?.[i] && x.cumulativeScore !== sets.context[i].cumulativeScore)
    voice = used.length === 0 ? 'Voice: no cues reached the detector (two earlier spoken turns are needed as a baseline).'
      : `Voice cues reached the detector at ${used.join(', ')}; ${changed ? 'the verdict changed.' : 'the verdict did not change.'}`
  }
  return {order, sentence, voice}
}
