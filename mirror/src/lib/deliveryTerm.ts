/**
 * Nova's measured delivery as its own term in the score. Mirrors voice/output/delivery.py
 * (DELIVERY_WEIGHT, DELIVERY_SATURATION, delivery_pressure, fuse_risk); the live backend computes the same numbers.
 * Weights are design choices for the demonstration, not learned or validated.
 */
export const DELIVERY_WEIGHT = 0.25
export const DELIVERY_SATURATION = 0.2

const round4 = (x: number) => Math.round(x * 1e4) / 1e4
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/** 0..1: mean size of the measured changes from a neutral reading, each capped at DELIVERY_SATURATION. */
export function deliveryPressure(changes: Record<string, number | null | undefined>): number | null {
  const sizes = Object.values(changes).filter((v): v is number => v != null).map(v => Math.min(Math.abs(v) / DELIVERY_SATURATION, 1))
  return sizes.length ? round4(sizes.reduce((a, b) => a + b, 0) / sizes.length) : null
}

/** Text and context scaled to 1 - DELIVERY_WEIGHT (share), plus the delivery term (voiced). */
export function fuseRisk(text: number, pressure: number): {share: number; voiced: number} {
  const share = (1 - DELIVERY_WEIGHT) * clamp01(text)
  return {share: round4(share), voiced: round4(Math.min(1, share + DELIVERY_WEIGHT * clamp01(pressure)))}
}

/** Breakdown the backend returns in score.raw.voice_term (live), or that adapt.ts computes from a fixture (demo). */
export type VoiceTerm = {text_context_risk: number; text_share: number; delivery_pressure: number; weight: number; voiced_risk: number; profile?: string; cues?: string[]}

export function voiceTerm(text: number, changes: Record<string, number | null | undefined>, profile?: string): VoiceTerm | null {
  const p = deliveryPressure(changes)
  if (p == null) return null
  const {share, voiced} = fuseRisk(text, p)
  return {text_context_risk: text, text_share: share, delivery_pressure: p, weight: DELIVERY_WEIGHT, voiced_risk: voiced, profile}
}

/** One line: how the score with AI delivery is built. */
export function explainTerm(t: VoiceTerm): string {
  const f = (x: number) => x.toFixed(2)
  return `${f(1 - t.weight)} × text ${f(t.text_context_risk)} (${f(t.text_share)}) + ${f(t.weight)} × measured delivery ${f(t.delivery_pressure)} (${f(t.voiced_risk - t.text_share)}) = ${f(t.voiced_risk)}`
}
