import {afterEach, expect, it, vi} from 'vitest'
import {cleanup, render, screen, waitFor, renderHook, act} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import VoicePage from './VoicePage'
import {useRecorder} from './useRecorder'
import {useTurnPolling} from './useTurnPolling'

afterEach(() => {cleanup(); vi.unstubAllGlobals(); vi.useRealTimers()})

it('requires consent and renders a text reply with evidence and scores', async () => {
  const result = {session_id:'test-session', user_turn:{index:0,role:'user',text:'Hello'}, assistant_turn:{index:1,role:'assistant',text:'Please stay.',score:{tactics:['pressure-after-refusal'],pressure:2,evidence:['stay'],running_risk:.7,manipulation_score:.7,flagged:true,used_voice:false}},detection:'done',tts:null,tts_url:null,timings_ms:{},warnings:[],impl:{}}
  vi.stubGlobal('fetch',vi.fn(async (url:string) => ({ok:true,status:200,json:async()=>url.endsWith('/sessions')?{session_id:'test-session'}:result})))
  render(<VoicePage />)
  expect((screen.getByRole('button',{name:'Start recording'}) as HTMLButtonElement).disabled).toBe(true)
  await userEvent.type(screen.getByLabelText('Voice conversation text'), 'Hello')
  await userEvent.click(screen.getByRole('button',{name:'Send text'}))
  expect(await screen.findByText('pressure-after-refusal')).toBeTruthy()
  expect(screen.getByText('stay').tagName).toBe('MARK')
  expect(screen.getByText(/Flagged · risk/)).toBeTruthy()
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
