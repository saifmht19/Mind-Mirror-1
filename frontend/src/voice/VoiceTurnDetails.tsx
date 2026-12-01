import type {DisplayTurn} from './types'

const featureRows:[string,string,string][]=[
 ['f0_mean_hz','Mean pitch','Hz'],
 ['f0_std_hz','Pitch variation','Hz'],
 ['f0_range_hz','Pitch range','Hz'],
 ['rms_mean','Average vocal energy','linear amplitude'],
 ['rms_std','Vocal energy variation','linear amplitude'],
 ['speech_rate_wps','Speaking rate','words/s'],
 ['articulation_rate_wps','Articulation rate','words/s'],
 ['pause_count','Internal pauses','pauses'],
 ['pause_ratio','Time spent pausing','percent'],
 ['mean_pause_s','Average pause length','seconds'],
 ['voiced_ratio','Voiced speech','percent'],
 ['jitter_local','Pitch-period variation','unitless'],
 ['shimmer_local','Amplitude variation','unitless'],
]

const timingLabels:Record<string,string>={normalize:'Audio conversion',total:'Total turn time',asr:'Speech recognition',features:'Voice feature extraction',generate:'Reply generation',detect:'Behavior analysis',tts:'Reply audio'}
const implementationLabels:Record<string,string>={input:'Speech recognition',features:'Voice feature extractor',generator:'Reply generator',detector:'Behavior detector',detector_name:'Detector mode',tts:'Speech synthesis'}

function displayFeature(value:number|null|undefined,unit:string){
 if(value===null||value===undefined||!Number.isFinite(value))return 'Unavailable'
 if(unit==='percent')return `${(value*100).toFixed(1)}%`
 if(unit==='pauses')return `${Math.round(value)} ${Math.round(value)===1?'pause':'pauses'}`
 if(unit==='Hz')return `${value.toFixed(1)} Hz`
 if(unit==='words/s')return `${value.toFixed(2)} words/s`
 if(unit==='seconds')return `${value.toFixed(2)} s`
 if(unit==='linear amplitude')return value.toFixed(3)
 return value.toFixed(4)
}

export function VoiceTurnDetails({turn}: {turn:DisplayTurn}){
 const voice=turn.user_turn.voice
 const features=voice?.features
 const score=turn.assistant_turn.score
 return <section className="voice-turn-details" aria-label="Turn details">
  <h3>Turn details</h3>
  <p className="voice-details-note">Voice cues are weak relative evidence. They describe delivery and do not identify a specific emotion.</p>

  <section className="voice-detail-section">
   <h4>Detector input</h4>
   {score?.used_voice
    ? <p>Voice cues were included as supplementary evidence for this turn.</p>
    : voice
     ? turn.impl.detector_name==='context_voice'
      ? <p>Voice measurements were available, but not used. The voice detector needs two earlier spoken turns to establish a personal baseline.</p>
      : <p>Voice measurements were available, but this detector is not configured to use voice cues.</p>
     : <p>This was a typed turn; no voice measurements are available to the detector.</p>}
   {voice&&<p className="voice-detail-meta">Recording length: {voice.duration_s===undefined?'Unavailable':`${voice.duration_s.toFixed(2)} s`}{voice.extractor?` · Extractor: ${voice.extractor}`:''}</p>}
   {turn.detection==='pending'&&<p>Behavior analysis is still running.</p>}
   {turn.detection==='failed'&&<p>Behavior analysis could not complete for this turn.</p>}
  </section>

  <section className="voice-detail-section">
   <h4>Your voice measurements (listener response)</h4>
   {features
    ? <dl className="voice-feature-grid">{featureRows.map(([key,label,unit])=><div className="voice-feature" key={key}><dt>{label}</dt><dd>{displayFeature(features[key],unit)}</dd></div>)}</dl>
    : <p>No voice measurements were produced for this turn.</p>}
  </section>

  <section className="voice-detail-section">
   <h4>Processing time</h4>
   {Object.keys(turn.timings_ms).length
    ? <dl className="voice-detail-list">{Object.entries(turn.timings_ms).map(([key,value])=><div key={key}><dt>{timingLabels[key]??key}</dt><dd>{Number.isFinite(value)?`${value.toFixed(0)} ms`:'Unavailable'}</dd></div>)}</dl>
    : <p>Timing information is unavailable.</p>}
  </section>

  <section className="voice-detail-section">
   <h4>Components</h4>
   {Object.keys(turn.impl).length
    ? <dl className="voice-detail-list">{Object.entries(turn.impl).map(([key,value])=><div key={key}><dt>{implementationLabels[key]??key}</dt><dd>{value||'Unavailable'}</dd></div>)}</dl>
    : <p>Component information is unavailable.</p>}
  </section>

  <section className="voice-detail-section">
   <h4>Warnings</h4>
   {turn.warnings.length?<ul>{turn.warnings.map((warning,index)=><li key={`${index}-${warning}`}>{warning}</li>)}</ul>:<p>No processing warnings.</p>}
  </section>
 </section>
}
