// @vitest-environment jsdom
// Update 241: on the coach calendar a workout done on another day that week shows
// its name on the day it was done, and its planned day says so instead of "missed".
import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { addDays } from '../src/lib/dashboard'
import { doneAnotherDay } from '../src/lib/workspace'

let sb
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) },
  rpc: async () => ({ data: [], error: null }),
  auth: { getSession: async () => ({ data: { session: null } }) },
  storage: { from: () => loose({}) }, channel: () => loose({ subscribe: () => ({}) }), removeChannel: () => {},
} }))
const auth = { profile: { id: 'coach1', role: 'coach' }, inboxId: 'coach1' }
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../src/lib/push', () => ({ notifyEvent: () => {}, callApi: async () => ({}) }))
window.scrollTo = () => {}
globalThis.confirm = () => true
window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })

import ClientWorkspace from '../src/pages/coach/ClientWorkspace'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const tick = (ms = 25) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const monday = '2026-12-07'

function world() {
  // Lower on Monday and Wednesday of every week, Upper on Friday
  const days = [[1, 'Lower'], [3, 'Upper'], [5, 'Full Body']].map(([n, label], i) => ({ id: 'd' + n, block_id: 'b1', program_id: 'p1', day_number: n, day_label: label, position: i, track: 'exercise' }))
  return makeSb({
    profiles: [{ id: 'coach1', role: 'coach', full_name: 'Anthony Henry' },
      { id: 'c1', role: 'client', full_name: 'Nero DelRey', phase: 'cut', goal: 'TV ready', equipment: ['Barbell'], goals: [], tags: [] }],
    program_assignments: [{ id: 'as1', client_id: 'c1', program_id: 'p1', week_mode: 'auto', start_date: addDays(monday, -28), current_week: 1, programs: { id: 'p1', name: 'Full Body', weeks: 12 } }],
    programs: [{ id: 'p1', name: 'Full Body' }],
    program_blocks: [{ id: 'b1', program_id: 'p1', name: 'Block 1', weeks: 12, position: 0 }],
    program_days: days,
    program_exercises: [
      { id: 'x1', day_id: 'd1', name: 'Back Squat', letter: 'A1', sets: 3, reps: '5', rir: '2', progression_type: 'rir', position: 0, week_targets: [] },
      { id: 'x2', day_id: 'd1', name: 'Box Jump', letter: 'A2', sets: 3, reps: '3-5', rir: '4+', progression_type: 'rir', position: 1, week_targets: [] },
      { id: 'x3', day_id: 'd3', name: 'Bench Press', letter: 'A', sets: 3, reps: '8', rir: '1', progression_type: 'rir', position: 0, week_targets: [] },
      { id: 'x5', day_id: 'd5', name: 'Deadlift', letter: 'A', sets: 3, reps: '5', rir: '2', progression_type: 'rir', position: 0, week_targets: [] },
    ],
    // trained last Monday's Lower; skipped last Wednesday
    workout_logs: [{ client_id: 'c1', exercise_id: 'x1', set_number: 1, weight: 225, reps: 5, logged_date: addDays(monday, -7), logged_at: addDays(monday, -7) + 'T12:00:00', session_track: 'exercise' }],
    session_moves: [], exercise_missed: [], daily_logs: [{ client_id: 'c1', log_date: addDays(monday, -7), weight: 210.5, steps: 9000, nutrition_hit: true }],
    program_rotations: [], session_feedback: [], exercise_comments: [], client_maxes: [],
    consultation_templates: [{ id: 't1', name: 'Initial Consultation', body: 'Goals\n- What are you after?', position: 0 }],
    consultations: [], coach_notes: [], messages: [], checkins: [], client_documents: [],
  })
}
async function mount(path) {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/coach/client/:clientId" element={<ClientWorkspace />} /></Routes></MemoryRouter>) })
  for (let i = 0; i < 6; i++) await tick()
  return el
}
// a fixed Sunday, so the week being checked is always the current, unfolded one
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-13T12:00:00')); sb = world(); document.body.innerHTML = '' })
afterEach(() => vi.useRealTimers())

const MON = monday, WED = addDays(monday, 2), FRI = addDays(monday, 4), SAT = addDays(monday, 5)
const log = (exercise_id, date) => ({ client_id: 'c1', exercise_id, set_number: 1, weight: 100, reps: 5, logged_date: date, logged_at: date + 'T12:00:00', session_track: 'exercise' })
const day = (el, d) => el.querySelector(`[data-date="${d}"]`)

test('Friday\'s workout done Saturday: named on Saturday, "Done Saturday" on Friday, nothing red', async () => {
  sb.db.workout_logs = [log('x1', MON), log('x3', WED), log('x5', SAT)]
  const el = await mount('/coach/client/c1')
  const sat = day(el, SAT).querySelector('[data-session="Full Body"]')
  expect(sat.dataset.state).toBe('done')
  expect(sat.textContent).toContain('Planned for Friday'); expect(sat.textContent).toContain('Deadlift')
  expect(day(el, SAT).textContent).not.toContain('Not on the schedule')
  expect(day(el, FRI).querySelector('[data-session]')).toBe(null)
  expect(day(el, FRI).querySelector('[data-done-elsewhere="Full Body"]').textContent).toContain('Done Saturday')
  expect(day(el, MON).querySelector('[data-session="Lower"]').dataset.state).toBe('done')
})
test('never done stays missed, and training that matches nothing still says so', async () => {
  sb.db.workout_logs = [log('x1', MON), log('x3', WED), log('gone', SAT)]
  const el = await mount('/coach/client/c1')
  expect(day(el, FRI).querySelector('[data-session="Full Body"]').dataset.state).toBe('missed')
  expect(day(el, SAT).textContent).toContain('Not on the schedule')
})
test('two workouts swapped between days: both named, neither missed', async () => {
  sb.db.workout_logs = [log('x3', MON), log('x1', WED), log('x5', FRI)]
  const el = await mount('/coach/client/c1')
  expect(day(el, MON).querySelector('[data-session="Upper"]').dataset.state).toBe('done')
  expect(day(el, MON).querySelector('[data-done-elsewhere="Lower"]').textContent).toContain('Done Wednesday')
  expect(day(el, WED).querySelector('[data-session="Lower"]').dataset.state).toBe('done')
  expect(el.querySelectorAll(`[data-date="${MON}"] [data-state="missed"], [data-date="${WED}"] [data-state="missed"]`)).toHaveLength(0)
})
test('matching: one makes up for one, and a repeat of a finished workout is not a make-up', () => {
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i)), A = { id: 'A', day_label: 'A' }
  const on = d => (d === MON || d === WED ? [A] : [])
  const ex = { A: [{ id: 'a' }] }
  expect(doneAnotherDay(week, on, new Set([`a|${SAT}`]), ex)).toEqual({ doneOn: { [`A|${MON}`]: SAT }, extra: { [SAT]: [{ s: A, planned: MON }] } })
  expect(doneAnotherDay(week, on, new Set([`a|${MON}`, `a|${WED}`, `a|${SAT}`]), ex)).toEqual({ doneOn: {}, extra: { [SAT]: [{ s: A, planned: null }] } })
  expect(doneAnotherDay(week, on, new Set([`a|${MON}`, `a|${WED}`]), ex)).toEqual({ doneOn: {}, extra: {} })
})
