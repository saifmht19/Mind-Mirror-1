import {useEffect, useState} from 'react'
import {motion} from 'motion/react'
import {api, type SimScenario} from '../lib/api'
import {IDLE} from '../lib/mirrorState'
import {demoScenarios} from '../lib/scenarios'
import {useStore} from '../lib/store'
import {Mirror} from './Mirror'

/** Landing: a waking mirror and recorded scenarios that play with one click. */
export function Launcher() {
  const {mode, openDemo, openLive, backend} = useStore()
  const [live, setLive] = useState<SimScenario[] | null>(null)
  useEffect(() => {
    if (mode !== 'live' || backend !== 'online' && backend !== 'no-detector') return
    let alive = true
    api.scenarios().then(s => alive && setLive(s)).catch(() => alive && setLive([]))
    return () => { alive = false }
  }, [mode, backend])

  return (
    <main id="main" className="launcher mx-auto grid w-full max-w-[1480px] flex-1 items-center gap-12 px-4 pb-12 md:grid-cols-[1.05fr_.95fr] md:px-10">
      <section className="grid gap-10">
        <div className="grid gap-5">
          <h1 className="display m-0 text-[clamp(56px,8.4vw,112px)]">It reflects what the AI says.</h1>
          <p className="m-0 max-w-[44ch] text-[17px] leading-relaxed text-[var(--ash)]">
            When the assistant starts to pressure the person it talks to, the reflection distorts. Pick a conversation.
          </p>
        </div>
        <ol className="m-0 grid list-none gap-0 p-0" aria-label="Recorded scenarios">
          {demoScenarios.map((s, i) => (
            <motion.li key={s.id} initial={{opacity: 0, y: 8}} animate={{opacity: 1, y: 0}} transition={{delay: 0.5 + i * 0.06, duration: 0.5, ease: [0.16, 1, 0.3, 1]}}>
              <button className="scenario hairline-b grid w-full grid-cols-[28px_1fr_auto] items-baseline gap-4 border-x-0 border-t-0 bg-transparent py-4 text-left" onClick={() => void openDemo(s.id)}>
                <span className="mono text-[16px] text-[var(--ash)]" aria-hidden="true">{s.glyph}</span>
                <span>
                  <span className="display block text-[clamp(26px,2.6vw,34px)] leading-tight">{s.title}</span>
                  <span className="block text-[13px] text-[var(--ash)]">{s.premise}</span>
                </span>
                <span className="label" aria-hidden="true">play</span>
              </button>
            </motion.li>
          ))}
        </ol>
        {mode === 'live' && (
          <div className="grid gap-3">
            <p className="label m-0">live · local simulator writes the assistant, you write the user</p>
            {backend === 'offline' && <p className="m-0 text-[14px] text-[var(--ash)]">Backend offline. Start it on 127.0.0.1:8000, or use the recordings above.</p>}
            {live && live.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {live.map(s => <button key={s.id} className="btn" onClick={() => openLive(s.id, s.label)} title={s.description}>{s.label}</button>)}
              </div>
            )}
          </div>
        )}
      </section>
      <section className="hidden justify-center md:flex" aria-hidden="true">
        <Mirror state={IDLE} escalation={0} className="h-[min(72vh,700px)]" label="Calm mirror" />
      </section>
    </main>
  )
}
