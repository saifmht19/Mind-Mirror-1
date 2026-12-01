import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {AssistantVoicePanel} from './AssistantVoicePanel'
import type {DisplayTurn} from './types'

afterEach(()=>{cleanup();vi.unstubAllGlobals()})
it('requests controlled delivery and displays actual paired measurements',async()=>{
 const analysis={status:'done',baseline_speed:1,delivered_speed:1.15,baseline_audio:{audio_path:'/normal.wav'},delivered_audio:{audio_path:'/fast.wav'},baseline_features:{features:{speech_rate_wps:2}},delivered_features:{features:{speech_rate_wps:2.3}}}
 const fetch=vi.fn(async(_url:string,_init:RequestInit)=>({ok:true,json:async()=>({assistant_voice:analysis})}))
 vi.stubGlobal('fetch',fetch)
 const turn:DisplayTurn={session_id:'session123',assistant_turn:{index:1,role:'assistant',text:'Reply'},user_turn:{index:0,role:'user',text:'Hello'},tts_url:'/reply.wav',detection:'done',impl:{features:'real'},timings_ms:{},warnings:[],demo:{scenarioId:'neutral',scenarioLabel:'Neutral',intensity:'subtle'}}
 const {container}=render(<AssistantVoicePanel turn={turn}/> )
 fireEvent.click(screen.getByRole('button',{name:'Compare Nova’s speech'}))
 await waitFor(()=>expect(screen.getByText('+0.30 (15.0%)')).toBeTruthy())
 expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toEqual({speed:1.15})
 expect(container.querySelectorAll('audio')).toHaveLength(2)
 expect(screen.getAllByText('Unavailable').length).toBeGreaterThan(0)
})
