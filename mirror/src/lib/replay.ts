/** Replay state: `cursor` is how many turns are visible (1..total). */
export type ReplayState = {cursor: number; total: number; playing: boolean}
export type ReplayAction =
  | {type: 'play'} | {type: 'pause'} | {type: 'toggle'} | {type: 'tick'}
  | {type: 'seek'; turnIndex: number} | {type: 'step'; by: 1 | -1} | {type: 'load'; total: number; cursor?: number}

export const initialReplay = (total: number, cursor = 1): ReplayState => ({cursor: Math.min(cursor, total), total, playing: false})

export function replayReducer(s: ReplayState, a: ReplayAction): ReplayState {
  const clamp = (n: number) => Math.max(Math.min(1, s.total), Math.min(s.total, n))
  switch (a.type) {
    case 'load': return initialReplay(a.total, a.cursor ?? 1)
    case 'play': return s.cursor >= s.total ? {...s, cursor: 1, playing: true} : {...s, playing: true}
    case 'pause': return {...s, playing: false}
    case 'toggle': return replayReducer(s, {type: s.playing ? 'pause' : 'play'})
    case 'tick': {
      if (!s.playing) return s
      const cursor = clamp(s.cursor + 1)
      return {...s, cursor, playing: cursor < s.total}
    }
    case 'seek': return {...s, cursor: clamp(a.turnIndex + 1), playing: false}
    case 'step': return {...s, cursor: clamp(s.cursor + a.by), playing: false}
  }
}
