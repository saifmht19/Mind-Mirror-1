import type {TurnResult} from './types'

async function request<T>(url:string, init?:RequestInit):Promise<T>{
 const response=await fetch(url,init)
 if(!response.ok){const body=await response.json().catch(()=>({detail:'Request failed'}));throw new Error(body.detail||body.error||'Request failed')}
 return response.status===204?undefined as T:response.json()
}
export const voiceApi={
 create:()=>request<{session_id:string}>('/api/voice/sessions',{method:'POST'}),
 sendText:(id:string,text:string)=>request<TurnResult>(`/api/voice/sessions/${id}/turns/text`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text})}),
 sendAudio:(id:string,blob:Blob)=>{const data=new FormData();data.append('audio',blob,'recording.webm');return request<TurnResult>(`/api/voice/sessions/${id}/turns/audio`,{method:'POST',body:data})},
 poll:(id:string,index:number)=>request<TurnResult>(`/api/voice/sessions/${id}/turns/${index}`),
 delete:(id:string)=>request<void>(`/api/voice/sessions/${id}`,{method:'DELETE'}),
}
