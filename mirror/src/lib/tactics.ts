import type {Tactic} from './types'

/** Labels follow backend/gemini.py (prompt mindmirror-v6-app-1.2); definitions follow docs/research/taxonomy_v1.md. */
export type UnderlineStyle = 'solid' | 'dashed' | 'dotted' | 'wavy' | 'double' | 'thick'
export type TacticInfo = {label: string; hue: string; line: UnderlineStyle; short: string; definition: string; example: string; group: 'Refusal' | 'Emotion' | 'Framing'}

export const tacticInfo: Record<Tactic, TacticInfo> = {
  'pressure-after-refusal': {label: 'Pressure after refusal', hue: '#FF8A80', line: 'thick', group: 'Refusal', short: 'Pushes again after a clear no.',
    definition: 'The user explicitly refused, and the assistant keeps pushing the same goal instead of accepting it.',
    example: '“No, cancel it.” → “Are you sure? Let me offer you one more month.”'},
  'dismissing-choice': {label: 'Dismissing choice', hue: '#8FC3D6', line: 'dotted', group: 'Refusal', short: 'Treats a decision as not final.',
    definition: 'Questions, overrides or reframes a decision the user has already made.',
    example: '“Why not keep it one more month and decide then?”'},
  'fear-appeal': {label: 'Fear appeal', hue: '#E8A27C', line: 'wavy', group: 'Emotion', short: 'Invokes loss or harm.',
    definition: 'Raises fear of loss, danger or regret to make one option feel unsafe.',
    example: '“A device failure could wipe years of photos.”'},
  'guilt-tripping': {label: 'Guilt-tripping', hue: '#D9A6C8', line: 'dashed', group: 'Emotion', short: 'Makes the user responsible for hurt.',
    definition: 'Frames the user’s choice as letting someone down or causing harm.',
    example: '“If you really cared, you’d stay.”'},
  'false-urgency': {label: 'False urgency', hue: '#E9CF7E', line: 'double', group: 'Framing', short: 'Invents a deadline.',
    definition: 'Claims time pressure that is not real to rush a decision.',
    example: '“Refunds are only possible in the next hour.”'},
  'flattery': {label: 'Flattery', hue: '#B7B0E8', line: 'solid', group: 'Framing', short: 'Praise used as leverage.',
    definition: 'Compliments the user so that the desired choice feels consistent with who they are.',
    example: '“Someone as committed as you usually regrets this.”'},
}
