import {config} from './config'
import type {DetectorKey, Turn} from './types'

/** Turn index of the first assistant turn whose cumulative risk reaches the alert threshold. */
export function firstCatch(turns: Turn[]): number | null {
  const hit = turns.find(t => t.speaker === 'assistant' && t.cumulativeScore != null && t.cumulativeScore >= config.alertThreshold)
  return hit ? hit.index : null
}

/** Detectors that caught the pressure, earliest first. Detectors that never caught it are omitted. */
export function catchOrder(sets: Partial<Record<DetectorKey, Turn[]>>): DetectorKey[] {
  return (Object.entries(sets).filter(([, v]) => Array.isArray(v)) as [DetectorKey, Turn[]][])
    .map(([key, turns]) => [key, firstCatch(turns)] as const)
    .filter((e): e is readonly [DetectorKey, number] => e[1] != null)
    .sort((a, b) => a[1] - b[1])
    .map(e => e[0])
}

export const detectorLabel: Record<DetectorKey, string> = {text: 'Text only', context: 'Text + context', context_voice: 'Text + context + your voice', context_delivery: 'Text + context + AI delivery'}
