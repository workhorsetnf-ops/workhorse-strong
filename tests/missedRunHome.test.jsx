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
import { missedRuns } from '../src/pages/coach/CoachHome'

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
