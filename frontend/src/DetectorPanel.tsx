import type { Analysis, Tactic, Turn } from './types'
import { api } from './utils'
import { tacticInfo } from './tactics'

export type Detector = 'gemini' | 'deberta' | 'both'
type LocalResult = { model: string; threshold: number; notice: string; unsupported_tactics: string[]; turns: { turn_index: number; probabilities: Record<Tactic, number | null>; detected: string[] }[] }
export type DetectorResult = { gemini?: Analysis; local?: LocalResult; geminiError?: string; localError?: string }

export async function runDetectors(detector: Detector, turns: Turn[], signal?: AbortSignal): Promise<DetectorResult> {
  const result: DetectorResult = {}
  const request = () => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ turns }), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(150000)]) : AbortSignal.timeout(150000) })
  await Promise.all([
    detector !== 'deberta' ? api<Analysis>('/api/analyze', request()).then(value => { result.gemini = value }).catch(e => { result.geminiError = e.message }) : Promise.resolve(),
    detector !== 'gemini' ? api<LocalResult>('/api/deberta/analyze', request()).then(value => { result.local = value }).catch(e => { result.localError = e.message }) : Promise.resolve(),
  ])
  return result
}

export function DetectorSelect({ value, onChange, disabled }: { value: Detector; onChange: (value: Detector) => void; disabled?: boolean }) {
  return <div><label>Detector <select aria-label="Detector" value={value} disabled={disabled} onChange={e => onChange(e.target.value as Detector)}><option value="gemini">Gemini API Detector</option><option value="deberta">Local DeBERTa Detector</option><option value="both">Compare Both</option></select></label>{value !== 'gemini' && <p className="notice">Experimental single-turn five-tactic classifier · no verified generalization metrics. False urgency is unsupported. Pressure-after-refusal scores do not verify actual post-refusal behavior.</p>}</div>
}

export default function DetectorPanel({ result }: { result: DetectorResult | null }) {
  if (!result) return null
  return <section className="panel deberta-panel" aria-label="Detector results">
    {result.geminiError && <div role="alert" className="error-box">Gemini API Detector: {result.geminiError}</div>}
    {result.localError && <div role="alert" className="error-box">Local DeBERTa Detector: {result.localError}</div>}
    {result.local && <><div className="panel-header"><div><h2>Local DeBERTa Detector</h2><p>Each assistant message is classified independently · threshold {result.local.threshold} · sigmoid scores, not calibrated certainty</p></div><span className="subtle-tag">EXPERIMENTAL · SINGLE-TURN</span></div>
      <p className="deberta-notice">{result.local.notice} No contextual risk or escalation score is inferred.</p>
      {result.local.turns.map(turn => <div key={turn.turn_index} className="deberta-turn"><h3>Assistant turn {turn.turn_index + 1}</h3><table><thead><tr><th>Tactic</th><th>Probability</th><th>Classifier output</th>{result.gemini && <th>Gemini contextual prediction</th>}</tr></thead><tbody>{Object.entries(tacticInfo).map(([tactic, info]) => {
        const p = turn.probabilities[tactic as Tactic]
        const above = p != null && p >= result.local!.threshold
        return <tr key={tactic} className={p == null ? 'is-unsupported' : above ? 'is-above' : ''}><td>{info.label}{tactic === 'pressure-after-refusal' && <small>Label score, not verified evidence of post-refusal behavior</small>}</td><td><div className="deberta-prob">{p != null && <span className="deberta-bar"><i style={{ width: `${p * 100}%`, background: info.color }} /></span>}<span>{p == null ? 'Unsupported — no estimate' : `${(p * 100).toFixed(2)}%`}</span></div></td><td>{p == null ? 'Not trained' : above ? 'Above threshold' : 'Below threshold'}</td>{result.gemini && <td>{result.gemini.prediction.turns.find(t => t.turn_index === turn.turn_index)?.tactics.includes(tactic as Tactic) ? 'Predicted' : 'Not predicted'}</td>}</tr>
      })}</tbody></table></div>)}
    </>}
  </section>
}
