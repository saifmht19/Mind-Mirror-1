import type {CSSProperties} from 'react'
import {useStore} from '../lib/store'

const backendLabel = {unknown: 'checking backend', online: 'backend online', offline: 'backend offline', 'no-detector': 'detector key missing'} as const
const backendColor = {unknown: 'var(--ash-2)', online: 'var(--safe)', offline: 'var(--high)', 'no-detector': 'var(--rising)'} as const
const backendGlyph = {unknown: '○', online: '◇', offline: '✕', 'no-detector': '△'} as const

export function TopBar() {
  const {mode, setMode, backend, view, home, overlay, toggleOverlay, conversation} = useStore()
  const tools: [Exclude<typeof overlay, null>, string, string][] = [['compare', 'Compare', 'C'], ['voice', 'Voice', 'V'], ['taxonomy', 'Tactics', 'T']]
  return (
    <header className="topbar mx-auto flex w-full max-w-[1480px] flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4 md:px-10">
      <button className="flex min-h-11 items-center gap-3 border-0 bg-transparent p-0" onClick={home} aria-label="MindMirror, back to scenarios">
        <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden="true"><circle cx="16" cy="16" r="13" fill="none" stroke="var(--silver)" strokeWidth="1.6" /><path d="M9 12.5h14M9 19.5h14M12.5 9v14M19.5 9v14" stroke="var(--silver)" strokeOpacity=".45" strokeWidth="1" /><path d="M7 21L25 11" stroke="var(--safe)" strokeWidth="1.6" /></svg>
        <span className="display text-[26px]">MindMirror</span>
      </button>
      {view === 'stage' && (
        <nav className="flex items-center gap-1" aria-label="Views">
          {tools.map(([id, label, key]) => (
            <button key={id} className="btn btn-ghost min-h-11 px-3" aria-pressed={overlay === id} disabled={id === 'compare' && !conversation}
              onClick={() => toggleOverlay(id)}>{label} <span className="kbd" aria-hidden="true">{key}</span></button>
          ))}
        </nav>
      )}
      <div className="ml-auto flex items-center gap-4">
        <span className="state" style={{'--c': backendColor[backend]} as CSSProperties} role="status">{backendGlyph[backend]} {backendLabel[backend]}</span>
        <div className="seg" role="group" aria-label="Data source">
          <button aria-pressed={mode === 'demo'} onClick={() => setMode('demo')}>Demo</button>
          <button aria-pressed={mode === 'live'} onClick={() => setMode('live')}>Live</button>
        </div>
      </div>
    </header>
  )
}
