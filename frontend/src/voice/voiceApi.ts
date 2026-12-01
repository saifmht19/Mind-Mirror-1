import type {DemoIntensity,DemoScenario,TurnResult} from './types'

async function request<T>(url:string, init?:RequestInit):Promise<T>{
 const response=await fetch(url,init)
 if(!response.ok){const body=await response.json().catch(()=>({detail:'Request failed'}));throw new Error(body.detail||body.error||'Request failed')}
 return response.status===204?undefined as T:response.json()
}
export const voiceApi={
 compareVoice:(id:string,index:number,speed:number)=>request<TurnResult>(`/api/voice/sessions/${id}/turns/${index}/compare-voice`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({speed})}),
 create:()=>request<{session_id:string}>('/api/voice/sessions',{method:'POST'}),
 scenarios:()=>request<DemoScenario[]>('/api/simulator/scenarios'),
 sendText:(id:string,text:string,scenario='neutral',intensity:DemoIntensity='subtle')=>request<TurnResult>(`/api/voice/sessions/${id}/turns/text`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,scenario,intensity})}),
 sendAudio:(id:string,blob:Blob,scenario='neutral',intensity:DemoIntensity='subtle')=>{const data=new FormData();const mime=blob.type.split(';',1)[0].toLowerCase();const filename=mime==='audio/mp4'||mime==='audio/x-m4a'?'recording.m4a':mime==='audio/ogg'?'recording.ogg':mime==='audio/wav'||mime==='audio/x-wav'?'recording.wav':'recording.webm';data.append('audio',blob,filename);data.append('scenario',scenario);data.append('intensity',intensity);return request<TurnResult>(`/api/voice/sessions/${id}/turns/audio`,{method:'POST',body:data})},
 poll:(id:string,index:number)=>request<TurnResult>(`/api/voice/sessions/${id}/turns/${index}`),
 delete:(id:string)=>request<void>(`/api/voice/sessions/${id}`,{method:'DELETE'}),
}
