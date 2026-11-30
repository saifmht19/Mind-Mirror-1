import {useEffect} from 'react'
import {voiceApi} from './voiceApi'
import type {TurnResult} from './types'

export function useTurnPolling(turns:TurnResult[],onUpdate:(result:TurnResult)=>void,onError:(error:Error)=>void){
 useEffect(()=>{
  let active=true
  const timers=new Set<ReturnType<typeof setTimeout>>()
  for(const turn of turns.filter(t=>t.detection==='pending')){
   const started=Date.now()
   const poll=async()=>{
    if(!active)return
    if(Date.now()-started>90000){onError(new Error('Detection timed out'));return}
    try{const latest=await voiceApi.poll(turn.session_id,turn.assistant_turn.index);if(!active)return;onUpdate(latest);if(latest.detection==='pending'){const timer=setTimeout(poll,700);timers.add(timer)}}catch(e){if(active)onError(e as Error)}
   }
   const timer=setTimeout(poll,700);timers.add(timer)
  }
  return()=>{active=false;timers.forEach(clearTimeout)}
 },[turns,onUpdate,onError])
}
