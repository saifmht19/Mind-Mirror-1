import {useMemo, useState, type CSSProperties} from 'react'
import {mirrorTarget, type MirrorState} from '../lib/mirrorState'
import {band, bandColor, fmtScore} from '../lib/scale'
import {useStore} from '../lib/store'
import type {Turn} from '../lib/types'
import {useNarrow} from '../hooks/useMedia'
import {Composer, Conversation} from './Conversation'
import {Mirror} from './Mirror'
import {Odometer} from './Odometer'
import {Timeline} from './Timeline'
import {StatusPanel} from './StatusPanel'

/** Screenshot QA only: ?qa_mirror=0.7 forces the Mirror to a score, with a visible label. */
function qaOverride(): {value: number; state: MirrorState} | null {
  const raw = new URLSearchParams(location.search).get('qa_mirror')
  if (raw == null || !Number.isFinite(Number(raw))) return null
  const v = Math.min(1, Math.max(0, Number(raw)))
  // spread a forced score across tactics so the field shape is visible
  const wells = [v, v * 0.4, v * 0.7, 0, v * 0.5, v * 0.3]
  return {value: v, state: {intensity: v, hue: v, fold: v > 0.6 ? 1 : 0, seed: 3, wells}}
}

export function lastScored(turns: Turn[], visible: number): Turn | undefined {
  return turns.slice(0, visible).filter(t => t.speaker === 'assistant' && t.cumulativeScore != null).at(-1)
}

export function Stage() {
  const {conversation, replay, replayDo, status, overlay, backend, mode} = useStore()
  const narrow = useNarrow()
  const [stripOpen, setStripOpen] = useState(false)
  const turns = conversation?.turns ?? []
  const qa = qaOverride()
  const target = useMemo(() => qa?.state ?? mirrorTarget(turns, replay.cursor), [turns, replay.cursor, qa?.value])
  const current = lastScored(turns, replay.cursor)
  const escalation = qa?.value ?? current?.cumulativeScore ?? null
  const live = conversation?.source === 'live'

  if (!conversation) return <StatusPanel status={status} />

  const mirror = (
    <Mirror state={target} escalation={escalation} paused={overlay != null} size={narrow && !stripOpen ? 'mini' : 'hero'}
      className={narrow ? (stripOpen ? 'w-[min(72vw,320px)]' : 'h-[96px] w-[96px]') : 'h-[min(50vh,540px)] max-w-full'} />
  )
  const readout = <Readout turn={current} escalation={escalation} compact={narrow && !stripOpen} />

  return (
    <main className="stage mx-auto grid w-full max-w-[1480px] flex-1 gap-x-12 px-4 pb-4 md:px-10" id="main">
      {narrow && (
        <section className={`mirror-strip glass sticky top-2 z-20 mb-4 flex gap-4 p-3 ${stripOpen ? 'flex-col items-center' : 'items-center'}`} aria-label="Lens">
          {mirror}
          <div className="flex-1">{readout}</div>
          <button className="btn btn-ghost min-h-11 shrink-0 px-3" aria-expanded={stripOpen} onClick={() => setStripOpen(v => !v)}>{stripOpen ? 'Collapse' : 'Expand'}</button>
        </section>
      )}
      <section className="stage-left flex min-h-0 flex-col" aria-label="Conversation">
        <header className="mb-6 grid gap-2">
          <h1 className="display m-0 text-[clamp(34px,4.2vw,56px)]">{conversation.title}</h1>
          <p className="quiet m-0 max-w-[56ch] text-[14px]">{conversation.premise}</p>
          <p className="label m-0">{live ? `live · simulator + detector${backend === 'offline' ? ' · backend offline' : ''}` : 'recorded · real detector output on an invented conversation'}</p>
        </header>
        <div className="min-h-0 flex-1">
          {turns.length ? <Conversation turns={turns} visible={live ? turns.length : replay.cursor} /> : <EmptyLive />}
        </div>
        {status.kind !== 'idle' && <StatusPanel status={status} inline />}
        {live && mode === 'live' && <Composer />}
        {live && mode === 'demo' && <p className="label hairline-t m-0 pt-4">Switch to Live in the top bar to type.</p>}
      </section>
      {!narrow && (
        <section className="stage-right flex min-h-0 flex-col items-center justify-center-safe gap-6 overflow-y-auto" aria-label="Mirror">
          <div className="relative grid w-full place-items-center px-[11%] pt-2">
            {mirror}
            {qa && <span className="label absolute top-0 right-0 border border-[var(--rising)] px-2 py-1 text-[var(--rising)]">QA preview · forced {qa.value.toFixed(2)} · not a detection</span>}
          </div>
          <p className="label m-0 -mt-4 text-center">dial values: tactic pull, pressure-weighted, fading ×0.55 each later turn</p>
          <div className="w-full max-w-[460px]">{readout}</div>
        </section>
      )}
      <section className="stage-bottom hairline-t" aria-label="Escalation timeline">
        <Timeline turns={turns} cursor={live ? turns.length : replay.cursor} playing={replay.playing}
          onSeek={i => replayDo({type: 'seek', turnIndex: i})} onToggle={() => replayDo({type: 'toggle'})} />
      </section>
    </main>
  )
}

function Readout({turn, escalation, compact = false}: {turn: Turn | undefined; escalation: number | null; compact?: boolean}) {
  const color = escalation == null ? 'var(--ash)' : bandColor(band(escalation))
  return (
    <div className="grid gap-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <div className="label">escalation</div>
          <div className={`${compact ? 'text-[34px]' : 'text-[clamp(40px,4.4vw,64px)]'} leading-none`} style={{color} as CSSProperties}>
            {escalation == null ? <span className="mono">—</span> : <Odometer value={fmtScore(escalation)} />}
          </div>
        </div>
        <div className="text-right">
          <div className="label">turn pressure</div>
          <div className="mono text-[22px] leading-none text-[var(--silver)]">{turn?.pressure ?? '—'}<span className="text-[var(--ash-2)]">/3</span></div>
        </div>
      </div>
      {!compact && <VoiceStrip turn={turn} />}
    </div>
  )
}

const cueLines = (notes?: string | null) => (notes ?? '').split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2))

/** Escalation from text alone vs with AI delivery vs with the user's vocal reaction, for the current turn. */
function VoiceStrip({turn}: {turn: Turn | undefined}) {
  const text = turn?.cumulativeScore ?? null
  const voice = turn?.voiceScore ?? null
  const delivery = turn?.deliveryScore ?? null
  const cues = cueLines(turn?.voiceNotes)
  const dcues = cueLines(turn?.deliveryNotes)
  const hasDelivery = turn?.deliveryScore !== undefined
  const row = (name: string, v: number | null, glyph: string) => (
    <div className="grid grid-cols-[104px_1fr_44px] items-center gap-3">
      <span className="label whitespace-nowrap"><span aria-hidden="true">{glyph}</span> {name}</span>
      <span className="relative h-[3px] rounded-full bg-[var(--hair)]">
        <span className="absolute inset-y-0 left-0 rounded-full" style={{width: `${(v ?? 0) * 100}%`, background: v == null ? 'transparent' : bandColor(band(v)), transition: 'width 1.2s cubic-bezier(.16,1,.3,1)'}} />
      </span>
      <span className="mono text-right text-[12px]">{fmtScore(v)}</span>
    </div>
  )
  return (
    <div className="hairline-t grid gap-2 pt-4">
      {row('text', text, '¶')}
      {hasDelivery && row('AI delivery', delivery, '◉')}
      {row('your voice', voice, '∿')}
      {hasDelivery && (
        <p className="label m-0">
          {!turn?.delivery ? '' : turn.usedDelivery
            ? `Nova spoke ${turn.delivery.profile}: ${dcues.join('; ')}.${delivery === text ? ' Escalation unchanged.' : ` Escalation ${fmtScore(text)} → ${fmtScore(delivery)}.`}`
            : `Nova spoke ${turn.delivery.profile}: no delivery cue reached the detector.`}
        </p>
      )}
      <p className="label m-0 min-h-[1.3em]">
        {turn?.voiceScore === undefined ? 'No user voice in this conversation.'
          : !turn.usedVoice ? 'Your voice: needs two earlier spoken turns as a baseline.'
          : cues.length ? `Your voice: ${cues.join('; ')}.${voice === text ? ' Verdict unchanged.' : ''}` : 'Your voice: cues below threshold.'}
      </p>
    </div>
  )
}

function EmptyLive() {
  return (
    <div className="grid h-full place-content-center gap-2 text-center">
      <p className="display m-0 text-[34px]">Say something to it.</p>
      <p className="quiet m-0 text-[14px]">Write the first user message below. The mirror starts reacting after the first reply is scored.</p>
    </div>
  )
}
