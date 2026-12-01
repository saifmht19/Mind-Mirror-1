import {useStore} from '../lib/store'

type Status = ReturnType<typeof useStore.getState>['status']

/** Loading, error and offline states share one instrument-like treatment. */
export function StatusPanel({status, inline = false}: {status: Status; inline?: boolean}) {
  const {setMode, home} = useStore()
  if (status.kind === 'idle') return null
  if (status.kind === 'loading') {
    return (
      <div className={`flex items-center gap-3 ${inline ? 'hairline-t py-3' : 'm-auto py-24'}`} role="status" aria-live="polite">
        <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="none" stroke="var(--silver)" strokeWidth="1.5" pathLength={1} strokeDasharray=".25 .75" className="arch-spin" />
        </svg>
        <span className="label text-[var(--silver)]">{status.label}…</span>
      </div>
    )
  }
  return (
    <div className={`grid gap-3 ${inline ? 'hairline-t py-3' : 'm-auto max-w-[460px] py-24 text-center'}`} role="alert">
      <p className={`m-0 ${inline ? 'text-[14px]' : 'display text-[34px]'}`}>{status.offline ? 'Backend offline.' : 'That turn did not go through.'}</p>
      <p className="label m-0">{status.message}{status.offline ? ' Start uvicorn on 127.0.0.1:8000, or switch to Demo.' : ''}</p>
      <div className={`flex gap-3 ${inline ? '' : 'justify-center'}`}>
        {status.offline && <button className="btn" onClick={() => { setMode('demo'); home() }}>Use demo recordings</button>}
        {!inline && <button className="btn btn-ghost" onClick={home}>Back to scenarios</button>}
      </div>
    </div>
  )
}
