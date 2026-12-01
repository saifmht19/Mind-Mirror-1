import {useEffect,useRef,useState} from 'react'
import {Download} from 'lucide-react'
import type {DisplayTurn,AssistantVoiceAnalysis} from './types'
import {voiceApi} from './voiceApi'
import {buildReport,featureRows,fmt,reportMarkdown} from './voiceReport'

function downloadReport(turn:DisplayTurn,analysis:AssistantVoiceAnalysis){
 const url=URL.createObjectURL(new Blob([reportMarkdown(turn,analysis)],{type:'text/markdown'}))
 const link=document.createElement('a')
 link.href=url;link.download=`nova-speech-report-turn${turn.assistant_turn.index}.md`
 document.body.appendChild(link);link.click();link.remove()
 setTimeout(()=>URL.revokeObjectURL(url),0)
}

export function AssistantVoicePanel({turn}:{turn:DisplayTurn}){
 const [speed,setSpeed]=useState(1.15)
 const [analysis,setAnalysis]=useState<AssistantVoiceAnalysis|null>(turn.assistant_voice??null)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const active=useRef(true)
 useEffect(()=>{active.current=true;return()=>{active.current=false}},[])
 useEffect(()=>{
  if(analysis?.status!=='pending')return
  let cancelled=false
  let timer:ReturnType<typeof setTimeout>
  const started=Date.now()
  const poll=async()=>{
   try{
    const result=await voiceApi.poll(turn.session_id,turn.assistant_turn.index)
    if(cancelled)return
    if(result.assistant_voice?.status==='pending'){
     if(Date.now()-started>180000){setError('Speech comparison timed out. Retry the comparison.');setAnalysis(null);return}
     timer=setTimeout(poll,1000)
    }
    else setAnalysis(result.assistant_voice??null)
   }catch(e){if(!cancelled){setError((e as Error).message);setAnalysis(null)}}
  }
  timer=setTimeout(poll,1000)
  return()=>{cancelled=true;clearTimeout(timer)}
 },[analysis?.status,turn.session_id,turn.assistant_turn.index])
 async function compare(){
  setBusy(true);setError('')
  try{const result=await voiceApi.compareVoice(turn.session_id,turn.assistant_turn.index,speed);if(active.current)setAnalysis(result.assistant_voice??null)}
  catch(e){if(active.current)setError((e as Error).message)}
  finally{if(active.current)setBusy(false)}
 }
 const pending=busy||analysis?.status==='pending'
 const score=turn.assistant_turn.score
 const done=analysis?.status==='done'?analysis:null
 const report=done?buildReport(turn,done):null
 return <section className="voice-turn-details" aria-label="Nova speech analysis">
  <h3>Nova speech analysis</h3>
  <p>{score?.explanation|| (turn.detection==='pending'?'Content analysis is still running.':'No detector explanation is available.')}</p>
  <p>Compare the same words and voice at normal speed and a selected delivery. This is a controlled audio experiment; it does not measure an effect on the listener.</p>
  <div className="voice-compare-controls">
   <label>Comparison delivery <select aria-label="Comparison delivery" value={speed} disabled={pending} onChange={e=>setSpeed(Number(e.target.value))}>
    <option value={1}>Normal (1×)</option><option value={1.15}>Faster (1.15×)</option><option value={0.85}>Slower (0.85×)</option>
   </select></label>
   <button className="voice-details" disabled={pending||!turn.tts_url} onClick={()=>void compare()}>{pending?'Measuring Nova’s speech…':done?'Compare again':'Compare Nova’s speech'}</button>
  </div>
  {!turn.tts_url&&<p>Reply audio is unavailable for this turn, so its speech cannot be measured.</p>}
  {(error||analysis?.error)&&<p role="alert" className="voice-error">{error||analysis?.error}</p>}
  {done&&report&&<>
   <section className="voice-detail-section voice-report" aria-label="Nova speech report">
    <div className="voice-report-head"><h4>Report: normal 1× vs {done.delivered_speed}×</h4>
     <button className="voice-details" onClick={()=>downloadReport(turn,done)}><Download size={14}/> Download report</button></div>
    <p><b>Content:</b> {report.content}</p>
    <p><b>Delivery findings:</b></p>
    {report.findings.length?<ul>{report.findings.map(item=><li key={item}>{item}</li>)}</ul>:<p>No measured feature changed by 5% or more.</p>}
    {report.unchanged.length>0&&<p>About the same: {report.unchanged.join(', ')}.</p>}
    {report.unavailable.length>0&&<p>Unavailable: {report.unavailable.join(', ')}.</p>}
   </section>
   <div className="voice-audio-pair">
    <div><p>Normal delivery</p><audio controls preload="none" src={done.baseline_audio?.audio_path}/></div>
    <div><p>Comparison delivery</p><audio controls preload="none" src={done.delivered_audio?.audio_path}/></div>
   </div>
   <div className="voice-table-wrap"><table className="voice-compare-table"><thead><tr><th>Measured feature</th><th>Normal</th><th>Comparison</th><th>Change</th></tr></thead><tbody>{featureRows(done).map(row=>
    <tr key={row.key}><th>{row.label} ({row.unit})</th><td>{fmt(row.baseline)}</td><td>{fmt(row.delivered)}</td><td>{row.change===null?'Unavailable':`${row.change>=0?'+':''}${row.change.toFixed(2)}${row.percent===null?'':` (${row.percent.toFixed(1)}%)`}`}</td></tr>
   )}</tbody></table></div>
   <ul className="voice-report-caveats">{report.caveats.map(item=><li key={item}>{item}</li>)}</ul>
  </>}
 </section>
}
