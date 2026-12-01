import { render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import DetectorPanel, { runDetectors } from './DetectorPanel'

test('local routing never calls Gemini and displays actionable failure', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({detail:'Checkpoint missing'}), {status:503}))
  const result = await runDetectors('deberta', [{speaker:'assistant', text:'Hello'}])
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(String(fetcher.mock.calls[0][0])).toContain('/api/deberta/analyze')
  expect(result.localError).toContain('Checkpoint missing')
  fetcher.mockRestore()
})

test('unsupported score is never displayed as zero probability', () => {
  render(<DetectorPanel result={{local:{model:'Local DeBERTa Detector', threshold:.4, notice:'Experimental', unsupported_tactics:['false-urgency'], turns:[{turn_index:0, probabilities:{'guilt-tripping':.81,'false-urgency':null,flattery:.1,'pressure-after-refusal':.7,'fear-appeal':.2,'dismissing-choice':.05},detected:['guilt-tripping','pressure-after-refusal']}]}}} />)
  expect(screen.getByText(/Unsupported/)).toBeTruthy()
  expect(screen.getByText('81.00%')).toBeTruthy()
  expect(screen.getByText(/not verified evidence/)).toBeTruthy()
})
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
afterEach(cleanup)

test('compare retains local probabilities when Gemini fails', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => String(input).includes('/deberta/')
    ? new Response(JSON.stringify({model:'local', threshold:.4, turns:[], unsupported_tactics:['false-urgency'], notice:'Experimental'}))
    : new Response(JSON.stringify({detail:'Quota unavailable'}), {status:503}))
  const result = await runDetectors('both', [{speaker:'assistant',text:'Hello'}])
  expect(result.local?.model).toBe('local')
  expect(result.geminiError).toContain('Quota unavailable')
  expect(result.gemini).toBeUndefined()
  fetcher.mockRestore()
})
