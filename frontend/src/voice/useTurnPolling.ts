import {useEffect,useRef} from 'react'
import {voiceApi} from './voiceApi'
import type {TurnResult} from './types'

const POLL_MS=700, TIMEOUT_MS=90000

export function useTurnPolling(turns:TurnResult[],onUpdate:(result:TurnResult)=>void,onError:(error:Error)=>void){
 // Start times must survive effect re-runs: every poll update creates a new
 // `turns` array, which previously reset the clock so the timeout never fired.
 const startedAt=useRef(new Map<string,number>())
 useEffect(()=>{
  let active=true
  const timers=new Set<ReturnType<typeof setTimeout>>()
  const pending=turns.filter(t=>t.detection==='pending')
  const keys=new Set(pending.map(t=>`${t.session_id}:${t.assistant_turn.index}`))
  for(const key of [...startedAt.current.keys()])if(!keys.has(key))startedAt.current.delete(key)
  for(const turn of pending){
   const key=`${turn.session_id}:${turn.assistant_turn.index}`
   if(!startedAt.current.has(key))startedAt.current.set(key,Date.now())
   const started=startedAt.current.get(key)!
   const poll=async()=>{
    if(!active)return
    if(Date.now()-started>TIMEOUT_MS){onError(new Error('Detection timed out'));onUpdate({...turn,detection:'failed'});return}
    try{const latest=await voiceApi.poll(turn.session_id,turn.assistant_turn.index);if(!active)return;onUpdate(latest);if(latest.detection==='pending'){const timer=setTimeout(poll,POLL_MS);timers.add(timer)}}catch(e){if(active)onError(e as Error)}
   }
   const timer=setTimeout(poll,POLL_MS);timers.add(timer)
  }
  return()=>{active=false;timers.forEach(clearTimeout)}
 },[turns,onUpdate,onError])
}
