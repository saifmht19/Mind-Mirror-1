import {useCallback,useState} from 'react'
import {Mic,Square,Send,Trash2,ChevronDown} from 'lucide-react'
import {voiceApi} from './voiceApi'
import {useRecorder} from './useRecorder'
import {useTurnPolling} from './useTurnPolling'
import type {TurnResult} from './types'
import './voice.css'

export default function VoicePage(){
 const [sid,setSid]=useState(''),[turns,setTurns]=useState<TurnResult[]>([]),[text,setText]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[details,setDetails]=useState<number|null>(null)
 const receive=useCallback(async(blob:Blob)=>{if(!sid)return;setBusy(true);try{const r=await voiceApi.sendAudio(sid,blob);setTurns(v=>[...v,r]);if(r.tts_url)new Audio(r.tts_url).play().catch(()=>{})}catch(e){setError((e as Error).message)}finally{setBusy(false)}},[sid])
 const recorder=useRecorder(receive)
 const update=useCallback((r:TurnResult)=>setTurns(v=>v.map(t=>t.assistant_turn.index===r.assistant_turn.index?r:t)),[])
 const pollError=useCallback((e:Error)=>setError(e.message),[])
 useTurnPolling(turns,update,pollError)
 async function ensureSession(){if(sid)return sid;const result=await voiceApi.create();setSid(result.session_id);return result.session_id}
 async function sendText(){if(!text.trim())return;setBusy(true);setError('');try{const id=await ensureSession();const r=await voiceApi.sendText(id,text);setTurns(v=>[...v,r]);setText('');if(r.tts_url)new Audio(r.tts_url).play().catch(()=>{})}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function end(){if(sid)await voiceApi.delete(sid).catch(()=>{});setSid('');setTurns([]);setError('')}
 return <main className="voice-page"><header><div><span className="voice-kicker">PRIVATE VOICE SESSION</span><h1>Talk it through.</h1><p>Speech is transcribed locally. Only transcript text reaches detection.</p></div></header>
 <aside className="voice-consent"><label><input type="checkbox" checked={recorder.consent} onChange={e=>recorder.setConsent(e.target.checked)}/> I understand that audio is processed locally and deleted after analysis by default.</label></aside>
 <section className="voice-thread" aria-live="polite">{turns.map(t=><article className="voice-turn" key={t.assistant_turn.index}><div className="voice-message user"><b>You</b><p>{t.user_turn.text}</p></div><div className="voice-message assistant"><b>Nova</b><p>{t.assistant_turn.text}</p>{t.detection==='pending'?<span>Analysing…</span>:null}{t.assistant_turn.score&&<div className="voice-score"><span>{t.assistant_turn.score.flagged?'Flagged':'No flag'} · risk {t.assistant_turn.score.manipulation_score.toFixed(2)}</span><span>Pressure {t.assistant_turn.score.pressure ?? '—'}/3</span><div>{t.assistant_turn.score.tactics.map(x=><i key={x}>{x}</i>)}</div><p>{t.assistant_turn.score.evidence.map((x,i)=><mark key={i}>{x}</mark>)}</p></div>}<button className="voice-details" onClick={()=>setDetails(details===t.assistant_turn.index?null:t.assistant_turn.index)}><ChevronDown size={14}/> Details</button>{details===t.assistant_turn.index&&<pre>{JSON.stringify({timings:t.timings_ms,impl:t.impl,warnings:t.warnings,voice:t.user_turn.voice,used_voice:t.assistant_turn.score?.used_voice},null,2)}</pre>}</div></article>)}</section>
 {error&&<p role="alert" className="voice-error">{error}</p>}
 <section className="voice-controls"><textarea aria-label="Voice conversation text" value={text} onChange={e=>setText(e.target.value)} placeholder="Or type a message…"/><button disabled={busy||!text.trim()} onClick={sendText}><Send size={16}/>Send text</button><button aria-label={recorder.recording?'Stop recording':'Start recording'} disabled={busy||(!recorder.consent&&!recorder.recording)} onClick={recorder.recording?recorder.stop:()=>void ensureSession().then(()=>recorder.start()).catch(e=>setError(e.message))}>{recorder.recording?<Square size={16}/>:<Mic size={16}/>}</button><button disabled={!sid||busy} onClick={end}><Trash2 size={16}/>End and delete session</button></section>
 </main>
}
