// @vitest-environment jsdom
// Update 216: Road Warrior mode, and reminders that know about shows and travel.
import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { needs, worksAt, standardFor, STANDARD, roadWorkout, roadPick, logsForRoad, swapForPlace } from '../src/lib/road'
import { excusedOn, awayOn } from '../src/lib/clientEvents'
import { gatherFacts, decideClient } from '../src/lib/autoMessages'
import { addDays } from '../src/lib/dashboard'
import { madeUpDays, sessionStreak, dateRange } from '../src/lib/clientRx'
import { exerciseDue, compliancePct } from '../src/lib/coachRoster'

let sb
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) },
  rpc: async () => ({ data: null, error: null }),
  auth: { getSession: async () => ({ data: { session: null } }) },
  storage: { from: () => loose({}) },
  channel: () => loose({ subscribe: () => ({}) }), removeChannel: () => {},
} }))
vi.mock('../src/context/AuthContext', () => { const auth = { profile: { id: 'me', role: 'client', full_name: 'Brian P' }, programsLocked: false }; return { useAuth: () => auth } })
vi.mock('../src/lib/push', () => ({ callApi: async () => ({}), notifyEvent: () => {} }))
import ClientTraining from '../src/pages/client/ClientTraining'
import { missedRuns } from '../src/pages/coach/CoachHome'
globalThis.IS_REACT_ACT_ENVIRONMENT = true

test('knows what an exercise needs from its name', () => {
  const t = { gym: ['Barbell Back Squat', 'Back Squat', 'RDL', 'Romanian Deadlift', 'Bench Press', 'Lat Pulldown', 'Cable Lateral Raise', 'Chest-Supported Row', 'Leg Press', 'Seated Leg Curl', 'Hanging Leg Raise', 'Weighted Pull-Up', 'T-Bar Row', 'Smith Machine Split Squat', 'Power Clean', 'Box Jump', 'Med Ball Slam', 'Landmine Press'],
    db: ['DB Bench Press', 'Dumbbell RDL', 'Goblet Squat', 'Hammer Curl', 'Lateral Raise', 'Single-Leg RDL', 'KB Swing', 'DB Hamstring Curl', 'Farmers Carry'],
    body: ['Push-Up', 'Band Lat Pulldown', 'Bulgarian Split Squat', 'Walking Lunge', 'Side Plank', 'Bodyweight Squat', 'Squat Jump', 'Dead Bug', 'Banded Face Pull'],
    unknown: ['Neck Flexion', ''] }
  for (const [k, names] of Object.entries(t)) for (const n of names) expect([n, needs(n)]).toEqual([n, k])
})

test('every standard version works where it is offered', () => {
  for (const [, road, room] of STANDARD) {
    expect([road, worksAt(road, 'road')]).toEqual([road, true])
    if (room) expect([room, worksAt(room, 'room')]).toEqual([room, true])
  }
  const want = { 'Barbell Back Squat': 'Goblet Squat', 'Leg Press': 'Goblet Squat', 'Seated Leg Curl': 'DB Hamstring Curl', 'Conventional Deadlift': 'DB Romanian Deadlift', 'Snatch-Grip RDL': 'DB Romanian Deadlift', 'Incline Barbell Press': 'Incline DB Press', 'Lat Pulldown': 'DB Pullover', 'Seated Cable Row': 'One-Arm DB Row', 'Cable Face Pull': 'DB Rear Delt Fly', 'Triceps Pushdown': 'DB Overhead Triceps Extension', 'Machine Shoulder Press': 'DB Shoulder Press', 'Preacher Curl': 'DB Curl', 'Cable Fly': 'DB Chest Fly', 'Power Clean': 'DB Power Clean', 'Close-Grip Bench Press': 'Close-Grip DB Press', 'Barbell Hip Thrust': 'DB Hip Thrust' }
  for (const [a, b] of Object.entries(want)) expect([a, standardFor(a, 'road')]).toEqual([a, b])
})

const squat = { id: 'x1', name: 'Back Squat', sets: 4, reps: '5', rir: '80', progression_type: 'percent', based_on_lift: 'Back Squat', week_targets: [{ sets: 4, reps: '5', target: '80', setRows: [{ reps: '5', target: '80' }, { reps: '8', target: '70' }] }] }
const press = { id: 'x2', name: 'Machine Chest Press', sets: 3, reps: '8-10', rir: '2', week_targets: [{ sets: 3, reps: '8-10', target: '2' }] }
const lunge = { id: 'x3', name: 'Walking Lunge', sets: 3, reps: '10', rir: '2' }
const library = [{ id: 'L1', name: 'Machine Chest Press' }, { id: 'L2', name: 'Cable Press' }, { id: 'L3', name: 'DB Floor Press', video_url: 'f.mp4' }, { id: 'L4', name: 'DB Incline Press' }]
const alts = [{ library_id: 'L1', alt_id: 'L4', position: 0, source: 'auto' }, { library_id: 'L1', alt_id: 'L2', position: 1, source: 'coach' }, { library_id: 'L1', alt_id: 'L3', position: 2, source: 'coach' }]

test('your own swaps win, gym-only ones are skipped, sets and reps stay, % loads go', () => {
  const [a, b, c] = roadWorkout([squat, press, lunge], 'road', { library, alts })
  expect(b).toMatchObject({ name: 'DB Floor Press', video_url: 'f.mp4', sets: 3, reps: '8-10', gymFrom: 'Machine Chest Press' })
  expect(b.week_targets).toBe(press.week_targets)
  expect(a).toMatchObject({ name: 'Goblet Squat', progression_type: 'rir', rir: '2', sets: 4 })
  expect(a.week_targets[0]).toMatchObject({ reps: '5', target: '2', setRows: [{ reps: '5', target: '2' }, { reps: '8', target: '2' }] })
  expect(squat.week_targets[0].target).toBe('80')               // the program itself is untouched
  expect(c).toBe(lunge)
  expect(roadWorkout([press], 'room', { library, alts })[0].name).toBe('Push-Up')
  expect(roadWorkout([squat], 'main', {})[0]).toBe(squat)
  expect(roadWorkout([{ id: 'n', name: 'Neck Harness' }], 'road', {})[0].roadStuck).toBe(true)
  // two chest presses don't become the same exercise when there's another option
  const two = roadWorkout([press, { ...press, id: 'x9' }], 'road', { library, alts }).map(e => e.name)
  expect(new Set(two).size).toBe(2)
})

test('never sticks at home, carries through one trip', () => {
  const trip = [{ kind: 'travel', start_date: '2026-12-14', end_date: '2026-12-18' }]
  const rows = [{ day_id: 'd1', session_date: '2026-12-15', gym: 'road', updated_at: '2026-12-15T10:00:00Z' }]
  expect(roadPick(rows, 'd1', '2026-12-15', [])).toBe('road')
  expect(roadPick(rows, 'd2', '2026-12-17', trip)).toBe('road')
  expect(roadPick(rows, 'd2', '2026-12-19', trip)).toBe(null)
  expect(roadPick(rows, 'd2', '2026-12-17', [])).toBe(null)
  expect(roadPick([...rows, { day_id: 'd2', session_date: '2026-12-17', gym: 'main' }], 'd2', '2026-12-17', trip)).toBe(null)
})

test('hotel weights stay out of gym numbers and the other way round', () => {
  const logs = [
    { exercise_id: 'x1', exercise_name: 'Goblet Squat', weight: 60, logged_date: '2026-12-15' },
    { exercise_id: 'x1', exercise_name: 'Back Squat', weight: 315, logged_date: '2026-12-08' },
    { exercise_id: 'x1', exercise_name: 'Old Name', weight: 300, logged_date: '2026-12-01' }]
  const rows = [{ day_id: 'd1', session_date: '2026-12-15', gym: 'road' }]
  expect(logsForRoad(logs, [squat], 'main', rows, 'd1').map(l => l.weight)).toEqual([315, 300])
  expect(logsForRoad(logs, roadWorkout([squat], 'road'), 'road', rows, 'd1').map(l => l.weight)).toEqual([60])
  expect(logsForRoad(logs, [squat], 'main', [], 'd1')).toBe(logs)
})

test('a one-day swap stays with the place it was made', () => {
  const atGym = { from_name: 'Machine Chest Press', alt_name: 'Cable Press' }, atHotel = { from_name: 'DB Floor Press', alt_name: 'DB Incline Press' }
  const o = { library, alts }, road = roadWorkout([press], 'road', o)[0]
  expect(swapForPlace(atGym, road, press, 'road', o)).toBe(null)
  expect(swapForPlace(atHotel, road, press, 'road', o)).toBe(atHotel)
  expect(swapForPlace(atHotel, press, press, 'main', o)).toBe(null)
  expect(swapForPlace(atGym, press, press, 'main', o)).toBe(atGym)
})

test('which days are excused', () => {
  const ev = (kind, start_date, end_date) => [{ kind, start_date, end_date }]
  expect(excusedOn(ev('tv', '2026-12-09', '2026-12-09'), '2026-12-09')).toBe(true)
  const trip = ev('travel', '2026-12-07', '2026-12-11')
  expect(['07', '08', '09', '10', '11'].map(d => excusedOn(trip, '2026-12-' + d))).toEqual([true, false, false, false, true])
  const tour = ev('show', '2026-12-01', '2026-12-20')
  expect(excusedOn(tour, '2026-12-04')).toBe(true); expect(excusedOn(tour, '2026-12-05')).toBe(false)
  expect(excusedOn(ev('other', '2026-12-09', '2026-12-09'), '2026-12-09')).toBe(false)
  expect(awayOn(trip, '2026-12-09')).toBe(true); expect(awayOn(ev('other', '2026-12-09', '2026-12-09'), '2026-12-09')).toBe(false)
})

// every-day program, last trained 4 days ago = 3 misses without any events
const T = '2026-12-09'
function daily(events) {
  return makeSb({
    profiles: [{ id: 'coach', role: 'coach' }, { id: 'c1', role: 'client', full_name: 'Devin', status: 'active', plan: 'coaching', compliance_start: '2026-11-16' }],
    program_assignments: [{ id: 'a1', client_id: 'c1', program_id: 'p1', week_mode: 'auto', start_date: '2026-11-16' }],
    program_blocks: [{ id: 'b1', program_id: 'p1', name: 'B1', weeks: 12, position: 0 }],
    program_days: [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: 'd' + n, block_id: 'b1', program_id: 'p1', day_number: n, day_label: 'Day ' + n, position: 0, track: 'exercise' })),
    workout_logs: [{ id: 'w', client_id: 'c1', logged_date: addDays(T, -4), logged_at: addDays(T, -4) + 'T12:00:00', session_track: 'exercise' }],
    program_rotations: [], session_moves: [], client_events: events.map(e => ({ client_id: 'c1', ...e })),
  })
}
const plan = async events => { const { facts: [f] } = await gatherFacts(daily(events), T, Date.parse(T + 'T16:00:00')); return { f, d: decideClient(f, [], { today: T, enabled: { lifestyle: false, touchpoint: false } }) } }

test('missed-workout nudge skips show days and waits while they are away', async () => {
  const none = await plan([])
  expect(none.f.triggers.missed.days).toBe(3); expect(none.d.message.trigger).toBe('missed')
  const shows = await plan([{ kind: 'show', start_date: addDays(T, -2), end_date: addDays(T, -1) }])
  expect(shows.f.triggers.missed.days).toBe(1); expect(shows.d.message).toBe(null)
  const away = await plan([{ kind: 'travel', start_date: T, end_date: addDays(T, 3) }])
  expect(away.f.triggers.missed.days).toBe(3); expect(away.d.message).toBe(null); expect(away.d.skipped).toContain('traveling')
  // a due check-in still goes out on the road
  const f = { ...away.f, triggers: { ...away.f.triggers, checkin: { active: true, days: 2, episodeStart: addDays(T, -3) } } }
  expect(decideClient(f, [], { today: T }).message.trigger).toBe('checkin')
})

// Mon / Wed / Fri program, today Sunday Dec 13
const MWF = Object.fromEntries(dateRange('2026-12-13', 14).map(d => [d, [1, 3, 5].includes(new Date(d + 'T12:00:00').getDay()) ? 1 : 0]))
const on = (...ds) => new Set(ds.map(d => '2026-12-' + d))
test('a completed workout counts whatever day that week it was done', () => {
  const S = '2026-12-13', st = l => sessionStreak(dateRange(S, 14), S, MWF, l)
  const moved = on('07', '10', '11')                                  // Wednesday's done Thursday
  expect([...madeUpDays(MWF, moved, S)]).toEqual(['2026-12-09'])
  expect(st(moved)).toBe(3); expect(exerciseDue(MWF, moved, S)).toBe(null); expect(compliancePct(MWF, moved, S, 7)).toBe(100)
  const skipped = on('07', '11')                                      // Wednesday never done
  expect(st(skipped)).toBe(1); expect(exerciseDue(MWF, skipped, S)).toEqual({ date: '2026-12-09', late: true })
  expect(st(on('10', '11'))).toBe(2)                                  // one extra day covers one miss (Mon), not both
  expect(st(on('02', '04', '06', '09', '11'))).toBe(2)                // last week's extra doesn't cover this Monday
})

test('perfect week counts sessions done on other days', async () => {
  const MON = '2026-12-14', wins = async ds => {
    const sb2 = daily([]); sb2.db.program_days = sb2.db.program_days.filter(d => [1, 3, 5].includes(d.day_number))
    sb2.db.workout_logs = ds.map(d => ({ id: d, client_id: 'c1', logged_date: '2026-12-' + d, logged_at: `2026-12-${d}T12:00:00`, session_track: 'exercise' }))
    return (await gatherFacts(sb2, MON, Date.parse(MON + 'T16:00:00'))).facts[0].wins.perfect_week }
  expect(await wins(['07', '10', '11'])).toBeTruthy()
  expect(await wins(['07', '11'])).toBeFalsy()
})

// ---------- on screen ----------
const TODAY = '2026-12-15'
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(TODAY + 'T12:00:00')); document.body.innerHTML = ''; try { localStorage.clear() } catch { /* fine */ } })
afterEach(() => vi.useRealTimers())

test('Coach Home missed tag uses the same rule', async () => {
  vi.setSystemTime(new Date(T + 'T12:00:00'))
  const run = async ev => { sb = daily(ev); return (await missedRuns(sb.db.profiles.filter(p => p.role === 'client'), sb.db.program_assignments)).c1 }
  expect(await run([])).toBe(3)
  expect(await run([{ kind: 'tv', start_date: addDays(T, -1), end_date: addDays(T, -1) }])).toBe(2)
})

function world(extra = {}) {
  return makeSb({
    program_assignments: [{ id: 'as1', client_id: 'me', program_id: 'p1', week_mode: 'auto', start_date: '2026-12-14', current_week: 1, programs: { id: 'p1', name: 'Brian', notes: '', weeks: 4 } }],
    program_blocks: [{ id: 'b1', program_id: 'p1', name: 'Block 1', weeks: 4, position: 0 }],
    program_days: [{ id: 'd1', block_id: 'b1', day_number: 2, day_label: 'Upper', position: 0, track: 'exercise' }],
    program_exercises: [{ ...squat, day_id: 'd1', letter: 'A', position: 0 }, { ...press, day_id: 'd1', letter: 'B', position: 1 }],
    client_maxes: [{ client_id: 'me', lift_name: 'Back Squat', max_weight: 400 }],
    exercise_library: library, exercise_alternatives: alts, session_gyms: [], client_events: [],
    workout_logs: [{ client_id: 'me', exercise_id: 'x2', exercise_name: 'Machine Chest Press', set_number: 1, weight: 180, reps: 9, logged_date: '2026-12-08', logged_at: '2026-12-08T18:00:00Z' }],
    ...extra,
  })
}
const tick = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const btn = (el, text) => [...el.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const click = async (el, t) => { expect(btn(el, t), t).toBeTruthy(); await act(async () => btn(el, t).click()); await tick(); await tick() }
const menu = async (el, label) => { await act(async () => [...el.querySelectorAll('button')].find(b => b.textContent.includes('Workout options')).click()); await act(async () => [...el.querySelectorAll('button')].find(b => b.textContent.startsWith(label)).click()) }   // Update 220: extras live in one menu
async function mount(state = {}, list = true) {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[{ pathname: '/app/training', state: { targetDayId: 'd1', ...state } }]}><ClientTraining /></MemoryRouter>) })
  for (let i = 0; i < 5; i++) await tick()
  if (list) { await menu(el, '☰ List'); await tick(); await tick() }
  return el
}

test('tapping Road rewrites the workout, saves the choice, and going back restores it', async () => {
  sb = world()
  const el = await mount()
  expect(el.textContent).toContain('320'); expect(el.textContent).toContain('180 × 9')
  await menu(el, '✈️ Road'); await tick(); await tick()
  expect(el.textContent).toContain('Goblet Squat'); expect(el.textContent).toContain('DB Floor Press')
  expect(el.textContent).toContain('Hotel gym version of Machine Chest Press')
  expect(el.textContent).not.toContain('320'); expect(el.textContent).not.toContain('80%'); expect(el.textContent).not.toContain('180 × 9')
  expect([...el.querySelectorAll('input')].map(i => i.placeholder)).not.toContain('180')
  expect(sb.db.session_gyms[0]).toMatchObject({ day_id: 'd1', session_date: TODAY, gym: 'road' })
  await click(el, 'No gym')
  expect(el.textContent).toContain('Push-Up'); expect(sb.db.session_gyms[0].gym).toBe('room')
  await click(el, 'Back to my normal workout')
  expect(el.textContent).toContain('320'); expect(el.textContent).toContain('180 × 9'); expect(sb.db.session_gyms[0].gym).toBe('main')
})

test('sets log under the hotel exercise', async () => {
  sb = world({ session_gyms: [{ client_id: 'me', day_id: 'd1', session_date: TODAY, gym: 'road', updated_at: 'x' }] })
  const el = await mount()
  const boxes = [...el.querySelectorAll('input')].filter(i => ['decimal', 'numeric'].includes(i.inputMode))
  const set = async (i, v) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })) })
  await set(boxes[0], '60'); await tick(1100)
  const row = sb.db.workout_logs.find(r => r.exercise_id === 'x1')
  expect(row).toMatchObject({ exercise_name: 'Goblet Squat', logged_date: TODAY })
})

test('swapping on the road only offers road options and never changes the block', async () => {
  sb = world({ session_gyms: [{ client_id: 'me', day_id: 'd1', session_date: TODAY, gym: 'road', updated_at: 'x' }] })
  const el = await mount()
  await act(async () => [...el.querySelectorAll('button')].filter(b => b.textContent.includes('⇄ Swap'))[1].click()); await tick()
  expect(el.textContent).not.toContain('Rest of this block'); expect(el.textContent).not.toContain('Cable Press')
  const opt = [...el.querySelectorAll('button')].find(b => b.textContent.includes('DB Incline Press'))
  await act(async () => opt.click()); await tick()
  expect(sb.db.exercise_swaps[0]).toMatchObject({ from_name: 'DB Floor Press', alt_name: 'DB Incline Press', swap_date: TODAY })
  expect(sb.db.exercise_block_swaps || []).toHaveLength(0)
  await click(el, 'Back to my normal workout')
  expect(el.textContent).toContain('Machine Chest Press'); expect(el.textContent).not.toContain('Swapped from')
})

test('a travel day started from Home stops at the overview with a one-tap switch', async () => {
  sb = world({ client_events: [{ id: 'e', client_id: 'me', kind: 'travel', location: 'Orlando', title: '', start_date: TODAY, end_date: '2026-12-17' }] })
  const el = await mount({ startNow: true }, false)
  await click(el, '✈️ Switch to Road Warrior')
  expect(el.textContent).toContain('Road Warrior mode'); expect(el.textContent).toContain('Goblet Squat')
})
test('a normal day started from Home still goes straight to the first exercise', async () => {
  sb = world()
  const el = await mount({ startNow: true }, false)
  expect(el.textContent).not.toContain('Workout options')
  expect(el.textContent).toContain('Back Squat')
})
