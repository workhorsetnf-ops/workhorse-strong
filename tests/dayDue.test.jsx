// @vitest-environment jsdom
// Update 230: opening a client shows everything due on a date: workout,
// cardio, lifestyle, check-in and calls, each as a card that opens on tap.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { localDateStr, mondayOf, weekdayNumber } from '../src/lib/weeks'
import { addDays, mondayIndex } from '../src/lib/dashboard'
import { checkinOn } from '../src/lib/dayDue'

let sb, wide = false
vi.mock('../src/lib/supabase', () => ({ supabase: { from: t => sb.from(t), rpc: async () => ({ data: [], error: null }) } }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'coach1', role: 'coach' }, inboxId: 'coach1' }) }))
vi.mock('../src/lib/push', () => ({ notifyEvent: () => {}, callApi: async () => ({}) }))
window.matchMedia = () => ({ matches: wide, addEventListener() {}, removeEventListener() {} })
import ClientWorkspace from '../src/pages/coach/ClientWorkspace'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const tick = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const today = localDateStr(), wd = weekdayNumber(today)
const due = (el, k) => el.querySelector(`[data-due="${k}"]`)
const click = async b => { await act(async () => b.click()); for (let i = 0; i < 4; i++) await tick() }
const pickDay = (el, d) => click([...el.querySelectorAll('[aria-label="Week"] [role="tab"]')][weekdayNumber(d) - 1])
const noon = d => new Date(d + 'T12:00:00').toISOString()

beforeEach(() => {
  document.body.innerHTML = ''; localStorage.clear(); wide = false
  sb = makeSb({
    profiles: [{ id: 'c1', role: 'client', full_name: 'Izzy Quinn', protein_g: 185, carbs_g: 225, fat_g: 65, steps_target: 10000, checkin_day: mondayIndex(today), start_date: addDays(today, -28) }],
    program_assignments: [{ id: 'as1', client_id: 'c1', program_id: 'p1', week_mode: 'auto', start_date: addDays(mondayOf(today), -7), current_week: 1, programs: { id: 'p1', name: 'P', weeks: 4 } }],
    program_blocks: [{ id: 'b1', program_id: 'p1', name: 'Block 1', weeks: 4, position: 0 }],
    program_days: [{ id: 'd1', block_id: 'b1', program_id: 'p1', day_number: wd, day_label: 'Quads/Shoulders/Triceps', position: 0, track: 'exercise' }],
    program_exercises: [{ id: 'x1', day_id: 'd1', name: 'Hack Squat', letter: 'A', sets: 3, reps: '8', rir: '2', position: 0, week_targets: [] }],
    checkins: [{ client_id: 'c1', submitted_at: noon(addDays(today, -7)) }],
    client_cardio_plan: [{ client_id: 'c1', weekday: wd - 1, cardio_type: 'Zone 2', minutes: 30, modality: 'Bike', zone: 'Z2' }],
    client_habits: [{ id: 'h1', client_id: 'c1', name: 'Drink 3 L water', active: true, position: 0 }],
    habit_logs: [{ client_id: 'c1', habit_id: 'h1', log_date: today }],
    daily_logs: [{ client_id: 'c1', log_date: today, weight: 191.2, steps: 8400 }],
    bookings: [{ id: 'k1', client_id: 'c1', status: 'booked', starts_at: noon(today), ends_at: noon(today), video_url: 'https://meet.example/a', call_types: { name: 'Quick check-in call' } },
      { id: 'k2', client_id: 'c1', status: 'cancelled', starts_at: noon(today), ends_at: noon(today) }],
    session_comments: [{ client_id: 'c1', author_id: 'coach1', kind: 'lifestyle', ref_date: today, body: 'Nice steps', created_at: noon(today) }],
  })
})
async function mount(path = '/coach/client/c1') {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/coach/client/:clientId" element={<ClientWorkspace />} /></Routes></MemoryRouter>) })
  for (let i = 0; i < 6; i++) await tick()
  return el
}

test('client page on a phone: everything due today, closed until tapped', async () => {
  const el = await mount()
  expect(el.querySelector('[data-session="Quads/Shoulders/Triceps"]')).toBeTruthy()
  expect(el.textContent).not.toContain('Hack Squat')
  expect(due(el, 'cardio').textContent).toContain('30 min')
  expect(due(el, 'lifestyle').textContent).toContain('3/5')                 // weight, steps, water of 5
  expect(due(el, 'lifestyle').querySelector('[title="Comments"]').textContent.trim()).toBe('1')
  expect(due(el, 'checkin').dataset.state).toBe('due')
  expect(el.querySelectorAll('[data-due="call"]')).toHaveLength(1)          // cancelled one stays out
  await click(el.querySelector('[data-session] button'))
  expect(el.textContent).toContain('Hack Squat')
  await click(due(el, 'lifestyle').querySelector('button'))
  expect(due(el, 'lifestyle').textContent).toContain('185g')
  expect(due(el, 'lifestyle').textContent).toContain('8,400 / 10,000')
  expect(due(el, 'lifestyle').querySelector('[data-tick]').dataset.done).toBe('true')
  expect(due(el, 'lifestyle').textContent).toContain('Nice steps')
})

test('another day shows only that day', async () => {
  const el = await mount()
  await pickDay(el, wd < 7 ? addDays(today, 1) : addDays(today, -1))
  expect(el.querySelector('[data-session]')).toBe(null)
  expect(el.textContent).toContain('No workout')
  expect(due(el, 'cardio')).toBe(null); expect(due(el, 'checkin')).toBe(null); expect(due(el, 'call')).toBe(null)
  expect(due(el, 'lifestyle').textContent).not.toContain('3/5')
})

test('no check-in due while paused or for group members', async () => {
  sb.db.profiles[0].status = 'paused'
  expect(due(await mount(), 'checkin')).toBe(null)
  sb.db.profiles[0].status = 'active'; sb.db.profiles[0].plan = 'group'; document.body.innerHTML = ''
  expect(due(await mount(), 'checkin')).toBe(null)
})

test('computer: Day / Month switch, remembered; a date in the month opens that day', async () => {
  wide = true
  let el = await mount()
  expect(el.querySelector('[data-month]')).toBeTruthy()
  await click(el.querySelector(`[data-date="${today}"] .cw-date`))
  expect(el.querySelector('[data-month]')).toBe(null); expect(due(el, 'lifestyle')).toBeTruthy()
  const b = t => [...el.querySelectorAll('[aria-label="Day or month"] button')].find(x => x.textContent === t)
  await click(b('Month')); expect(el.querySelector('[data-month]')).toBeTruthy()
  await click(b('Day')); expect(due(el, 'checkin')).toBeTruthy()
  document.body.innerHTML = ''; el = await mount()
  expect(due(el, 'lifestyle')).toBeTruthy()
})

test('check-in rule per date: done, sent late, missed, late, upcoming', () => {
  // Saturdays (5). Sent Dec 5; Dec 12's came in on the 13th; Dec 19 skipped. Today is Mon Dec 21.
  const o = { sent: ['2026-12-13', '2026-12-05'], checkinDay: 5, frequency: 'weekly', startDate: '2026-11-01', from: '2026-12-01', today: '2026-12-21' }
  expect(checkinOn('2026-12-05', o)).toMatchObject({ state: 'done' })
  expect(checkinOn('2026-12-12', o)).toEqual({ state: 'done', sentOn: '2026-12-13' })
  expect(checkinOn('2026-12-19', o)).toEqual({ state: 'missed' })
  expect(checkinOn('2026-12-21', o)).toEqual({ state: 'late', lateDays: 2 })
  expect(checkinOn('2026-12-26', o)).toEqual({ state: 'upcoming' })
  expect(checkinOn('2026-12-22', o)).toBe(null)
  expect(checkinOn('2026-12-26', { ...o, off: true })).toBe(null)
})
