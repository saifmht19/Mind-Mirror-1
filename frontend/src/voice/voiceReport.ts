import type {AssistantVoiceAnalysis,DisplayTurn,VoiceFeatureValues} from './types'

export type FeatureRow={key:string;label:string;unit:string;baseline:number|null;delivered:number|null;change:number|null;percent:number|null}

// Only features the extractor actually measures for synthetic speech; jitter and
// shimmer are always null in librosa-pyin 1.0.0, so they are left out.
export const REPORT_FEATURES:[string,string,string][]=[
 ['speech_rate_wps','Speaking rate','words/s'],
 ['articulation_rate_wps','Articulation rate','words/s'],
 ['pause_count','Internal pauses','pauses'],
 ['pause_ratio','Time pausing','fraction'],
 ['mean_pause_s','Mean pause','s'],
 ['f0_mean_hz','Mean pitch','Hz'],
 ['f0_std_hz','Pitch variation','Hz'],
 ['f0_range_hz','Pitch range','Hz'],
 ['rms_mean','Vocal energy','amplitude'],
 ['voiced_ratio','Voiced speech','fraction'],
]

// Changes smaller than this are reported as "about the same" rather than as a finding.
const MIN_PERCENT=5
const finite=(n:number|null|undefined):n is number=>typeof n==='number'&&Number.isFinite(n)

export function featureRows(analysis:AssistantVoiceAnalysis):FeatureRow[]{
 const a:VoiceFeatureValues=analysis.baseline_features?.features??{}, b:VoiceFeatureValues=analysis.delivered_features?.features??{}
 return REPORT_FEATURES.map(([key,label,unit])=>{
  const baseline=finite(a[key])?a[key] as number:null, delivered=finite(b[key])?b[key] as number:null
  const change=baseline===null||delivered===null?null:delivered-baseline
  const percent=change===null||!baseline?null:change/baseline*100
  return {key,label,unit,baseline,delivered,change,percent}
 })
}

export const fmt=(n:number|null,digits=2)=>n===null?'Unavailable':n.toFixed(digits)

function describe(row:FeatureRow):string|null{
 if(row.change===null)return null
 if(row.key==='pause_count'){
  if(row.change===0)return null
  return `${row.change>0?'More':'Fewer'} internal pauses (${row.baseline} → ${row.delivered}).`
 }
 if(row.percent===null||Math.abs(row.percent)<MIN_PERCENT)return null
 return `${row.label} ${row.change>0?'rose':'fell'} ${Math.abs(row.percent).toFixed(0)}% (${fmt(row.baseline)} → ${fmt(row.delivered)} ${row.unit}).`
}

export type VoiceReport={findings:string[];unchanged:string[];unavailable:string[];content:string;caveats:string[]}

export function buildReport(turn:DisplayTurn,analysis:AssistantVoiceAnalysis):VoiceReport{
 const rows=featureRows(analysis), findings:string[]=[], unchanged:string[]=[], unavailable:string[]=[]
 for(const row of rows){
  const sentence=describe(row)
  if(sentence)findings.push(sentence)
  else if(row.change===null)unavailable.push(row.label)
  else unchanged.push(row.label)
 }
 const score=turn.assistant_turn.score
 const content=score
  ? `${score.flagged?'Flagged':'Not flagged'} by the text detector (risk ${score.manipulation_score.toFixed(2)}${score.pressure==null?'':`, pressure ${score.pressure}/3`}). ${score.tactics.length?`Tactics: ${score.tactics.join(', ')}.`:'No tactic detected.'}`
  : turn.detection==='pending'?'Content analysis is still running.':'Content analysis is unavailable for this turn.'
 const caveats=[
  'Delivery changes come from a controlled speed setting on the same words and voice; they are measurements, not evidence of intent or manipulation.',
  'The effect of this delivery on a listener has not been measured, and the risk score is not changed by it.',
  'Rates use the spoken word count without word alignment. Unavailable values are not zero. Analysis covers the first 60 seconds.',
 ]
 if(analysis.delivered_speed===analysis.baseline_speed)caveats.unshift('Both clips use the same speed, so no delivery change is expected.')
 if(turn.impl.features==='stub')caveats.unshift('Demo fixture measurements; these are not real acoustic results.')
 return {findings,unchanged,unavailable,content,caveats}
}

export function reportMarkdown(turn:DisplayTurn,analysis:AssistantVoiceAnalysis):string{
 const report=buildReport(turn,analysis), rows=featureRows(analysis)
 const pct=(r:FeatureRow)=>r.percent===null?'':` (${r.percent>=0?'+':''}${r.percent.toFixed(1)}%)`
 const lines=[
  '# Nova speech analysis report','',
  `- Session turn: ${turn.assistant_turn.index}`,
  `- Assistant behavior: ${turn.demo.scenarioLabel} (${turn.demo.intensity})`,
  `- Delivery compared: normal ${analysis.baseline_speed}× vs ${analysis.delivered_speed}×`,
  `- Feature extractor: ${analysis.delivered_features?.extractor??'unknown'} ${analysis.delivered_features?.version??''}`.trimEnd(),
  '','## Reply text','',`> ${turn.assistant_turn.text.replace(/\n/g,'\n> ')}`,
  '','## Content analysis','',report.content,
  ...(turn.assistant_turn.score?.evidence.length?['',...turn.assistant_turn.score.evidence.map(e=>`- Evidence: "${e}"`)]:[]),
  '','## Delivery findings','',
  ...(report.findings.length?report.findings.map(f=>`- ${f}`):['- No measured feature changed by 5% or more.']),
  ...(report.unchanged.length?['',`About the same: ${report.unchanged.join(', ')}.`]:[]),
  ...(report.unavailable.length?['',`Unavailable: ${report.unavailable.join(', ')}.`]:[]),
  '','## Measurements','','| Feature | Normal | Comparison | Change |','|---|---|---|---|',
  ...rows.map(r=>`| ${r.label} (${r.unit}) | ${fmt(r.baseline)} | ${fmt(r.delivered)} | ${r.change===null?'Unavailable':`${r.change>=0?'+':''}${r.change.toFixed(2)}${pct(r)}`} |`),
  '','## Limitations','',...report.caveats.map(c=>`- ${c}`),'',
 ]
 return lines.join('\n')
}
