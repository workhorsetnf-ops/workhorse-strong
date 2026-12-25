// @vitest-environment jsdom
// Update 227: client info beside the thread on the coach's Messages page.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { Link, MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { localDateStr, mondayOf } from '../src/lib/weeks'
import { addDays } from '../src/lib/dashboard'
import { buildClientInfo, healthInsights } from '../src/lib/clientInfo'

let sb, fail
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => {
    if (t === fail) { const e = new Proxy({}, { get: (_, k) => (k === 'then' ? (a, b) => Promise.resolve({ data: null, error: { message: 'boom' } }).then(a, b) : () => e) }); return e }
    const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) })
  },
  rpc: async () => ({ data: [], error: null }),
  storage: { from: () => loose({}) }, channel: () => loose({ subscribe: () => ({}) }), removeChannel: () => {},
} }))
const auth = { profile: { id: 'coach1', role: 'coach' }, inboxId: 'coach1' }
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../src/lib/push', () => ({ notifyEvent: () => {}, clearShownNotifications: () => {}, callApi: async () => ({}) }))
let wide = true
window.matchMedia = () => ({ matches: wide, addEventListener() {}, removeEventListener() {} })
Element.prototype.scrollIntoView = () => {}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

import CoachMessages from '../src/pages/coach/CoachMessages'

const today = localDateStr()
const ago = n => addDays(today, -n)
const log = (id, d, name = 'Back Squat') => ({ client_id: id, exercise_name: name, logged_date: d, logged_at: d + 'T12:00:00', session_track: 'exercise' })
const base = o => ({ client: { id: 'c1', compliance_start: ago(200) }, schedule: null, workouts: [], daily: [], meals: [], habits: [], checkins: [], moves: [], flags: [], rhr: [], ...o })
// a workout scheduled every day of the week
const everyDay = {
  assignment: { client_id: 'c1', program_id: 'p1', week_mode: 'auto', start_date: addDays(mondayOf(today), -140) },
  blocks: [{ id: 'b1', program_id: 'p1', name: 'Block 1', weeks: 52, position: 0 }], rotationsByBlock: {}, oneOffs: [],
  daysByBlock: { b1: [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: 'd' + n, block_id: 'b1', day_number: n, day_label: 'Lift ' + n, position: 0, track: 'exercise' })) },
}

test('compliance over 7 / 30 / 90 days, streak, today', () => {
  const i = buildClientInfo(base({ schedule: everyDay, program: { id: 'p1', name: 'Hybrid' }, workouts: [0, 1, 2, 3, 4, 5, 6, 7].map(n => log('c1', ago(n))) }), today)
  expect(i.exercise).toEqual([100, 27, 9])
  expect(i.streak).toBe(8); expect(i.workouts).toBe(8)
  expect(i.today).toMatch(/^Lift/); expect(i.trainedToday).toBe(true); expect(i.next).toBe(null)
  expect(i.program).toMatch(/^Hybrid · Week \d+/)
  expect(i.attention.map(a => a.kind)).not.toContain('exercise')
})

test('days before the compliance start are never misses', () => {
  const i = buildClientInfo(base({ client: { id: 'c1', compliance_start: ago(3) }, schedule: everyDay, workouts: [log('c1', ago(3)), log('c1', ago(2)), log('c1', ago(1))] }), today)
  expect(i.exercise).toEqual([100, 100, 100])
  expect(i.lifestyle).toEqual([0, 0, 0])
})

test('needs attention: due items, pain flags, and nothing due on pause', () => {
  const d = base({ schedule: everyDay, checkins: [{ client_id: 'c1', submitted_at: ago(10) + 'T12:00:00' }], flags: [{ note: 'sharp', program_exercises: { name: 'Bench' } }] })
  const kinds = buildClientInfo(d, today).attention
  expect(kinds.map(a => a.kind)).toEqual(['pain', 'exercise', 'lifestyle', 'late'])
  expect(kinds[0].text).toBe('Pain flag: Bench: sharp'); expect(kinds[3].text).toBe('Check-in 3 days late')
  expect(buildClientInfo({ ...d, client: { ...d.client, status: 'paused' } }, today).attention.map(a => a.kind)).toEqual(['pain'])
  expect(buildClientInfo({ ...d, client: { ...d.client, plan: 'group' } }, today).attention.map(a => a.kind)).not.toContain('late')
  expect(buildClientInfo(base({}), today).attention[0].text).toBe('No program assigned')
})

test('health insights compare like with like and stay quiet on thin data', () => {
  const daily = Array.from({ length: 60 }, (_, n) => ({ log_date: ago(n), sleep_hours: n < 7 ? 7.5 : 6.5, steps: n < 30 ? 9000 : 7000, weight: n < 7 ? 200 : 202 }))
  const run = o => healthInsights({ client: { phase: 'cut', protein_g: 180 }, ...o }, new Set(), today).map(x => `${x.tone}: ${x.text}`)
  expect(run({ daily })).toEqual([
    'good: Sleep up 60 min a night vs last week (7.5 h)', 'good: Nights with 7+ hours: 7, up from 0',
    'good: Step average up 2,000 vs last month', 'good: Weight down 2 lb vs last week'])
  expect(run({ daily: daily.slice(0, 1) })).toEqual([])
  expect(run({ rhr: [{ tested_on: ago(20), value: 60 }, { tested_on: ago(1), value: 55 }] })).toEqual(['good: Resting heart rate down 5 to 55 bpm'])
  // today's half-logged food isn't judged
  expect(run({ meals: [0, 1, 2, 3].map(n => ({ logged_on: ago(n), meal: 'Lunch', protein_g: n ? 180 : 20 })) })).toEqual(['good: Hit protein 3 of 3 logged days'])
})

// ---------------------------------------------------------------- on the page
const tick = (ms = 25) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const click = async el => { await act(async () => el.click()); await tick(); await tick() }
async function mount(path = '/') {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[path]}><Link to="?client=c2">message two</Link><CoachMessages /></MemoryRouter>) })
  await tick(); return el
}
const client = (el, name) => el.querySelector(`button[aria-label="${name}"]`)
const side = el => el.querySelector('aside[aria-label="Client info"]')
beforeEach(() => {
  document.body.innerHTML = ''; localStorage.clear(); wide = true; fail = null
  sb = makeSb({ profiles: [
    { id: 'c1', role: 'client', full_name: 'Test One', age: 25, height_in: 66, goal: 'Smaller waist', goals: ['Lose Body Fat'], start_date: '2026-05-04' },
    { id: 'c2', role: 'client', full_name: 'Test Two', goal: 'Get huge' }],
  workout_logs: [log('c1', ago(1), 'Front Squat')], daily_logs: [{ client_id: 'c1', log_date: ago(1), weight: 170 }] })
})

test('opening a client shows their info; switching swaps it; groups panes hide it', async () => {
  const el = await mount()
  expect(side(el)).toBe(null)
  await click(client(el, 'Test One'))
  for (const t of ['25y · 5\' 6" · 170 lb', 'Client since May 2026', 'Smaller waist', 'Lose Body Fat', 'Front Squat']) expect(side(el).textContent).toContain(t)
  await click(client(el, 'Test Two'))
  expect(side(el).textContent).toContain('Get huge'); expect(side(el).textContent).not.toContain('Smaller waist')
  await click([...el.querySelectorAll('button')].find(b => b.textContent.includes('Broadcast')))
  expect(side(el)).toBe(null)
})

test('hiding it is remembered on a wide screen; on a narrow one it starts closed', async () => {
  let el = await mount()
  await click(client(el, 'Test One')); await click(el.querySelector('[aria-label="Hide client info"]'))
  expect(side(el)).toBe(null)
  el = await mount(); await click(client(el, 'Test One')); expect(side(el)).toBe(null)
  localStorage.clear(); wide = false
  el = await mount(); await click(client(el, 'Test One')); expect(side(el)).toBe(null)
  await click(el.querySelector('button[aria-label="Client info"]')); expect(side(el)).toBeTruthy()
  await click(el.querySelector('.ci-back')); expect(side(el)).toBe(null)
  expect(localStorage.getItem('coach-messages-sidebar')).toBe(null)
})

test('a failed load says so instead of showing zeros', async () => {
  fail = 'workout_logs'
  const el = await mount()
  await click(client(el, 'Test One'))
  expect(side(el).textContent).toContain('Couldn’t load their info: boom')
  fail = null
  await click([...side(el).querySelectorAll('button')].find(b => b.textContent === 'Try again'))
  expect(side(el).textContent).toContain('Smaller waist')
})

test('Update 228: a Message link opens that client straight away, also from another chat or a group pane', async () => {
  const el = await mount('/coach/messages?client=c1')
  await tick(); await tick()
  expect(el.querySelector('textarea').placeholder).toContain('Test One')
  expect(side(el).textContent).toContain('Smaller waist')
  const link = [...el.querySelectorAll('a')].find(a => a.textContent === 'message two')
  await click(link)
  expect(el.querySelector('textarea').placeholder).toContain('Test Two')
  await click([...el.querySelectorAll('button')].find(b => b.textContent.includes('Broadcast')))
  expect(side(el)).toBe(null)
  await click(link)
  expect(el.querySelector('textarea').placeholder).toContain('Test Two')
  await click([...el.querySelectorAll('button')].find(b => b.textContent.includes('All messages')))
  expect(el.querySelector('.msgs').className).toBe('msgs'); expect(el.textContent).toContain('Select a client or group.')
})
