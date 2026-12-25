// @vitest-environment jsdom
// Update 210: gym versions. One program, a second version of each exercise for
// a second gym; the client picks the gym when they open a workout.
import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { applyGym, gymLabels, hasAlt, dayHasGymVersions, pickGym, logsForGym } from '../src/lib/gyms'
import { applySwap } from '../src/lib/swaps'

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
vi.mock('../src/lib/push', () => ({ callApi: async () => ({}) }))
import ClientTraining from '../src/pages/client/ClientTraining'
globalThis.IS_REACT_ACT_ENVIRONMENT = true

// ---------- helpers ----------
const bench = { id: 'x1', name: 'Machine Chest Press', alt_name: 'DB Bench Press', alt_library_id: 'L2', alt_notes: '', notes: 'Pause on chest', video_url: 'pc.mp4', sets: 3, reps: '8-10', rir: '2', week_targets: [{ sets: 3, reps: '8-10', target: '2' }] }
const squat = { id: 'x2', name: 'Back Squat', alt_name: '', sets: 4, reps: '5', rir: '2' }
const lib = { L2: { id: 'L2', name: 'DB Bench Press', video_url: 'db.mp4', icon_url: 'db.png' } }

test('labels default to Main gym / Home gym, and use the program\'s names when set', () => {
  expect(gymLabels(null)).toEqual({ main: 'Main gym', alt: 'Home gym' })
  expect(gymLabels({ main_gym_label: 'PC gym', alt_gym_label: '  ' })).toEqual({ main: 'PC gym', alt: 'Home gym' })
})

test('only a different exercise counts as a home version', () => {
  expect(hasAlt(bench)).toBe(true)
  expect(hasAlt(squat)).toBe(false)
  expect(hasAlt({ ...squat, alt_name: 'back squat' })).toBe(false)      // same lift, different spelling
  expect(hasAlt({ name: 'Bike', kind: 'conditioning', alt_name: 'Run' })).toBe(false)
  expect(dayHasGymVersions([squat])).toBe(false)
  expect(dayHasGymVersions([squat, bench])).toBe(true)
})

test('at home the exercise, video, icon and cue change; sets, reps and progression do not', () => {
  const home = applyGym(bench, 'alt', lib, 'Home gym')
  expect(home).toMatchObject({ name: 'DB Bench Press', video_url: 'db.mp4', icon_url: 'db.png', notes: 'Pause on chest', gymFrom: 'Machine Chest Press', gymLabel: 'Home gym' })
  expect(home.sets).toBe(3); expect(home.reps).toBe('8-10'); expect(home.week_targets).toBe(bench.week_targets)
  expect(applyGym({ ...bench, alt_notes: 'Feet up' }, 'alt', lib).notes).toBe('Feet up')
  // main gym, or nothing to change: untouched
  expect(applyGym(bench, 'main', lib)).toBe(bench)
  expect(applyGym(squat, 'alt', lib)).toBe(squat)
  // not in the library: no stray video from the main exercise
  expect(applyGym({ ...bench, alt_library_id: null }, 'alt', lib).video_url).toBe('')
})

test('a one-tap swap at home swaps the home exercise', () => {
  const s = applySwap(applyGym(bench, 'alt', lib), { alt_name: 'Push-up', alt_library_id: null, reason: 'equipment' }, lib)
  expect(s.name).toBe('Push-up'); expect(s.swappedFrom).toBe('DB Bench Press')
})

test('the gym picked for this workout today wins, then the most recent pick, then the main gym', () => {
  const rows = [
    { day_id: 'd1', session_date: '2026-12-14', gym: 'alt', updated_at: '2026-12-14T10:00:00Z' },
    { day_id: 'd2', session_date: '2026-12-15', gym: 'main', updated_at: '2026-12-15T09:00:00Z' },
  ]
  expect(pickGym(rows, 'd1', '2026-12-14')).toBe('alt')
  expect(pickGym(rows, 'd2', '2026-12-15')).toBe('main')
  expect(pickGym(rows, 'd3', '2026-12-16')).toBe('main')      // latest pick was the main gym
  expect(pickGym([rows[0]], 'd3', '2026-12-16')).toBe('alt')  // stays home until they say otherwise
  expect(pickGym([], 'd1', '2026-12-16')).toBe('main')
})

test('last time / history only count sets done on the exercise on screen', () => {
  const logs = [
    { exercise_id: 'x1', exercise_name: 'Machine Chest Press', weight: 180 },
    { exercise_id: 'x1', exercise_name: 'DB Bench Press', weight: 60 },
    { exercise_id: 'x2', exercise_name: 'Back Squat', weight: 275 },
  ]
  const base = [bench, squat]
  const atHome = logsForGym(logs, [applyGym(bench, 'alt', lib), squat], base)
  expect(atHome.map(l => l.weight)).toEqual([60, 275])
  const atPc = logsForGym(logs, base, base)
  expect(atPc.map(l => l.weight)).toEqual([180, 275])
  // a program with no home versions keeps every log, as before
  expect(logsForGym(logs, [squat], [squat])).toHaveLength(3)
})

// ---------- on screen ----------
const TODAY = '2026-12-15'
function world(extra = {}) {
  return makeSb({
    program_assignments: [{ id: 'as1', client_id: 'me', program_id: 'p1', week_mode: 'auto', start_date: '2026-12-14', current_week: 1,
      programs: { id: 'p1', name: 'Brian', notes: '', weeks: 4, main_gym_label: 'PC gym', alt_gym_label: 'Home gym' } }],
    program_blocks: [{ id: 'b1', program_id: 'p1', name: 'Block 1', weeks: 4, position: 0 }],
    program_days: [{ id: 'd1', block_id: 'b1', day_number: 2, day_label: 'Upper', position: 0, track: 'exercise' }],
    program_exercises: [{ ...bench, day_id: 'd1', letter: 'A', position: 0 }, { ...squat, day_id: 'd1', letter: 'B', position: 1, week_targets: [] }],
    exercise_library: [lib.L2], exercise_alternatives: [], exercise_swaps: [], exercise_block_swaps: [], exercise_missed: [],
    workout_logs: [
      { client_id: 'me', exercise_id: 'x1', exercise_name: 'Machine Chest Press', set_number: 1, weight: 180, reps: 9, logged_date: '2026-12-08', logged_at: '2026-12-08T18:00:00Z' },
      { client_id: 'me', exercise_id: 'x1', exercise_name: 'DB Bench Press', set_number: 1, weight: 65, reps: 10, logged_date: '2026-12-10', logged_at: '2026-12-10T18:00:00Z' },
    ],
    session_gyms: [],
    ...extra,
  })
}
const tick = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const btn = (el, text) => [...el.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const menu = async (el, label) => { await act(async () => [...el.querySelectorAll('button')].find(b => b.textContent.includes('Workout options')).click()); await act(async () => [...el.querySelectorAll('button')].find(b => b.textContent.startsWith(label)).click()) }   // Update 221: extras live in one menu
async function mountTrain() {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[{ pathname: '/app/training', state: { targetDayId: 'd1' } }]}><ClientTraining /></MemoryRouter>) })
  for (let i = 0; i < 4; i++) await tick()
  await menu(el, '☰ List'); await tick()
  for (let i = 0; i < 3; i++) await tick()
  return el
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(TODAY + 'T12:00:00'))
  document.body.innerHTML = ''
  try { localStorage.clear() } catch { /* fine */ }
})
afterEach(() => vi.useRealTimers())

test('picking Home gym switches the exercise, remembers it, and shows home numbers as last time', async () => {
  sb = world()
  const el = await mountTrain()
  expect(el.textContent).toContain('Where are you training?')
  expect(el.textContent).toContain('Machine Chest Press')
  expect(el.textContent).toContain('180 × 9')               // PC last time
  await act(async () => btn(el, 'Home gym').click()); await tick(); await tick()
  expect(el.textContent).toContain('DB Bench Press')
  expect(el.textContent).not.toContain('A) Machine Chest Press')    // the heading is the home lift
  expect(el.textContent).toContain('Home gym version · Machine Chest Press at PC gym')
  expect(el.textContent).toContain('65 × 10')               // home last time
  expect(el.textContent).not.toContain('180 × 9')
  expect(el.textContent).toContain('Back Squat')            // same at both gyms
  expect(sb.db.session_gyms).toHaveLength(1)
  expect(sb.db.session_gyms[0]).toMatchObject({ client_id: 'me', day_id: 'd1', gym: 'alt' })
})

test('a workout opens at the gym the client picked last time', async () => {
  sb = world({ session_gyms: [{ client_id: 'me', day_id: 'dX', session_date: '2026-12-12', gym: 'alt', updated_at: '2026-12-12T10:00:00Z' }] })
  const el = await mountTrain()
  expect(el.textContent).toContain('DB Bench Press')
})

test('no toggle when nothing in the workout has a home version', async () => {
  sb = world({ program_exercises: [{ ...squat, day_id: 'd1', letter: 'A', position: 0, week_targets: [] }] })
  const el = await mountTrain()
  expect(el.textContent).not.toContain('Where are you training?')
})
