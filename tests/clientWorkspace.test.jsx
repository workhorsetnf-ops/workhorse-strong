// @vitest-environment jsdom
// Update 195: the coach's CoachRx-style client workspace — month calendar with
// sessions inside each day (trained / missed / coming up), the icon rail and its
// panels (consultations from a template, private notes, goals, equipment).
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { localDateStr, mondayOf, weekdayNumber } from '../src/lib/weeks'
import { addDays } from '../src/lib/dashboard'
import { monthGrid, sessionState, toggleGoal } from '../src/lib/workspace'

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
const btns = el => [...el.querySelectorAll('button')]
const byLabel = (el, l) => el.querySelector(`[aria-label="${l}"]`)
const btn = (el, text) => btns(el).find(b => b.textContent.trim() === text)
const typeInto = async (input, v) => act(async () => {
  const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, v)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})
const today = localDateStr()
const monday = mondayOf(today)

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
beforeEach(() => { sb = world(); document.body.innerHTML = '' })

test('helpers: Monday-first month grid, states, templates, goals', () => {
  const g = monthGrid('2026-12')                    // Dec 1 2026 is a Tuesday
  expect(g[0][0]).toBe('2026-11-30'); expect(g[g.length - 1][6]).toBe('2027-01-03'); expect(g.every(w => w.length === 7)).toBe(true)
  expect(sessionState('2026-12-01', '2026-12-05', true)).toBe('done')
  expect(sessionState('2026-12-01', '2026-12-05', false)).toBe('missed')
  expect(sessionState('2026-12-05', '2026-12-05', false)).toBe('today')
  expect(sessionState('2026-12-09', '2026-12-05', false)).toBe('planned')
  expect(toggleGoal(['A'], 'B')).toEqual(['A', 'B']); expect(toggleGoal(['A', 'B'], 'A')).toEqual(['B'])
})

test('calendar: sessions written out inside each day, trained green / missed red / supersets barred', async () => {
  const el = await mount('/coach/client/c1')
  expect(el.textContent).toContain('Nero DelRey')
  await act(async () => el.querySelectorAll('[data-week-toggle]').forEach(b => b.click())); await tick()   // Update 231: finished weeks are folded
  const lastMon = el.querySelector(`[data-date="${addDays(monday, -7)}"]`)
  const lastWed = el.querySelector(`[data-date="${addDays(monday, -5)}"]`)
  if (lastMon) {   // last week can sit in the previous month's grid on the 1st-6th
    expect(lastMon.querySelector('[data-session="Lower"]').dataset.state).toBe('done')
    expect(lastMon.textContent).toContain('A1) Back Squat')
    expect(lastMon.querySelector('[data-ex="Box Jump"]').style.borderLeftColor).toBe('var(--pink)')
  }
  if (lastWed) expect(lastWed.querySelector('[data-session="Upper"]').dataset.state).toBe('missed')
  const nextFri = el.querySelector(`[data-date="${addDays(monday, 11)}"]`)
  if (nextFri) expect(nextFri.querySelector('[data-session="Full Body"]').dataset.state).toBe('planned')
  // lifestyle tab shows the daily log
  await act(async () => btns(el).find(b => b.getAttribute('role') === 'tab' && b.textContent === 'Lifestyle').click()); await tick()
  if (lastMon) expect(lastMon.textContent).toContain('210.5 lb')
})

test('rail: consultation from a template, private note, goals and equipment all save', async () => {
  const el = await mount('/coach/client/c1')
  // consultations
  await act(async () => byLabel(el, 'Check-ins & Consultations').click()); for (let i = 0; i < 4; i++) await tick()
  expect(el.querySelector('[aria-label="Check-ins & Consultations"][aria-pressed="true"]')).toBeTruthy()
  await act(async () => btns(el).find(b => b.textContent === 'Consultations').click()); for (let i = 0; i < 4; i++) await tick()
  await act(async () => btn(el, 'Add consultation').click()); await tick()
  const q = [...el.querySelectorAll('[data-consult-form] label')].find(l => l.textContent.includes('What are you after?'))
  await typeInto(q.querySelector('textarea'), 'Wants to drop 10 lb before TV.')
  await act(async () => btn(el, 'Save consultation').click()); for (let i = 0; i < 4; i++) await tick()
  expect(sb.db.consultations).toHaveLength(1)
  expect(sb.db.consultations[0]).toMatchObject({ client_id: 'c1', template_name: 'Initial Consultation', shared: true, created_by: 'coach1' })
  expect(sb.db.consultations[0].notes).toContain('drop 10 lb')

  // notes (keyboard shortcut N)
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }))); for (let i = 0; i < 3; i++) await tick()
  await act(async () => btn(el, 'Add note').click()); await tick()
  await typeInto(byLabel(el, 'Note'), 'Left knee cranky after shows')
  await act(async () => btn(el, 'Save note').click()); for (let i = 0; i < 3; i++) await tick()
  expect(sb.db.coach_notes[0]).toMatchObject({ client_id: 'c1', body: 'Left knee cranky after shows' })
  expect(el.textContent).toContain('Left knee cranky')

  // goals
  await act(async () => byLabel(el, 'Goals').click()); for (let i = 0; i < 3; i++) await tick()
  await act(async () => btns(el).find(b => b.textContent === 'Look TV / camera ready').click())
  await act(async () => btn(el, 'Save').click()); for (let i = 0; i < 3; i++) await tick()
  expect(sb.db.profiles.find(p => p.id === 'c1').goals).toEqual(['Look TV / camera ready'])

  // equipment
  await act(async () => byLabel(el, 'Equipment').click()); for (let i = 0; i < 3; i++) await tick()
  const cb = [...el.querySelectorAll('label')].find(l => l.textContent.trim() === 'Dumbbells')?.querySelector('input')
  if (cb) {
    await act(async () => cb.click()); await tick()
    expect(sb.db.profiles.find(p => p.id === 'c1').equipment).toContain('Dumbbells')
  }
  // Esc closes the panel
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))); await tick()
  expect(el.querySelector('.cw-panel')).toBeNull()
})

test('empty month says why: no program / starts later / two assignments', async () => {
  sb.db.program_assignments = []
  let el = await mount('/coach/client/c1')
  expect(el.querySelector('[data-empty-reason]').textContent).toContain('No program assigned')

  document.body.innerHTML = ''; sb = world()
  sb.db.program_assignments[0].start_date = addDays(today, 70)
  el = await mount('/coach/client/c1')
  expect(el.querySelector('[data-empty-reason]').textContent).toContain('Their program starts')

  document.body.innerHTML = ''; sb = world()
  sb.db.program_assignments.push({ id: 'as2', client_id: 'c1', program_id: 'p1', week_mode: 'manual' })
  el = await mount('/coach/client/c1')
  expect(el.querySelector('[data-empty-reason]').textContent).toContain('2 program assignments')

  document.body.innerHTML = ''; sb = world()
  el = await mount('/coach/client/c1')
  expect(el.querySelector('[data-empty-reason]')).toBeNull()
})

test('training schedule: AM/PM availability saves on the client, no program needed', async () => {
  sb.db.program_assignments = []
  const el = await mount('/coach/client/c1?panel=schedule')
  expect(el.textContent).not.toContain('Assign a program first')
  await act(async () => byLabel(el, 'Mon AM').click())
  await act(async () => byLabel(el, 'Wed PM').click())
  await act(async () => byLabel(el, 'Sat AM').click())
  await act(async () => byLabel(el, 'Sat PM').click())
  await act(async () => btn(el, 'Save schedule').click()); for (let i = 0; i < 3; i++) await tick()
  expect(sb.db.profiles.find(p => p.id === 'c1').train_times).toEqual({ 1: 'am', 3: 'pm', 6: 'both' })
  expect(el.querySelector('[role="status"]').textContent).toBe('Saved')
})

// ---------- Update 204: CoachRx day menu ----------
const cell = (el, d) => el.querySelector(`[data-date="${d}"]`)
const openMenu = async (el, d) => { await act(async () => byLabel(el, `Options for ${d}`).click()); await tick() }
const item = (el, t) => [...el.querySelectorAll('[role="menuitem"]')].find(b => b.textContent.includes(t))

test('day menu has the four CoachRx options; Paste waits for a copy', async () => {
  const el = await mount('/coach/client/c1')
  const wed = addDays(monday, 2)
  await openMenu(el, wed)
  expect([...el.querySelectorAll('[role="menuitem"]')].map(b => b.textContent.trim())).toEqual(['Assign program', 'Rest day', 'New workout', 'Paste'])
  expect(item(el, 'Paste').disabled).toBe(true)
  await act(async () => item(el, 'New workout').click()); await tick()
  expect(byLabel(document.body, 'Add a workout')).toBeTruthy()      // the existing one-off builder
})

test('Rest day skips the session (not missed), Undo puts it back', async () => {
  const el = await mount('/coach/client/c1')
  const wed = addDays(monday, 2)
  expect(cell(el, wed).querySelector('[data-session="Upper"]')).toBeTruthy()
  await openMenu(el, wed)
  await act(async () => item(el, 'Rest day').click()); for (let i = 0; i < 4; i++) await tick()
  expect(sb.db.session_moves).toEqual([expect.objectContaining({ client_id: 'c1', day_id: 'd3', from_date: wed, to_date: wed, skipped: true })])
  expect(cell(el, wed).querySelector('[data-session="Upper"]')).toBeFalsy()
  expect(cell(el, wed).querySelector('[data-skipped="Upper"]')).toBeTruthy()
  await act(async () => btn(cell(el, wed), 'Undo').click()); for (let i = 0; i < 4; i++) await tick()
  expect(sb.db.session_moves).toEqual([])
  expect(cell(el, wed).querySelector('[data-session="Upper"]')).toBeTruthy()
})

test('Copy a session, Paste it on another day as a one-off with its exercises', async () => {
  const el = await mount('/coach/client/c1')
  const mon = monday, sat = addDays(monday, 5)
  await act(async () => byLabel(cell(el, mon), 'Copy Lower').click()); await tick()
  await openMenu(el, sat)
  expect(item(el, 'Paste').disabled).toBe(false)
  await act(async () => item(el, 'Paste').click()); for (let i = 0; i < 5; i++) await tick()
  const day = sb.db.program_days.find(d => d.on_date === sat)
  expect(day).toMatchObject({ client_id: 'c1', day_label: 'Lower', day_number: 6, program_id: null })
  expect(sb.db.program_exercises.filter(x => x.day_id === day.id).map(x => x.name)).toEqual(['Back Squat', 'Box Jump'])
  expect(sb.db.program_exercises.filter(x => x.day_id === 'd1')).toHaveLength(2)    // original untouched
})

test('Assign program starts it on that day', async () => {
  sb.db.programs.push({ id: 'p2', name: 'TORSO/LIMBS Vol 1.', weeks: 8 })
  sb.db.program_blocks.push({ id: 'b2', program_id: 'p2', name: 'Block 1', weeks: 8, position: 0 })
  const el = await mount('/coach/client/c1')
  const thu = addDays(monday, 3)
  await openMenu(el, thu)
  await act(async () => item(el, 'Assign program').click()); await tick(); await tick()
  const dlg = byLabel(document.body, 'Assign program')
  expect(dlg.textContent).toContain('Replaces Full Body')
  await act(async () => [...dlg.querySelectorAll('[role="option"]')].find(b => b.textContent.includes('TORSO')).click())
  await act(async () => btn(dlg, 'Assign').click()); for (let i = 0; i < 4; i++) await tick()
  expect(sb.db.program_assignments).toHaveLength(1)
  expect(sb.db.program_assignments[0]).toMatchObject({ program_id: 'p2', start_date: thu, week_mode: 'auto', current_week: 1, current_block_id: 'b2' })
})

test('an empty REST card is never a red missed workout on the Exercise calendar (Update 239)', async () => {
  sb.db.program_days.push({ id: 'dr', block_id: 'b1', program_id: 'p1', day_number: 2, day_label: 'REST', position: 9, track: 'exercise' })
  const el = await mount('/coach/client/c1')
  expect(el.querySelectorAll('[data-session]').length).toBeGreaterThan(0)
  expect(el.querySelector('[data-session="REST"]')).toBe(null)
  expect(el.querySelector(`[data-date="${addDays(monday, 1)}"]`).textContent).toContain('Rest Day')
})
