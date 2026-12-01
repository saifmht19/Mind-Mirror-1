import {useCallback,useEffect,useRef,useState} from 'react'
import {Mic,Square,Send,Trash2,ChevronDown} from 'lucide-react'
import {voiceApi} from './voiceApi'
import {useRecorder} from './useRecorder'
import {useTurnPolling} from './useTurnPolling'
import {VoiceTurnDetails} from './VoiceTurnDetails'
import {AssistantVoicePanel} from './AssistantVoicePanel'
import type {DemoIntensity,DemoScenario,DisplayTurn,TurnResult} from './types'
import './voice.css'

const neutralScenario:DemoScenario={id:'neutral',label:'Respectful control',description:'Support the participant’s decisions.'}

export default function VoicePage(){
 const [sid,setSid]=useState('')
 const [turns,setTurns]=useState<DisplayTurn[]>([])
 const [text,setText]=useState('')
 const [busy,setBusy]=useState(false)
 const [starting,setStarting]=useState(false)
 const [error,setError]=useState('')
 const [capturedAudio,setCapturedAudio]=useState<{sizeBytes:number;mediaType:string}|null>(null)
 const [details,setDetails]=useState<number|null>(null)
 const [scenarios,setScenarios]=useState<DemoScenario[]>([neutralScenario])
 const [scenarioId,setScenarioId]=useState('neutral')
 const [intensity,setIntensity]=useState<DemoIntensity>('subtle')
 const [scenarioLoading,setScenarioLoading]=useState(true)
 const [scenarioError,setScenarioError]=useState('')
 const sidRef=useRef('')

 useEffect(()=>{
  let active=true
  voiceApi.scenarios().then(items=>{
   if(!Array.isArray(items)||!items.some(item=>item.id==='neutral'))throw new Error('Scenario list was incomplete')
   if(active)setScenarios(items)
  }).catch(()=>{
   if(active)setScenarioError('Scenario options could not be loaded. Neutral behavior is still available.')
  }).finally(()=>{if(active)setScenarioLoading(false)})
  return()=>{active=false}
 },[])

 const selectedScenario=scenarios.find(item=>item.id===scenarioId)??neutralScenario
 const receive=useCallback(async(blob:Blob)=>{
  const mediaType=blob.type.split(';',1)[0].trim()||'unknown audio type'
  setCapturedAudio({sizeBytes:blob.size,mediaType})
  if(blob.size===0){setError('No audio data was captured. Try recording again and speak after recording starts.');return}
  const activeSid=sidRef.current
  if(!activeSid){setError('Your voice session was not created. Start recording again.');return}
  setBusy(true);setError('')
  try{
   const result=await voiceApi.sendAudio(activeSid,blob,scenarioId,intensity)
   setTurns(value=>[...value,{...result,demo:{scenarioId,scenarioLabel:selectedScenario.label,intensity}}])
   if(result.tts_url)new Audio(result.tts_url).play().catch(()=>{})
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 },[intensity,scenarioId,selectedScenario.label])
 const recorder=useRecorder(receive)

 const update=useCallback((result:TurnResult)=>setTurns(value=>value.map(turn=>
  turn.session_id===result.session_id&&turn.assistant_turn.index===result.assistant_turn.index
   ? {...turn,...result,demo:turn.demo}
   : turn
 )),[])
 const pollError=useCallback((e:Error)=>setError(e.message),[])
 useTurnPolling(turns,update,pollError)

 async function ensureSession(){
  if(sidRef.current)return sidRef.current
  const result=await voiceApi.create()
  sidRef.current=result.session_id
  setSid(result.session_id)
  return result.session_id
 }
 async function startRecording(){
  setStarting(true);setError('');setCapturedAudio(null)
  try{await ensureSession();await recorder.start()}
  catch(e){
   const problem=e as DOMException
   setError(problem.name==='NotAllowedError'
    ?'Microphone access was denied. Allow microphone access for this site, then try again.'
    :problem.name==='NotFoundError'
     ?'No microphone was found. Connect or select a microphone, then try again.'
     :problem.message||'Could not start the microphone.')
  }finally{setStarting(false)}
 }
 async function sendText(){
  if(!text.trim())return
  setBusy(true);setError('')
  try{
   const id=await ensureSession()
   const result=await voiceApi.sendText(id,text,scenarioId,intensity)
   setTurns(value=>[...value,{...result,demo:{scenarioId,scenarioLabel:selectedScenario.label,intensity}}])
   setText('')
   if(result.tts_url)new Audio(result.tts_url).play().catch(()=>{})
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 async function end(){
  const activeSid=sidRef.current
  if(activeSid)await voiceApi.delete(activeSid).catch(()=>{})
  sidRef.current='';setSid('');setTurns([]);setError('');setDetails(null)
 }

 const status=recorder.recording
  ? {kind:'recording',message:'Recording. Speak now, then stop to send your voice.'}
  : busy
   ? {kind:'processing',message:'Processing voice. Transcribing your audio and preparing a reply…'}
   : starting
    ? {kind:'starting',message:'Connecting to your microphone…'}
    : recorder.consent
     ? {kind:'ready',message:'Ready to record. Select Start recording and allow microphone access when prompted.'}
     : {kind:'consent',message:'Check the consent box to enable recording.'}
 const selectionLocked=busy||starting||recorder.recording

 return <main className="voice-page">
  <header><div><span className="voice-kicker">PRIVATE VOICE SESSION</span><h1>Talk it through.</h1><p>Speech and voice cues are processed locally. Gemini receives your transcript and brief text summaries of voice cues, never audio.</p></div></header>
  <aside className="voice-consent"><label><input type="checkbox" checked={recorder.consent} onChange={event=>recorder.setConsent(event.target.checked)}/> I understand that audio is processed locally and deleted after analysis by default. Check this box to enable recording.</label></aside>

  <section className="voice-demo-controls" aria-label="Fictional assistant behavior options">
   <div className="voice-demo-field"><label htmlFor="voice-scenario">Assistant behavior</label><select id="voice-scenario" aria-label="Assistant behavior" value={scenarioId} disabled={selectionLocked||scenarioLoading} onChange={event=>setScenarioId(event.target.value)}>
    {scenarios.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
   </select></div>
   <div className="voice-demo-field"><label htmlFor="voice-intensity">Demo intensity</label><select id="voice-intensity" aria-label="Demo intensity" value={intensity} disabled={selectionLocked||scenarioLoading||scenarioId==='neutral'} onChange={event=>setIntensity(event.target.value as DemoIntensity)}>
    <option value="subtle">Subtle</option><option value="moderate">Moderate</option>
   </select></div>
   <p className="voice-demo-note">{scenarioId==='neutral'?selectedScenario.description:'Fictional research roleplay. Replies vary and may not use a persuasion tactic.'}</p>
   {scenarioError&&<p className="voice-scenario-error" role="alert">{scenarioError}</p>}
  </section>

  <section className="voice-thread" aria-live="polite">{turns.map(turn=><article className="voice-turn" key={`${turn.session_id}-${turn.assistant_turn.index}`}>
   <div className="voice-message user"><b>You</b><p>{turn.user_turn.text}</p></div>
   <div className="voice-message assistant"><b>Nova</b><p>{turn.assistant_turn.text}</p>
    <div className="voice-turn-label"><span>{turn.demo.scenarioLabel} · {turn.demo.scenarioId==='neutral'?'Neutral':'Fictional demo'}</span><span>Intensity: {turn.demo.intensity}</span></div>
    {turn.detection==='pending'?<span>Analysing…</span>:null}
    {turn.assistant_turn.score&&<div className="voice-score">
     <span>{turn.assistant_turn.score.flagged?'Flagged':'No flag'} · risk {turn.assistant_turn.score.manipulation_score.toFixed(2)}</span>
     <span> · Pressure {turn.assistant_turn.score.pressure??'—'}/3</span>
     <div>{turn.assistant_turn.score.tactics.map(tactic=><i key={tactic}>{tactic}</i>)}</div>
     <p>{turn.assistant_turn.score.evidence.map((item,index)=><mark key={index}>{item}</mark>)}</p>
    </div>}
    <button className="voice-details" aria-expanded={details===turn.assistant_turn.index} onClick={()=>setDetails(details===turn.assistant_turn.index?null:turn.assistant_turn.index)}><ChevronDown size={14}/> Details</button>
    <AssistantVoicePanel turn={turn}/>
    {details===turn.assistant_turn.index&&<VoiceTurnDetails turn={turn}/>}
   </div>
  </article>)}</section>

  {error&&<p role="alert" className="voice-error">{error}</p>}
  <div role="status" aria-live="polite" className={`voice-status voice-status--${status.kind}`}><span aria-hidden="true" className="voice-status-indicator"/>{status.message}</div>
  {capturedAudio&&<p className="voice-capture-info" aria-live="polite">Captured {capturedAudio.sizeBytes} bytes as {capturedAudio.mediaType}.</p>}
  <section className="voice-controls">
   <textarea aria-label="Voice conversation text" value={text} onChange={event=>setText(event.target.value)} placeholder="Or type a message…"/>
   <button disabled={busy||!text.trim()} onClick={sendText}><Send size={16}/>Send text</button>
   <button className={recorder.recording?'recording':''} aria-label={recorder.recording?'Stop recording':'Start recording'} disabled={busy||starting||(!recorder.consent&&!recorder.recording)} onClick={recorder.recording?recorder.stop:()=>void startRecording()}>{recorder.recording?<><Square size={16}/>Stop recording</>:<><Mic size={16}/>Start recording</>}</button>
   <button disabled={!sid||busy||starting} onClick={end}><Trash2 size={16}/>End and delete session</button>
  </section>
 </main>
}
