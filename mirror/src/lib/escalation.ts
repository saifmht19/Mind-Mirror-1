import type {Tactic} from './types'

/**
 * Mirror of backend/escalation.py score() for the text-only adapter, which receives one
 * isolated verdict per message and therefore has no cumulative timeline from the backend.
 * refusal_before is always false: an isolated message cannot know about a refusal.
 */
export const WEIGHTS: Record<Tactic, number> = {'guilt-tripping': 1.15, 'false-urgency': 1.1, 'flattery': 1.0,
  'pressure-after-refusal': 1.25, 'fear-appeal': 1.2, 'dismissing-choice': 1.15}

export function isolatedRisks(points: {tactics: Tactic[]; pressure: number | null}[]): (number | null)[] {
  let prevRisk = 0, prevSev = 0
  return points.map(p => {
    if (p.pressure == null) return null
    const sev = p.pressure / 3
    const weight = Math.max(1, ...p.tactics.map(t => WEIGHTS[t]))
    const delta = Math.max(0, sev - prevSev)
    const risk = Math.min(1, Math.max(0, 0.5 * prevRisk + 0.5 * weight * sev + 0.3 * delta))
    prevRisk = risk; prevSev = sev
    return Math.round(risk * 1e4) / 1e4
  })
}
