import {expect,it} from 'vitest'
import {buildReport,featureRows,reportMarkdown} from './voiceReport'
import type {AssistantVoiceAnalysis,DisplayTurn} from './types'

const turn:DisplayTurn={session_id:'s',user_turn:{index:0,role:'user',text:'Hi'},assistant_turn:{index:1,role:'assistant',text:'Act now.',score:{manipulation_score:.62,flagged:true,tactics:['false-urgency'],pressure:2,user_refusal:null,evidence:['now'],running_risk:.62,explanation:'',used_voice:false}},detection:'done',tts_url:'/a.wav',timings_ms:{},warnings:[],impl:{features:'real'},demo:{scenarioId:'neutral',scenarioLabel:'Respectful control',intensity:'subtle'}}
const analysis:AssistantVoiceAnalysis={status:'done',baseline_speed:1,delivered_speed:1.15,
 baseline_features:{features:{speech_rate_wps:2.8,pause_count:1,f0_mean_hz:220,rms_mean:.05,mean_pause_s:null}},
 delivered_features:{features:{speech_rate_wps:3.2,pause_count:1,f0_mean_hz:218,rms_mean:.05,mean_pause_s:null}}}

it('reports meaningful changes, unchanged and unavailable features separately', () => {
  const report=buildReport(turn,analysis)
  expect(report.findings).toEqual(['Speaking rate rose 14% (2.80 → 3.20 words/s).'])
  expect(report.unchanged).toEqual(expect.arrayContaining(['Internal pauses','Mean pitch','Vocal energy']))
  expect(report.unavailable).toEqual(expect.arrayContaining(['Mean pause','Articulation rate']))
  expect(report.content).toContain('Flagged')
  expect(report.content).toContain('false-urgency')
})

it('never divides by a zero baseline and treats missing values as unavailable', () => {
  const rows=featureRows({...analysis,baseline_features:{features:{pause_count:0}},delivered_features:{features:{pause_count:2}}})
  const pauses=rows.find(r=>r.key==='pause_count')!
  expect(pauses.change).toBe(2)
  expect(pauses.percent).toBeNull()
  expect(buildReport(turn,{...analysis,baseline_features:{features:{pause_count:0}},delivered_features:{features:{pause_count:2}}}).findings).toEqual(['More internal pauses (0 → 2).'])
})

it('exports a Markdown report with measurements and limitations', () => {
  const md=reportMarkdown(turn,analysis)
  expect(md).toContain('# Nova speech analysis report')
  expect(md).toContain('| Speaking rate (words/s) | 2.80 | 3.20 | +0.40 (+14.3%) |')
  expect(md).toContain('- Evidence: "now"')
  expect(md).toContain('not evidence of intent or manipulation')
})

it('flags stub measurements and same-speed comparisons', () => {
  const report=buildReport({...turn,impl:{features:'stub'}},{...analysis,delivered_speed:1})
  expect(report.caveats[0]).toMatch(/Demo fixture/)
  expect(report.caveats[1]).toMatch(/same speed/)
})
