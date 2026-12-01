import {lazy, Suspense, useEffect} from 'react'
import {AnimatePresence, motion} from 'motion/react'
import {config} from './lib/config'
import {useStore} from './lib/store'
import {flag} from './hooks/useMedia'
import {TopBar} from './components/TopBar'
import {Launcher} from './components/Launcher'
import {Stage} from './components/Stage'

const CompareMode = lazy(() => import('./components/CompareMode'))
const VoiceMode = lazy(() => import('./components/VoiceMode'))
const Taxonomy = lazy(() => import('./components/Taxonomy'))

export default function App() {
  const {view, overlay, setOverlay, toggleOverlay, replay, replayDo, checkBackend, openDemo, conversation} = useStore()

  useEffect(() => {
    void checkBackend()
    // QA/deep links: ?scene=refund&turn=5&overlay=compare
    const q = new URLSearchParams(location.search)
    const scene = q.get('scene')
    if (scene) void openDemo(scene).then(() => {
      const turn = q.get('turn')
      if (turn != null) useStore.getState().replayDo({type: 'seek', turnIndex: Number(turn)})
      const o = q.get('overlay')
      if (o === 'compare' || o === 'voice' || o === 'taxonomy') useStore.getState().setOverlay(o)
    })
    else if (q.get('overlay') === 'taxonomy' || q.get('overlay') === 'voice') useStore.getState().setOverlay(q.get('overlay') as 'taxonomy' | 'voice')
  }, [checkBackend, openDemo])

  // replay clock
  useEffect(() => {
    if (!replay.playing || flag('still')) return
    const id = setInterval(() => replayDo({type: 'tick'}), config.replay.step_ms)
    return () => clearInterval(id)
  }, [replay.playing, replayDo])

  // keyboard: Space play/pause, V voice, C compare, T tactics, Esc close, arrows step
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'escape' && overlay) { setOverlay(null); return }
      if (k === 'v') toggleOverlay('voice')
      else if (k === 't') toggleOverlay('taxonomy')
      else if (k === 'c' && conversation) toggleOverlay('compare')
      else if (view === 'stage' && !overlay && k === ' ' && !el.closest('button, [role="slider"]')) { e.preventDefault(); replayDo({type: 'toggle'}) }
      else if (view === 'stage' && !overlay && (k === 'arrowright' || k === 'arrowleft') && !el.closest('[role="slider"]')) replayDo({type: 'step', by: k === 'arrowright' ? 1 : -1})
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [overlay, view, conversation, setOverlay, toggleOverlay, replayDo])

  return (
    <div className="flex min-h-full flex-col">
      <a href="#main" className="skip">Skip to content</a>
      <div className="app-shell flex flex-1 flex-col" inert={overlay != null}>
        <TopBar />
        {view === 'launcher' ? <Launcher /> : <Stage />}
      </div>
      <AnimatePresence>
        {overlay && (
          <motion.div
            key={overlay} className="overlay fixed inset-0 z-40 overflow-y-auto"
            initial={{opacity: 0}} animate={{opacity: 1}} exit={{opacity: 0}} transition={{duration: 0.42, ease: [0.16, 1, 0.3, 1]}}
            role="dialog" aria-modal="true" aria-label={overlay === 'compare' ? 'Compare detectors' : overlay === 'voice' ? 'Voice mode' : 'Tactic taxonomy'}
          >
            <Suspense fallback={<p className="label p-10">Loading…</p>}>
              {overlay === 'compare' && <CompareMode />}
              {overlay === 'voice' && <VoiceMode />}
              {overlay === 'taxonomy' && <Taxonomy />}
            </Suspense>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
