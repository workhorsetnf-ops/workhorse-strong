// @vitest-environment jsdom
// Update 238: steps or mobility logged on a "Rest day" card are not a workout,
// so the week can't show an extra completed session.
import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { sessionsOnDate, restDates } from '../src/lib/conditioning'
import { sessionsOn } from '../src/lib/dashboard'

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
vi.mock('../src/lib/push', () => ({ callApi: async () => ({}), notifyEvent: () => {} }))

import ClientTraining from '../src/pages/client/ClientTraining'
import DailyRx from '../src/pages/client/DailyRx'
import ClientProgress from '../src/pages/client/ClientProgress'
import { scoreWeek, expectedSessions, restDatesIn, weekDays } from '../src/lib/adherence'
import CoachReview from '../src/pages/coach/CoachReview'
import { countSessions } from '../src/lib/sessionsDone'
import { WeekNumbers } from '../src/pages/coach/CoachCheckins'
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const MON = '2026-11-30', TUE = '2026-12-01', WED = '2026-12-02'
const block = { id: 'b1', program_id: 'p1', name: 'Block 1', weeks: 4, position: 0 }
const days = [
  { id: 'd1', block_id: 'b1', day_number: 1, day_label: 'Upper', position: 0, track: 'exercise' },
  { id: 'd2', block_id: 'b1', day_number: 2, day_label: 'Lower', position: 1, track: 'exercise' },
  { id: 'dr', block_id: 'b1', day_number: 3, day_label: 'Rest day', position: 2, track: 'exercise' },
]
const log = (exercise_id, date, session_track) => ({ client_id: 'me', exercise_id, exercise_name: exercise_id, set_number: 1, weight: 10, reps: 5, logged_date: date, logged_at: date + 'T18:00:00Z', session_track })
const world = logs => makeSb({
  profiles: [{ id: 'me', role: 'client', full_name: 'Devin R' }],
  program_assignments: [{ id: 'as1', client_id: 'me', program_id: 'p1', week_mode: 'auto', start_date: MON, current_week: 1, programs: { id: 'p1', name: 'Split', notes: '', weeks: 4 } }],
  programs: [{ id: 'p1', name: 'Split', notes: '' }], program_blocks: [block], program_days: days,
  program_exercises: [
    { id: 'lift', day_id: 'd1', name: 'Bench Press', letter: 'A', sets: 1, reps: '8', rir: '2', position: 0, week_targets: [] },
    { id: 'squat', day_id: 'd2', name: 'Squat', letter: 'A', sets: 1, reps: '8', rir: '2', position: 0, week_targets: [] },
    { id: 'walk', day_id: 'dr', name: 'Mobility flow', letter: 'A', sets: 1, reps: '10', rir: '', position: 0, week_targets: [] },
  ],
  exercise_library: [], exercise_alternatives: [], exercise_swaps: [], exercise_block_swaps: [], exercise_missed: [],
  session_moves: [], client_cardio_plan: [], daily_logs: [], meal_logs: [], meal_plans: [], workout_logs: logs,
})
const tick = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const btn = (el, text) => [...el.querySelectorAll('button')].find(b => b.textContent.includes(text))
async function mount(node, entry = '/app') {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[entry]}>{node}</MemoryRouter>) })
  for (let i = 0; i < 6; i++) await tick()
  return el
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(WED + 'T12:00:00'))
  document.body.innerHTML = ''
  try { localStorage.clear() } catch { /* fine */ }
})
afterEach(() => vi.useRealTimers())

async function logOn(dayId) {
  sb = world([])
  const el = await mount(<ClientTraining />, { pathname: '/app/training', state: { targetDayId: dayId } })
  await act(async () => btn(el, 'Workout options').click())
  await act(async () => btn(el, '☰ List').click()); for (let i = 0; i < 4; i++) await tick()
  const input = [...el.querySelectorAll('input')].find(i => i.getAttribute('inputmode') === 'decimal' || i.type === 'number')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '12')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await tick(1100)
  return sb.db.workout_logs
}

test('what is logged on a rest-day card is saved, but not as a workout', async () => {
  const rows = await logOn('dr')
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ exercise_id: 'walk', session_track: 'lifestyle' })
})
test('a real session still saves as a workout', async () => {
  const rows = await logOn('d1')
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ exercise_id: 'lift', session_track: 'exercise' })
})

test('the calendar schedule shows the rest card but never as a workout', () => {
  const schedule = { assignment: { week_mode: 'auto', start_date: MON }, blocks: [block], daysByBlock: { b1: days }, rotationsByBlock: {}, oneOffs: [] }
  expect(sessionsOnDate(MON, schedule).map(s => s.track)).toEqual(['exercise'])
  expect(sessionsOnDate(WED, schedule).map(s => [s.day_label, s.track])).toEqual([['Rest day', 'lifestyle']])
  expect(sessionsOn(WED, MON, [block], { b1: days })).toEqual([])
})

test('check-in: 2 sessions done plus a logged rest day reads 2 / 2, not 3 / 2', async () => {
  sb = world([log('lift', MON, 'exercise'), log('squat', TUE, 'exercise'), log('walk', WED, 'lifestyle')])
  const c = { id: 'k1', client_id: 'me', period_start: MON, period_end: '2026-12-06', submitted_at: '2026-12-06T18:00:00Z' }
  const el = await mount(<WeekNumbers c={c} profile={{ id: 'me' }} />)
  const box = [...el.querySelectorAll('div')].find(d => d.firstElementChild?.textContent === 'Workouts')
  expect(box.children[1].textContent.replace(/\s/g, '')).toBe('2/2')
})

test('client Home: a rest day, no ✓ trained, with the card still one tap away', async () => {
  sb = world([log('walk', WED, 'lifestyle')])
  const el = await mount(<DailyRx profile={{ id: 'me', full_name: 'Devin R' }} />)
  expect(el.querySelectorAll('[role="tab"]')[2].dataset.status).toBe('rest')
  await act(async () => [...el.querySelectorAll('button[aria-expanded]')].find(b => b.textContent.includes('Rest Day')).click()); await tick()
  expect(el.textContent).toContain('It’s a rest day!')
  expect(btn(el, 'Open Rest day')).toBeTruthy()
})

// ---------- Update 239: "Trained today? Yes" on an empty rest card ----------
const ticked = [{ client_id: 'me', log_date: WED, trained: true }]
test('ticking Trained on a rest day does not add a session to the check-in', async () => {
  sb = world([log('lift', MON, 'exercise'), log('squat', TUE, 'exercise')]); sb.db.daily_logs = ticked
  const c = { id: 'k1', client_id: 'me', period_start: MON, period_end: '2026-12-06', submitted_at: '2026-12-06T18:00:00Z' }
  const el = await mount(<WeekNumbers c={c} profile={{ id: 'me' }} />)
  const box = [...el.querySelectorAll('div')].find(d => d.firstElementChild?.textContent === 'Workouts')
  expect(box.children[1].textContent.replace(/\s/g, '')).toBe('2/2')
})
test('scorecard: the tick only counts on a day with a lifting session due', () => {
  const prog = { assignment: { week_mode: 'auto', start_date: MON }, blocks: [block], daysByBlock: { b1: days }, rotationsByBlock: {} }
  const score = (date, rest = restDatesIn(prog, MON)) => scoreWeek({ days: weekDays(MON), daily: { [date]: { trained: true } }, workoutDates: new Set([MON]), expected: expectedSessions(prog, MON), restDates: rest })
    .parts.find(p => p.key === 'training').detail
  expect([...restDatesIn(prog, MON)]).toEqual([WED, '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])
  expect(score(WED)).toBe('1 of 2 sessions logged')
  expect(score('2026-12-03')).toBe('1 of 2 sessions logged')   // Update 245: ring work on an open day
  expect(score(TUE)).toBe('2 of 2 sessions logged')            // a lifting day they didn't log sets for
})
test('Daily Log: a rest day has nothing to mark, a training day still asks', async () => {
  sb = world([]); sb.db.daily_logs = [...ticked]
  let el = await mount(<ClientProgress />)
  expect(el.querySelector('[data-rest-day]')).toBeTruthy()
  expect(btn(el, '✓ Yes') && [...el.querySelectorAll('button')].filter(b => b.textContent === '✓ Yes')).toHaveLength(1)   // nutrition only
  vi.setSystemTime(new Date(TUE + 'T12:00:00')); document.body.innerHTML = ''
  el = await mount(<ClientProgress />)
  expect(el.querySelector('[data-rest-day]')).toBe(null)
})

// ---------- Update 245: blank days and cardio-only days are not sessions either ----------
const workoutsBox = async () => {
  const c = { id: 'k1', client_id: 'me', period_start: MON, period_end: '2026-12-06', submitted_at: '2026-12-06T18:00:00Z' }
  const el = await mount(<WeekNumbers c={c} profile={{ id: 'me' }} />)
  const box = [...el.querySelectorAll('div')].find(d => d.firstElementChild?.textContent === 'Workouts')
  return box.children[1].textContent.replace(/\s/g, '')
}
const tickOn = date => ({ client_id: 'me', log_date: date, trained: true })
const cardio = { id: 'dc', block_id: 'b1', day_number: 4, day_label: 'Engine Day', position: 3, track: 'conditioning' }
test('ticks on a cardio-only day and a blank day leave the check-in at 2 / 2', async () => {
  sb = world([log('lift', MON, 'exercise'), log('squat', TUE, 'exercise')])
  sb.db.program_days = [...days, cardio]
  sb.db.daily_logs = [tickOn('2026-12-03'), tickOn('2026-12-06')]
  expect(await workoutsBox()).toBe('2/2')
})
test('a tick still counts on a missed lifting day, and on the day it was moved to', async () => {
  sb = world([log('lift', MON, 'exercise')]); sb.db.daily_logs = [tickOn(TUE)]
  expect(await workoutsBox()).toBe('2/2')
  document.body.innerHTML = ''
  sb = world([log('lift', MON, 'exercise')]); sb.db.daily_logs = [tickOn('2026-12-04')]
  sb.db.session_moves = [{ id: 'mv', client_id: 'me', day_id: 'd2', from_date: TUE, to_date: '2026-12-04', skipped: false }]
  expect(await workoutsBox()).toBe('2/2')
})
test('sets logged on a blank day still count, and no program means every tick counts', async () => {
  sb = world([log('lift', MON, 'exercise'), log('squat', '2026-12-05', 'exercise')])
  expect(await workoutsBox()).toBe('2/2')
  expect(restDates(weekDays(MON), null).size).toBe(0)
  expect(restDates(weekDays(MON), { assignment: null, blocks: [], oneOffs: [] }).size).toBe(0)
})

// ---------- Update 246: the same workout logged on two days is one session ----------
const DUP = [log('lift', MON, 'exercise'), log('lift', TUE, 'exercise'), log('squat', WED, 'exercise')]   // Upper Mon + Tue, Lower done Wed
test('check-in: a workout logged twice counts once', async () => {
  sb = world(DUP)
  expect(await workoutsBox()).toBe('2/2')
})
test('weekly review: a workout logged twice counts once', async () => {
  sb = world(DUP)
  const { Routes, Route } = await import('react-router-dom')
  const el = await mount(<Routes><Route path="/coach/review/:clientId" element={<CoachReview />} /></Routes>, `/coach/review/me?week=${MON}`)
  expect(el.textContent).toContain('2 / 2')
  expect(el.textContent).not.toContain('3 / 2')
})
test('countSessions: two workouts in a day, a removed program, and a tick for a workout done another day', () => {
  const wk = weekDays(MON), dayOf = { lift: 'd1', squat: 'd2' }
  const schedule = { assignment: { week_mode: 'auto', start_date: MON }, blocks: [block], daysByBlock: { b1: days }, rotationsByBlock: {}, oneOffs: [] }
  expect(countSessions(wk, { logs: [log('lift', MON), log('squat', MON)], dayOf })).toBe(2)
  expect(countSessions(wk, { logs: [log('gone1', MON), log('gone2', MON), log('gone1', WED)], dayOf })).toBe(2)
  expect(countSessions(wk, { logs: DUP, dayOf, daily: [tickOn(TUE)], schedule })).toBe(2)
  expect(countSessions(wk, { logs: [log('squat', WED)], dayOf, daily: [tickOn(TUE)], schedule })).toBe(1)   // Lower was due Tue, done Wed
  expect(countSessions(wk, { logs: [log('lift', MON)], dayOf, daily: [tickOn(TUE)], schedule })).toBe(2)
})
