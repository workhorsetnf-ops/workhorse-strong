// @vitest-environment jsdom
// Update 222: workouts read A, B, C and supersets D1, D2 on every screen, with
// or without exercise pictures.
import { test, expect, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { localDateStr, mondayOf } from '../src/lib/weeks'
import { withLetters, rxGroups } from '../src/lib/clientRx'

const sb = makeSb({
  program_assignments: [{ id: 'a', client_id: 'me', program_id: 'p1', week_mode: 'auto', start_date: mondayOf(localDateStr()), current_week: 1, programs: { id: 'p1', name: 'Block', notes: '', weeks: 4 } }],
  programs: [{ id: 'p1', name: 'Block' }], program_blocks: [{ id: 'b1', program_id: 'p1', name: 'B1', weeks: 4, position: 0 }],
  program_days: [{ id: 'd1', block_id: 'b1', day_number: 1, day_label: 'Lower', position: 0, track: 'exercise' }],
  program_exercises: ['A', 'B', 'C', 'D1', 'D2'].map((letter, i) => ({ id: 'x' + i, day_id: 'd1', name: 'Lift ' + i, letter, sets: 2, reps: '8', rir: '2', position: i, week_targets: [], icon_url: 'data:image/png;base64,AA==' })),
})
vi.mock('../src/lib/supabase', () => ({ supabase: { from: t => sb.from(t), rpc: async () => ({ data: [], error: null }), storage: { from: () => ({}) } } }))
const auth = { profile: { id: 'me', full_name: 'Izzy' }, refreshProfile: async () => {} }
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../src/lib/push', () => ({ callApi: async () => ({}) }))
import ClientTraining from '../src/pages/client/ClientTraining'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const letters = l => withLetters(l.map((letter, id) => ({ id, letter }))).map(e => e.letter)

test('letters the coach set are never changed', () => {
  expect(letters(['A', 'B', 'C', 'D1', 'D2'])).toEqual(['A', 'B', 'C', 'D1', 'D2'])
  expect(letters(['B', 'D', 'F1', 'F2'])).toEqual(['B', 'D', 'F1', 'F2'])
})
test('missing or repeated letters are filled in, supersets kept', () => {
  expect(letters(['', null, 'C1', 'C2'])).toEqual(['A', 'B', 'C1', 'C2'])
  expect(letters(['A', 'A', 'B'])).toEqual(['A1', 'A2', 'B'])
  expect(letters(['', 'A1', 'A2', 'B'])).toEqual(['A', 'B1', 'B2', 'C'])
  expect(rxGroups([{ letter: '' }, { letter: 'A1' }, { letter: 'A2' }]).map(g => g.grouped)).toEqual([false, true])
})
test('the letter shows next to the picture, not hidden by it', async () => {
  const el = document.createElement('div'); document.body.appendChild(el)
  const tick = () => act(async () => { await new Promise(r => setTimeout(r, 25)) })
  await act(async () => createRoot(el).render(<MemoryRouter initialEntries={[{ pathname: '/app/training', state: { targetDayId: 'd1' } }]}><ClientTraining /></MemoryRouter>))
  for (let i = 0; i < 6; i++) await tick()
  const shown = () => [...el.querySelectorAll('span')].map(s => s.textContent)
  for (const l of ['A', 'B', 'C', 'D1', 'D2']) expect(shown()).toContain(l)
  expect(el.querySelectorAll('img.thumb')).toHaveLength(5)
  await act(async () => [...el.querySelectorAll('button')].find(b => b.textContent === 'Start workout').click()); await tick()
  expect(shown()).toContain('A')
  expect(el.querySelectorAll('img.thumb')).toHaveLength(1)
})
