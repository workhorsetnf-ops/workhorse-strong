// @vitest-environment jsdom
// Update 201: clients can go back into a workout and fix what they logged.
import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { addDays } from '../src/lib/dashboard'

let sb
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) },
  rpc: async () => ({ data: null, error: null }),
  auth: { getSession: async () => ({ data: { session: null } }) },
  storage: { from: () => loose({}) },
  channel: () => loose({ subscribe: () => ({}) }), removeChannel: () => {},
} }))
vi.mock('../src/context/AuthContext', () => { const auth = { profile: { id: 'me', role: 'client', full_name: 'Devin R' }, programsLocked: false }; return { useAuth: () => auth } })
vi.mock('../src/lib/push', () => ({ callApi: async () => ({}) }))

import ClientTraining, { pickSessionDate } from '../src/pages/client/ClientTraining'
import { saveSet, deleteSet, readPending, flushPending, withPending } from '../src/lib/saveQueue'
globalThis.IS_REACT_ACT_ENVIRONMENT = true

// ---------- which date a session opens on ----------
const pick = (picked, logDates, today = '2026-12-02') => pickSessionDate({ picked, today, logDates, addDays })

test('opened normally: today when nothing is logged anywhere', () => {
  expect(pick(null, [])).toBe('2026-12-02')
})
test('opened normally: logged earlier this week and not today = go back to fix that day', () => {
  expect(pick(null, ['2026-11-30', '2026-11-23'])).toBe('2026-11-30')
})
test('opened normally: something logged today wins', () => {
  expect(pick(null, ['2026-11-30', '2026-12-02'])).toBe('2026-12-02')
})
test('opened normally: last week\'s log does not hijack this week', () => {
  expect(pick(null, ['2026-11-26'])).toBe('2026-12-02')
})
test('tapped a past date: that date, snapping to the day it was really logged that week', () => {
  expect(pick('2026-11-23', ['2026-11-23'])).toBe('2026-11-23')
  expect(pick('2026-11-23', ['2026-11-25'])).toBe('2026-11-25')   // did Monday's workout on Wednesday
  expect(pick('2026-11-23', [])).toBe('2026-11-23')               // never logged: log it late for that day
})
test('tapped today or a future date: today', () => {
  expect(pick('2026-12-02', ['2026-11-30'])).toBe('2026-12-02')
  expect(pick('2026-12-05', [])).toBe('2026-12-02')
})

// ---------- clearing a set removes it, online or not ----------
const mem = new Map()
const store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) }
test('deleteSet removes the row; offline it waits on the phone and hides the server copy', async () => {
  const saved = globalThis.localStorage
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true })
  mem.clear()
  const q = makeSb({ workout_logs: [{ client_id: 'me', exercise_id: 'e1', set_number: 4, logged_date: '2026-11-30', weight: 225, reps: 5 }] })
  const row = { client_id: 'me', exercise_id: 'e1', set_number: 4, logged_date: '2026-11-30' }
  const offline = { from: () => ({ delete: () => { throw new TypeError('Failed to fetch') } }) }
  expect((await deleteSet(offline, row)).ok).toBe(false)
  expect(readPending('me')).toHaveLength(1)
  expect(withPending(q.db.workout_logs, readPending('me'))).toHaveLength(0)
  expect(await flushPending(q, 'me')).toBe(0)
  expect(q.db.workout_logs).toHaveLength(0)
  // and a normal save afterwards still works
  expect((await saveSet(q, { ...row, weight: 225, reps: 6 })).ok).toBe(true)
  expect(q.db.workout_logs).toHaveLength(1)
  Object.defineProperty(globalThis, 'localStorage', { value: saved, configurable: true })
})

// ---------- on screen ----------
const MON = '2026-11-30', WED = '2026-12-02', LAST_MON = '2026-11-23'
function world(logs) {
  return makeSb({
    program_assignments: [{ id: 'as1', client_id: 'me', program_id: 'p1', week_mode: 'auto', start_date: MON, current_week: 1, programs: { id: 'p1', name: 'TORSO/LIMBS', notes: '', weeks: 4 } }],
    programs: [{ id: 'p1', name: 'TORSO/LIMBS', notes: '' }],
    program_blocks: [{ id: 'b1', program_id: 'p1', name: 'Block 1', weeks: 4, position: 0 }],
    program_days: [{ id: 'd1', block_id: 'b1', day_number: 1, day_label: 'Torso A', position: 0, track: 'exercise' }],
    program_exercises: [{ id: 'x1', day_id: 'd1', name: 'Smith Machine Bench Press', letter: 'A', sets: 3, reps: '6-8', rir: '2', position: 0, week_targets: [] }],
    exercise_library: [], exercise_alternatives: [], exercise_swaps: [], exercise_block_swaps: [], exercise_missed: [],
    workout_logs: logs,
  })
}
const log = (date, set, weight, reps) => ({ client_id: 'me', exercise_id: 'x1', exercise_name: 'Smith Machine Bench Press', set_number: set, weight, reps, rir: null, logged_date: date, logged_at: date + 'T18:00:00Z' })
const tick = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const btn = (el, text) => [...el.querySelectorAll('button')].find(b => b.textContent.trim() === text || b.textContent.includes(text))
const weights = el => [...el.querySelectorAll('input')].filter(i => i.getAttribute('inputmode') === 'decimal' || i.type === 'number').map(i => i.value)
function type(input, value) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true }))
}
const menu = async (el, label) => { await act(async () => [...el.querySelectorAll('button')].find(b => b.textContent.includes('Workout options')).click()); await act(async () => [...el.querySelectorAll('button')].find(b => b.textContent.startsWith(label)).click()) }   // Update 220: extras live in one menu
async function mountTrain(state = { targetDayId: 'd1' }) {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[{ pathname: '/app/training', state }]}><ClientTraining /></MemoryRouter>) })
  for (let i = 0; i < 4; i++) await tick()
  await menu(el, '☰ List'); await tick()
  for (let i = 0; i < 3; i++) await tick()
  return el
}
const inputFor = (el, value) => [...el.querySelectorAll('input')].find(i => i.value === String(value))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(WED + 'T12:00:00'))
  document.body.innerHTML = ''
  try { localStorage.clear() } catch { /* fine */ }
})
afterEach(() => vi.useRealTimers())

test('reopening Monday\'s workout on Wednesday edits Monday, and clearing a set removes it', async () => {
  sb = world([log(MON, 1, 225, 8), log(MON, 2, 225, 7), log(MON, 4, 135, 5), log(LAST_MON, 1, 215, 8)])
  const el = await mountTrain()
  expect(el.textContent).toContain('Editing Monday')
  expect(inputFor(el, 225)).toBeTruthy()
  // the extra set logged by mistake (set 4 of 3) shows so it can be fixed
  expect(inputFor(el, 135)).toBeTruthy()

  // fix set 2's reps: saves to MONDAY, not today
  await act(async () => type(inputFor(el, 7), '9')); await tick(1100)
  const set2 = sb.db.workout_logs.filter(r => r.set_number === 2)
  expect(set2).toHaveLength(1)
  expect(set2[0]).toMatchObject({ logged_date: MON, reps: 9 })
  expect(sb.db.workout_logs.some(r => r.logged_date === WED)).toBe(false)

  // wipe the mistaken set 4: gone from the log
  await act(async () => type(inputFor(el, 135), '')); await act(async () => type(inputFor(el, 5), '')); await tick(1100)
  expect(sb.db.workout_logs.filter(r => r.logged_date === MON).map(r => r.set_number).sort()).toEqual([1, 2])

  // last week's numbers are untouched
  expect(sb.db.workout_logs.find(r => r.logged_date === LAST_MON).weight).toBe(215)

  // "Log it as today instead": blank form, saves go to today
  await act(async () => btn(el, 'Log it as today instead').click()); await tick(); await tick()
  expect(el.textContent).not.toContain('Editing Monday')
  expect(inputFor(el, 225)).toBeFalsy()
})

test('a normal day opens on today with no editing banner', async () => {
  sb = world([log(LAST_MON, 1, 215, 8)])
  const el = await mountTrain()
  expect(el.textContent).not.toContain('Editing')
  expect(inputFor(el, 215)).toBeFalsy()   // last week shows as "last time", not as today's numbers
})

test('opening a past session from the Calendar page logs it for that day', async () => {
  sb = world([])
  const el = await mountTrain({ targetDayId: 'd1', targetBlockId: 'b1', targetWeek: 1, targetDate: MON })
  expect(el.textContent).toContain('Editing Monday')
})
