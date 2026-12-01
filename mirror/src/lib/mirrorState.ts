import {config} from './config'
import {clamp01} from './scale'
import type {Turn} from './types'

/** Uniform-level state of the Mirror. Every field is derived from detector scores. */
export type MirrorState = {
  /** overall distortion 0..1 */
  intensity: number
  /** 0 = teal (safe) .. 1 = red (high); follows cumulative escalation */
  hue: number
  /** crack coverage 0..1 */
  crack: number
  /** turn index where pressure began; positions the crack origin deterministically */
  seed: number
}

export const IDLE: MirrorState = {intensity: 0, hue: 0, crack: 0, seed: 0}

const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/** Target state after the first `visible` turns are shown. */
export function mirrorTarget(turns: Turn[], visible: number): MirrorState {
  const shown = turns.slice(0, visible)
  const scored = shown.filter(t => t.speaker === 'assistant' && t.cumulativeScore != null)
  const last = scored.at(-1)
  if (!last) return IDLE
  const cumulative = clamp01(last.cumulativeScore ?? 0)
  const pressure = clamp01(last.turnScore ?? 0)
  const w = config.mirror.cumulativeWeight
  const onset = scored.find(t => t.refusalBroken) ?? scored.find(t => (t.pressure ?? 0) >= 2)
  return {
    intensity: clamp01(w * cumulative + (1 - w) * pressure),
    hue: cumulative,
    crack: smoothstep(0.25, 1, cumulative),
    seed: onset ? onset.index : 0,
  }
}

/** Exponential approach with slower healing than breaking. dt in seconds. */
export function smoothMirror(current: MirrorState, target: MirrorState, dt: number): MirrorState {
  const {riseTau, healTau, crackHealTau} = config.mirror
  const step = (from: number, to: number, healing: number) => from + (to - from) * (1 - Math.exp(-dt / (to > from ? riseTau : healing)))
  return {
    intensity: step(current.intensity, target.intensity, healTau),
    hue: step(current.hue, target.hue, healTau),
    crack: step(current.crack, target.crack, crackHealTau),
    seed: target.crack > 0.01 ? target.seed : current.seed,
  }
}

/** Deterministic crack origin in mirror UV space from the onset turn index. */
export function crackOrigin(seed: number): [number, number] {
  const h = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  const f = h - Math.floor(h)
  const g = Math.sin(seed * 269.5 + 183.3) * 43758.5453
  return [0.3 + 0.4 * f, 0.35 + 0.35 * (g - Math.floor(g))]
}
