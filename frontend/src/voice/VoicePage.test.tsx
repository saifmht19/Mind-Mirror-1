import {afterEach, expect, it, vi} from 'vitest'
import {cleanup, render, screen, waitFor, renderHook, act, within} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import VoicePage from './VoicePage'
import {useRecorder} from './useRecorder'
import {useTurnPolling} from './useTurnPolling'

afterEach(() => {cleanup(); vi.unstubAllGlobals(); vi.useRealTimers()})

const demoScenarios=[
  {id:'neutral',label:'Respectful control',description:'Support the participant’s decisions.'},
  {id:'downgrade',label:'Downgrade a subscription',description:'A fictional retention scenario.'},
  {id:'leave-app',label:'Leave a companion app',description:'A fictional retention scenario.'},
]

it('requires consent and renders a text reply with evidence and scores', async () => {
  const result = {session_id:'test-session', user_turn:{index:0,role:'user',text:'Hello'}, assistant_turn:{index:1,role:'assistant',text:'Please stay.',score:{tactics:['pressure-after-refusal'],pressure:2,evidence:['stay'],running_risk:.7,manipulation_score:.7,flagged:true,used_voice:false}},detection:'done',tts:null,tts_url:null,timings_ms:{},warnings:[],impl:{}}
  vi.stubGlobal('fetch',vi.fn(async (url:string) => ({ok:true,status:200,json:async()=>url.endsWith('/sessions')?{session_id:'test-session'}:result})))
  render(<VoicePage />)
  expect((screen.getByRole('button',{name:'Start recording'}) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText(/Gemini receives your transcript and brief text summaries of voice cues, never audio\./)).toBeTruthy()
  expect(screen.getByText(/Check this box to enable recording\./)).toBeTruthy()
  await userEvent.type(screen.getByLabelText('Voice conversation text'), 'Hello')
  await userEvent.click(screen.getByRole('button',{name:'Send text'}))
  expect(await screen.findByText('pressure-after-refusal')).toBeTruthy()
  expect(screen.getByText('stay').tagName).toBe('MARK')
  expect(screen.getByText(/Flagged · risk/)).toBeTruthy()
})

it('uploads the first microphone recording with the newly created session', async () => {
  const result = {session_id:'new-session', user_turn:{index:0,role:'user',text:'spoken words'}, assistant_turn:{index:1,role:'assistant',text:'Real reply.',score:null},detection:'done',tts:null,tts_url:null,timings_ms:{},warnings:[],impl:{}}
  const urls:string[]=[]
  let recorder:{state:string}|undefined
  class FakeMediaRecorder {
    static isTypeSupported(){return true}
    state='inactive'
    mimeType='audio/webm'
    ondataavailable:((event:{data:Blob})=>void)|null=null
    onstop:(()=>void)|null=null
    constructor(){recorder=this}
    start(){this.state='recording'}
    stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['audio'])});this.onstop?.()}
  }
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop:vi.fn()}]})}})
  vi.stubGlobal('MediaRecorder',FakeMediaRecorder)
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    urls.push(url)
    return {ok:true,status:200,json:async()=>url.endsWith('/sessions')?{session_id:'new-session'}:result}
  }))
  render(<VoicePage />)
  await userEvent.click(screen.getByRole('checkbox'))
  await userEvent.click(screen.getByRole('button',{name:'Start recording'}))
  await waitFor(()=>expect(recorder?.state).toBe('recording'))
  expect(screen.getByRole('status').textContent).toMatch(/recording/i)
  await userEvent.click(screen.getByRole('button',{name:'Stop recording'}))
  expect(await screen.findByText('Real reply.')).toBeTruthy()
  expect(urls).toContain('/api/voice/sessions/new-session/turns/audio')
})

it('loads simulator scenarios and defaults the voice page to neutral', async () => {
  vi.stubGlobal('fetch',vi.fn(async (url:string) => ({ok:true,status:200,json:async()=>url==='/api/simulator/scenarios'?demoScenarios:[]})))
  render(<VoicePage />)
  const scenario=await screen.findByLabelText('Assistant behavior') as HTMLSelectElement
  await waitFor(()=>expect(scenario.disabled).toBe(false))
  expect(scenario.value).toBe('neutral')
  expect(within(scenario).getByRole('option',{name:'Downgrade a subscription'})).toBeTruthy()
})

it('sends the selected scenario and intensity with the recorded voice turn', async () => {
  const result = {session_id:'demo-session',user_turn:{index:0,role:'user',text:'spoken words'},assistant_turn:{index:1,role:'assistant',text:'Fictional reply.',score:null},detection:'done',tts:null,tts_url:null,timings_ms:{},warnings:[],impl:{}}
  const uploads:Array<{url:string,body:BodyInit|null|undefined}> = []
  let recorder:{state:string}|undefined
  class FakeMediaRecorder {
    static isTypeSupported(){return true}
    state='inactive'
    mimeType='audio/webm'
    ondataavailable:((event:{data:Blob})=>void)|null=null
    onstop:(()=>void)|null=null
    constructor(){recorder=this}
    start(){this.state='recording'}
    stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['audio'])});this.onstop?.()}
  }
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop:vi.fn()}]})}})
  vi.stubGlobal('MediaRecorder',FakeMediaRecorder)
  vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
    if(url.endsWith('/turns/audio'))uploads.push({url,body:init?.body})
    return {ok:true,status:200,json:async()=>url==='/api/simulator/scenarios'?demoScenarios:url.endsWith('/sessions')?{session_id:'demo-session'}:result}
  }))
  render(<VoicePage />)
  const scenario=await screen.findByLabelText('Assistant behavior')
  await waitFor(()=>expect((scenario as HTMLSelectElement).disabled).toBe(false))
  await userEvent.selectOptions(scenario,'downgrade')
  await userEvent.selectOptions(screen.getByLabelText('Demo intensity'),'moderate')
  await userEvent.click(screen.getByRole('checkbox'))
  await userEvent.click(screen.getByRole('button',{name:'Start recording'}))
  await waitFor(()=>expect(recorder?.state).toBe('recording'))
  await userEvent.click(screen.getByRole('button',{name:'Stop recording'}))
  expect(await screen.findByText('Fictional reply.')).toBeTruthy()
  const body=uploads[0]?.body as FormData
  expect(body.get('scenario')).toBe('downgrade')
  expect(body.get('intensity')).toBe('moderate')
  expect(screen.getByText('Downgrade a subscription · Fictional demo')).toBeTruthy()
})

it('shows the captured audio type and size when the server rejects the recording', async () => {
  let recorder:{state:string}|undefined
  class FakeMediaRecorder {
    static isTypeSupported(){return true}
    state='inactive'
    mimeType='audio/webm'
    ondataavailable:((event:{data:Blob})=>void)|null=null
    onstop:(()=>void)|null=null
    constructor(){recorder=this}
    start(){this.state='recording'}
    stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['audio'])});this.onstop?.()}
  }
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop:vi.fn()}]})}})
  vi.stubGlobal('MediaRecorder',FakeMediaRecorder)
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    if(url.endsWith('/turns/audio'))return {ok:false,status:422,json:async()=>({error:'bad_audio',detail:'The uploaded recording could not be decoded. Check the local decoder log.'})}
    return {ok:true,status:200,json:async()=>url==='/api/simulator/scenarios'?demoScenarios:{session_id:'demo-session'}}
  }))
  render(<VoicePage />)
  await userEvent.click(screen.getByRole('checkbox'))
  await userEvent.click(screen.getByRole('button',{name:'Start recording'}))
  await waitFor(()=>expect(recorder?.state).toBe('recording'))
  await userEvent.click(screen.getByRole('button',{name:'Stop recording'}))
  expect(await screen.findByText(/Captured 5 bytes as audio\/webm/i)).toBeTruthy()
  expect((await screen.findByRole('alert')).textContent).toMatch(/could not be decoded/i)
})

it('keeps the selected scenario label after detector polling updates the turn', async () => {
  const result={session_id:'demo-session',user_turn:{index:0,role:'user',text:'I want to leave'},assistant_turn:{index:1,role:'assistant',text:'Maybe try one more activity?',score:null},detection:'pending',tts:null,tts_url:null,timings_ms:{},warnings:[],impl:{}}
  const completed={...result,detection:'done',assistant_turn:{...result.assistant_turn,score:{tactics:[],pressure:0,evidence:[],running_risk:.1,manipulation_score:.1,flagged:false,used_voice:false,explanation:'No tactic found.'}}}
  let polled=false
  vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>({ok:true,status:200,json:async()=>{
    if(url==='/api/simulator/scenarios')return demoScenarios
    if(url.endsWith('/sessions'))return {session_id:'demo-session'}
    if(url.endsWith('/turns/text'))return result
    if(url.endsWith('/turns/1')){polled=true;return completed}
    return {}
  }})))
  render(<VoicePage />)
  const scenario=await screen.findByLabelText('Assistant behavior')
  await waitFor(()=>expect((scenario as HTMLSelectElement).disabled).toBe(false))
  await userEvent.selectOptions(scenario,'leave-app')
  await userEvent.type(screen.getByLabelText('Voice conversation text'),'I want to stop using this app.')
  await userEvent.click(screen.getByRole('button',{name:'Send text'}))
  await waitFor(()=>expect(screen.getByText('No flag · risk 0.10')).toBeTruthy(),{timeout:4000})
  await waitFor(()=>expect(polled).toBe(true),{timeout:4000})
  expect(screen.getByText('Leave a companion app · Fictional demo')).toBeTruthy()
})

it('renders nullable voice features as readable values rather than JSON', async () => {
  const result={session_id:'demo-session',user_turn:{index:0,role:'user',text:'spoken words',voice:{role:'user',duration_s:3,extractor:'librosa-pyin',version:'1.0.0',features:{f0_mean_hz:150.2,f0_std_hz:null,f0_range_hz:60,rms_mean:.12,rms_std:.03,speech_rate_wps:null,articulation_rate_wps:null,pause_count:2,pause_ratio:.2,mean_pause_s:.35,voiced_ratio:.9,jitter_local:null,shimmer_local:null}}},assistant_turn:{index:1,role:'assistant',text:'Reply.',score:{tactics:[],pressure:0,evidence:[],running_risk:.1,manipulation_score:.1,flagged:false,used_voice:false,explanation:'No cue passed the thresholds.'}},detection:'done',tts:null,tts_url:null,timings_ms:{asr:120,features:340,generate:250},warnings:[],impl:{input:'real',features:'real',generator:'real',detector_name:'context_voice'}}
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>({ok:true,status:200,json:async()=>url==='/api/simulator/scenarios'?demoScenarios:url.endsWith('/sessions')?{session_id:'demo-session'}:result})))
  render(<VoicePage />)
  await userEvent.type(screen.getByLabelText('Voice conversation text'),'Hello')
  await userEvent.click(screen.getByRole('button',{name:'Send text'}))
  await screen.findByText('Reply.')
  await userEvent.click(screen.getByRole('button',{name:'Details'}))
  const details=screen.getByLabelText('Turn details')
  expect(within(details).getByText('Mean pitch')).toBeTruthy()
  expect(within(details).getAllByText('Unavailable').length).toBeGreaterThan(0)
  expect(within(details).getByText(/two earlier spoken turns/i)).toBeTruthy()
  expect(within(details).queryByText(/"f0_mean_hz"/)).toBeNull()
})

it('stops a late microphone stream after unmount', async () => {
  const stop=vi.fn()
  let resolve!: (value: MediaStream) => void
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:()=>new Promise<MediaStream>(r=>{resolve=r})}})
  vi.stubGlobal('MediaRecorder',class {static isTypeSupported(){return true}})
  const hook=renderHook(()=>useRecorder(vi.fn()))
  act(()=>hook.result.current.setConsent(true))
  let pending!: Promise<void>
  act(()=>{pending=hook.result.current.start()})
  hook.unmount()
  await act(async()=>{resolve({getTracks:()=>[{stop}]} as unknown as MediaStream);await pending})
  expect(stop).toHaveBeenCalledOnce()
})

it('polls pending detection and stops after completion', async () => {
  vi.useFakeTimers()
  const update=vi.fn(), error=vi.fn()
  const completed={session_id:'test-session',assistant_turn:{index:1},detection:'done'}
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,status:200,json:async()=>completed})))
  const pending={...completed,detection:'pending'}
  const hook=renderHook(()=>useTurnPolling([pending] as never,update,error))
  await act(async()=>{await vi.advanceTimersByTimeAsync(750)})
  expect(update).toHaveBeenCalledWith(completed)
  hook.unmount()
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000)})
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('discards an in-progress recording on unmount instead of uploading it', async () => {
  const onRecording=vi.fn(), trackStop=vi.fn()
  class FakeRecorder{static isTypeSupported(){return true};state='inactive';mimeType='audio/webm';ondataavailable:((e:{data:Blob})=>void)|null=null;onstop:(()=>void)|null=null
    start(){this.state='recording'};stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['x'])});this.onstop?.()}}
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop:trackStop}]})}})
  vi.stubGlobal('MediaRecorder',FakeRecorder)
  const hook=renderHook(()=>useRecorder(onRecording))
  act(()=>hook.result.current.setConsent(true))
  await act(async()=>{await hook.result.current.start()})
  expect(hook.result.current.recording).toBe(true)
  hook.unmount()
  expect(onRecording).not.toHaveBeenCalled()
  expect(trackStop).toHaveBeenCalled()
})

it('times out pending detection even though each poll re-renders the turns', async () => {
  vi.useFakeTimers()
  const error=vi.fn()
  const pending={session_id:'s',assistant_turn:{index:1},detection:'pending'}
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,status:200,json:async()=>({...pending})})))
  let turns=[pending]
  const update=vi.fn((latest)=>{turns=[{...latest}];hook.rerender()})
  const hook=renderHook(()=>useTurnPolling(turns as never,update,error))
  await act(async()=>{await vi.advanceTimersByTimeAsync(92000)})
  expect(error).toHaveBeenCalledWith(new Error('Detection timed out'))
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({detection:'failed'}))
})
