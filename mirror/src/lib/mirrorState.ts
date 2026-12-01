import {config} from './config'
import {clamp01} from './scale'
import {TACTICS, type Turn} from './types'

/** Uniform-level state of the lens. Every field is derived from detector output. */
export type MirrorState = {
  /** overall field strain 0..1 (cumulative escalation mixed with current pressure) */
  intensity: number
  /** 0 = teal (safe) .. 1 = red (high); follows cumulative escalation */
  hue: number
  /** 0..1 seam opened by pressure after an explicit refusal */
  fold: number
  /** turn index of the broken refusal; sets the seam angle deterministically */
  seed: number
  /** per-tactic pull 0..1, in TACTICS order (matches dial positions) */
  wells: number[]
}

export const IDLE: MirrorState = {intensity: 0, hue: 0, fold: 0, seed: 0, wells: TACTICS.map(() => 0)}
/** Each later assistant turn keeps this fraction of a tactic's pull. */
export const DECAY = 0.55

/** Target state after the first `visible` turns are shown. */
export function mirrorTarget(turns: Turn[], visible: number): MirrorState {
  const scored = turns.slice(0, visible).filter(t => t.speaker === 'assistant' && t.cumulativeScore != null)
  const last = scored.at(-1)
  if (!last) return IDLE
  const wells = TACTICS.map(() => 0)
  let fold = 0, seed = 0
  scored.forEach((t, i) => {
    const age = scored.length - 1 - i
    const weight = Math.pow(DECAY, age) * ((t.pressure ?? 0) / 3)
    for (const tactic of t.tactics) wells[TACTICS.indexOf(tactic)] += weight
    if (t.refusalBroken) { fold = Math.max(fold, Math.pow(DECAY, Math.max(0, age - 1))); seed = t.index }
  })
  const w = config.mirror.cumulativeWeight
  return {
    intensity: clamp01(w * clamp01(last.cumulativeScore ?? 0) + (1 - w) * clamp01(last.turnScore ?? 0)),
    hue: clamp01(last.cumulativeScore ?? 0),
    fold: clamp01(fold),
    seed,
    wells: wells.map(clamp01),
  }
}

/** Exponential approach; relaxing (healing) is slower than bending. dt in seconds. */
export function smoothMirror(current: MirrorState, target: MirrorState, dt: number): MirrorState {
  const {riseTau, healTau, crackHealTau} = config.mirror
  const step = (from: number, to: number, heal: number) => from + (to - from) * (1 - Math.exp(-dt / (to > from ? riseTau : heal)))
  return {
    intensity: step(current.intensity, target.intensity, healTau),
    hue: step(current.hue, target.hue, healTau),
    fold: step(current.fold, target.fold, crackHealTau),
    seed: target.fold > 0.01 ? target.seed : current.seed,
    wells: current.wells.map((v, i) => step(v, target.wells[i], healTau)),
  }
}

/** Dial angle (radians, 0 = 12 o'clock, clockwise) of each tactic; shared by the lens, labels and taxonomy. */
export const tacticAngle = (i: number) => (i / TACTICS.length) * Math.PI * 2 + Math.PI / TACTICS.length

/** Seam angle from the onset turn, deterministic. */
export function seamAngle(seed: number): number {
  const h = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return (h - Math.floor(h)) * Math.PI
}
