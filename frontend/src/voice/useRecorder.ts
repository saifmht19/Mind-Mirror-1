import {useCallback,useEffect,useRef,useState} from 'react'

export function useRecorder(onRecording:(blob:Blob)=>void){
 const [recording,setRecording]=useState(false),[consent,setConsent]=useState(false)
 const recorder=useRef<MediaRecorder|null>(null),stream=useRef<MediaStream|null>(null),alive=useRef(true),chunks=useRef<Blob[]>([])
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;recorder.current?.stop();stream.current?.getTracks().forEach(t=>t.stop())}},[])
 const start=useCallback(async()=>{
  if(!consent)return
  const media=await navigator.mediaDevices.getUserMedia({audio:true})
  if(!alive.current){media.getTracks().forEach(t=>t.stop());return}
  stream.current=media
  const type=['audio/webm;codecs=opus','audio/mp4'].find(t=>MediaRecorder.isTypeSupported(t))
  const instance=new MediaRecorder(media,type?{mimeType:type}:undefined);chunks.current=[]
  instance.ondataavailable=e=>{if(e.data.size)chunks.current.push(e.data)}
  instance.onstop=()=>{if(chunks.current.length)onRecording(new Blob(chunks.current,{type:instance.mimeType}));media.getTracks().forEach(t=>t.stop());stream.current=null;setRecording(false)}
  recorder.current=instance;instance.start();setRecording(true)
 },[consent,onRecording])
 const stop=useCallback(()=>{if(recorder.current?.state==='recording')recorder.current.stop()},[])
 return {recording,consent,setConsent,start,stop}
}
