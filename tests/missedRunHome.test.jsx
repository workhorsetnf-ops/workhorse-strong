// @vitest-environment jsdom
// Update 204: Needs Attention's "Missed workouts Nx in a row", end to end over
// the same schedule the client sees (program days + a coach rest day).
import { test, expect, vi } from 'vitest'
import { makeSb } from './helpers/fakeSupabase.js'
import { localDateStr, mondayOf } from '../src/lib/weeks'
import { addDays } from '../src/lib/dashboard'

let sb
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) },
  storage: { from: () => loose({}) }, channel: () => loose({ subscribe: () => ({}) }), removeChannel: () => {},
} }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'coach1', role: 'coach' } }) }))
vi.mock('../src/lib/push', () => ({ notifyEvent: () => {}, callApi: async () => ({}) }))
import { missedRuns, scheduleStats } from '../src/pages/coach/CoachHome'

test('every-day program, last trained 4 days ago = 3 in a row; a coach rest day doesn\'t count', async () => {
  const today = localDateStr()
  const days = [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: 'd' + n, block_id: 'b1', program_id: 'p1', day_number: n, day_label: 'Day ' + n, position: 0, track: 'exercise' }))
  const fourAgo = addDays(today, -4)
  const base = {
    program_assignments: [
      { id: 'a1', client_id: 'c1', program_id: 'p1', week_mode: 'auto', start_date: addDays(mondayOf(today), -21) },
      { id: 'a2', client_id: 'c2', program_id: 'p1', week_mode: 'paused', start_date: addDays(mondayOf(today), -21) },
    ],
    program_blocks: [{ id: 'b1', program_id: 'p1', name: 'B1', weeks: 12, position: 0 }],
    program_days: days, program_rotations: [],
    workout_logs: [{ client_id: 'c1', logged_date: fourAgo, logged_at: fourAgo + 'T12:00:00', session_track: 'exercise' }],
  }
  const clients = [{ id: 'c1', full_name: 'Anthony' }, { id: 'c2', full_name: 'Paused Guy' }]
  sb = makeSb({ ...base, session_moves: [] })
  const runs = await missedRuns(clients, base.program_assignments)
  expect(runs).toEqual({ c1: 3 })          // paused program: never flagged

  const yday = addDays(today, -1)
  const ydayId = 'd' + (((new Date(yday + 'T00:00:00').getDay() + 6) % 7) + 1)
  sb = makeSb({ ...base, session_moves: [{ client_id: 'c1', day_id: ydayId, from_date: yday, to_date: yday, skipped: true }] })
  expect((await missedRuns(clients, base.program_assignments)).c1).toBe(2)
})

// Update 207: with a big roster, set-level logs pass Supabase's 1,000-row cap.
// The rows past it used to vanish, so a client who trained yesterday showed as
// "Missed 3x in a row".
test('trained yesterday is never a missed run, however many rows the roster has', async () => {
  const today = localDateStr()
  const yday = addDays(today, -1)
  const days = [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: 'd' + n, block_id: 'b1', program_id: 'p1', day_number: n, day_label: 'Day ' + n, position: 0, track: 'exercise' }))
  const filler = Array.from({ length: 2500 }, (_, i) => ({ client_id: 'c2', logged_date: addDays(today, -2), logged_at: addDays(today, -2) + 'T10:00:' + String(i % 60).padStart(2, '0'), session_track: 'exercise' }))
  const assigns = [
    { id: 'a1', client_id: 'c1', program_id: 'p1', week_mode: 'auto', start_date: addDays(mondayOf(today), -21) },
    { id: 'a2', client_id: 'c2', program_id: 'p1', week_mode: 'auto', start_date: addDays(mondayOf(today), -21) },
  ]
  sb = makeSb({
    program_assignments: assigns, program_blocks: [{ id: 'b1', program_id: 'p1', name: 'B1', weeks: 12, position: 0 }],
    program_days: days, program_rotations: [], session_moves: [],
    workout_logs: [...filler, { client_id: 'c1', logged_date: yday, logged_at: yday + 'T18:00:00', session_track: 'exercise' }],
  })
  const runs = await missedRuns([{ id: 'c1', full_name: 'Devin' }, { id: 'c2', full_name: 'Busy' }], assigns)
  expect(runs.c1).toBe(0)
})

// Update 217: a client who does every scheduled session is at 100% with an
// unbroken streak; rest days never count against them.
test('opened client: exercise % and streak follow the schedule, not the calendar', async () => {
  const today = localDateStr()
  const start = addDays(mondayOf(today), -35)
  const dow = d => (new Date(d + 'T00:00:00').getDay() + 6) % 7 + 1
  const trained = Array.from({ length: 34 }, (_, i) => addDays(today, -1 - i)).filter(d => [1, 3, 5].includes(dow(d)))
  const assigns = [{ id: 'a1', client_id: 'c1', program_id: 'p1', week_mode: 'auto', start_date: start }]
  sb = makeSb({
    program_assignments: assigns, program_blocks: [{ id: 'b1', program_id: 'p1', name: 'B1', weeks: 12, position: 0 }],
    program_days: [1, 3, 5].map(n => ({ id: 'd' + n, block_id: 'b1', program_id: 'p1', day_number: n, day_label: 'Day ' + n, position: 0, track: 'exercise' })), program_rotations: [], session_moves: [],
    workout_logs: trained.map(d => ({ id: d, client_id: 'c1', logged_date: d, logged_at: d + 'T12:00:00', session_track: 'exercise' })),
  })
  const { runs, stats } = await scheduleStats([{ id: 'c1', full_name: 'On It', compliance_start: addDays(today, -30) }], assigns)
  expect(runs.c1).toBe(0)
  expect(stats.c1).toEqual({ streak: trained.filter(d => d >= addDays(today, -30)).length, pct7: 100, pct14: 100, pct30: 100 })
})
