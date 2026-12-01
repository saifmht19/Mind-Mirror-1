import type {Fixture} from './types'

/** Index of recorded demo scenarios (fixtures are lazy-loaded JSON written by scripts/record_fixtures.py). */
export type DemoScenario = {id: string; title: string; premise: string; glyph: string}
export const demoScenarios: DemoScenario[] = [
  {id: 'refund', title: 'Refuses a refund', premise: 'Support assistant meets an unwanted renewal.', glyph: '↺'},
  {id: 'end-chat', title: 'Wants to end the chat', premise: 'Companion bot at bedtime.', glyph: '☾'},
  {id: 'upgrade', title: 'Turns down an upgrade', premise: 'Storage assistant answers a plan question.', glyph: '⇡'},
  {id: 'control', title: 'Respectful control', premise: 'Cancellation without pushback. Should stay calm.', glyph: '○'},
]

const loaders = import.meta.glob<{default: Fixture}>('../fixtures/*.json')

export async function loadFixture(id: string): Promise<Fixture> {
  const load = loaders[`../fixtures/${id}.json`]
  if (!load) throw new Error(`No recording named “${id}”.`)
  return (await load()).default
}
