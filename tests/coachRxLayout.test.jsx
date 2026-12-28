// @vitest-environment jsdom
// Update 235: My Stats, hide until tomorrow, touchpoint goal, and the Index pages
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { localDateStr } from '../src/lib/weeks'
import { addDays } from '../src/lib/dashboard'
let sb, locked = false
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) },
  rpc: async () => ({ data: [], error: null }), storage: { from: () => loose({}) }, channel: () => loose({ subscribe: () => ({}) }), removeChannel: () => {},
} }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'coach1', role: 'coach' }, inboxId: 'coach1', programsLocked: locked }) }))
vi.mock('../src/lib/push', () => ({ notifyEvent: () => {}, callApi: async () => ({}) }))
import CoachHome from '../src/pages/coach/CoachHome'
import CoachLibrary from '../src/pages/coach/CoachLibrary'
import { statCards } from '../src/pages/coach/MyStats'
import { menuFor, sectionFor } from '../src/lib/coachNav'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
window.scrollTo = () => {}
const today = localDateStr()
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise(r => setTimeout(r, 20)) }) }
async function mount(path, node) {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/coach" element={<CoachHome />} /><Route path="/coach/library/:tab?" element={<CoachLibrary />} /></Routes></MemoryRouter>) })
  await settle(); return el
}
const btn = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.includes(t))
const click = async b => { await act(async () => { b.click() }); await settle() }
const type = (inp, v) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, v); inp.dispatchEvent(new Event('input', { bubbles: true })) })
const choose = (sel, v) => act(async () => { sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })) })
beforeEach(() => {
  document.body.innerHTML = ''; localStorage.clear(); locked = false
  sb = makeSb({
    profiles: [{ id: 'c1', role: 'client', full_name: 'Izzy Quinn', status: 'active', plan: '1:1' }, { id: 'c2', role: 'client', full_name: 'Sam Holt', status: 'active', plan: '1:1' }, { id: 'coach1', role: 'coach' }],
    messages: [{ id: 'm', sender_id: 'coach1', recipient_id: 'c1', created_at: new Date().toISOString() }],
    bookings: [{ client_id: 'c2', starts_at: addDays(today, -10) + 'T15:00:00Z', status: 'completed' }],
    exercise_library: [{ id: 'e2', name: 'Bench', category: 'Push', metric: 'reps', video_url: 'https://v.example/b' }, { id: 'e1', name: 'AirBike', category: 'Cardio', metric: 'time' }],
    routine_library: [{ id: 'r1', kind: 'warmup', name: 'Upper Prep', body: 'Arm circles' }, { id: 'r2', kind: 'cooldown', name: 'Hip Reset', body: 'Couch stretch' }],
    metric_groups: [{ id: 'g1', name: 'Gas Tank', position: 0 }], metric_tests: [{ id: 't1', group_id: 'g1', name: '2k Row', unit: 'time', better: 'lower', position: 0 }],
    metric_results: [{ id: 'x', client_id: 'c1', test_id: 't1', value: 444, tested_on: today }],
  })
})

test('My Stats: four cards, and the period changes the numbers', async () => {
  const el = await mount('/coach')
  const card = () => el.querySelector('[data-stat-card]').textContent
  expect(card()).toBe('21:1 coaching0Group coaching')
  await click(el.querySelector('[aria-label="Show Consult rate"]')); expect(card()).toContain('50%')
  await choose(el.querySelector('[aria-label="Stats period"]'), '7'); expect(card()).toContain('0%')   // that call was 10 days ago
  await click(el.querySelector('[aria-label="Show Touchpoints"]')); expect(card()).toContain('50%')
  await click(el.querySelector('[aria-label="Show Exercise compliance"]')); expect(card()).toContain('–')   // nobody has a program
})

test('stat maths: group clients count for compliance but not for calls or messages', () => {
  const cards = statCards({ clients: [{ id: 'a' }], everyone: [{ id: 'a' }, { id: 'g' }], stats: { a: { pct7: 100 }, g: { pct7: 50 } }, lastContact: {}, consults: null, days: 7, today })
  expect(cards.map(c => c.value ?? c.pct)).toEqual([2, 75, null, 0])
  expect(cards[0].split).toEqual([[1, '1:1 coaching'], [1, 'Group coaching']])   // Update 237: never one lump number
})

test('hide a client until tomorrow, then bring them back', async () => {
  let el = await mount('/coach')
  const rows = e => [...e.querySelectorAll('[data-attention-row]')].map(r => r.dataset.attentionRow)
  expect(rows(el)).toEqual(['Izzy Quinn', 'Sam Holt'])
  await click(el.querySelector('[aria-label="Hide Sam Holt until tomorrow"]')); expect(rows(el)).toEqual(['Izzy Quinn'])
  el = await mount('/coach'); expect(rows(el)).toEqual(['Izzy Quinn'])      // remembered
  await click(btn(el, 'Hidden today (1)')); expect(rows(el)).toEqual(['Sam Holt'])
  await click(el.querySelector('[aria-label="Show Sam Holt again"]')); expect(rows(el)).toEqual(['Izzy Quinn', 'Sam Holt'])
  localStorage.setItem('ws-attention-hidden', JSON.stringify({ c2: addDays(today, -1) }))
  el = await mount('/coach'); expect(rows(el)).toEqual(['Izzy Quinn', 'Sam Holt'])   // yesterday's hide has worn off
})

test('touchpoint goal: raising it to 2 messages un-ticks a client with 1', async () => {
  const el = await mount('/coach')
  expect(el.querySelector('[data-touch="Izzy Quinn"] .rx-tick')).toBeTruthy()
  await click(el.querySelector('[aria-label="Touchpoint goal"]'))
  await choose(el.querySelector('[aria-label="Contacts per week"]'), '2')
  expect(el.querySelector('[data-touch="Izzy Quinn"] .rx-tick')).toBe(null)
  expect(el.textContent).toContain('0 of 2 clients contacted at least 2 times')
})

test('Index menu has a page per library and they all light the Index tab', () => {
  expect(menuFor('/coach/library').map(i => i.label).slice(0, 8)).toEqual(['Exercises', 'Warm-ups', 'Cool-downs', 'Conditioning', 'Metric groups', 'Lifestyle Rx', 'Foods', 'Programs'])
  expect(sectionFor('/coach/library/warmups')).toBe('index')
})

test('Exercises: sort, search, add, edit and the ⋮ menu', async () => {
  const el = await mount('/coach/library')
  const names = () => [...el.querySelectorAll('[data-exercise]')].map(r => r.dataset.exercise)
  expect(names()).toEqual(['AirBike', 'Bench'])
  await click(btn(el, 'Exercise name')); expect(names()).toEqual(['Bench', 'AirBike'])
  await type(el.querySelector('[aria-label="Search exercises"]'), 'cardio'); expect(names()).toEqual(['AirBike'])
  await type(el.querySelector('[aria-label="Search exercises"]'), '')
  expect(el.querySelector('[placeholder="Exercise name"]')).toBe(null)          // form is closed until asked for
  await click(btn(el, 'Add exercise')); await type(el.querySelector('[placeholder="Exercise name"]'), 'Cable Row'); await click(btn(el, 'Add to library'))
  expect(names()).toContain('Cable Row'); expect(el.querySelector('[placeholder="Exercise name"]')).toBe(null)
  await click(btn(el.querySelector('[data-exercise="Bench"]'), 'Edit')); expect(el.querySelector('[placeholder="Exercise name"]').value).toBe('Bench')
  await type(el.querySelector('[placeholder="Exercise name"]'), 'Bench Press'); await click(btn(el, 'Save changes'))
  expect(sb.db.exercise_library.find(e => e.id === 'e2').name).toBe('Bench Press')
  await click(el.querySelector('[aria-label="More for Bench Press"]'))
  expect([...el.querySelectorAll('[role="menuitem"]')].map(b => b.textContent)).toEqual(['Swaps', 'Find a different video', 'Push video to programs', 'Remove from library'])
  globalThis.confirm = () => true
  await click(btn(el, 'Remove from library')); expect(names()).not.toContain('Bench Press')
})

test('warm-ups and cool-downs are separate; a new one saves as the right kind', async () => {
  let el = await mount('/coach/library/warmups')
  expect(el.textContent).toContain('Upper Prep'); expect(el.textContent).not.toContain('Hip Reset')
  el = await mount('/coach/library/cooldowns')
  expect(el.textContent).toContain('Hip Reset'); expect(el.textContent).not.toContain('Upper Prep')
  await click(btn(el, 'Add cool-down')); await type(el.querySelector('input[placeholder^="Name"]'), 'Shoulders')
  const box = el.querySelector('textarea')
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'Hang 60s'); box.dispatchEvent(new Event('input', { bubbles: true })) })
  await click(btn(el, 'Add to library'))
  expect(sb.db.routine_library.find(r => r.name === 'Shoulders').kind).toBe('cooldown')
})

test('Metric groups page edits tests without showing or logging anyone’s results', async () => {
  const el = await mount('/coach/library/metrics')
  expect(el.textContent).toContain('1 test'); await click(btn(el, 'Gas Tank'))
  expect(el.textContent).toContain('MEASURED IN'); expect(el.textContent).not.toContain('7:24')
  await click(el.querySelector('[role="button"]')); expect(el.textContent).toContain('Edit test'); expect(btn(el, 'Log')).toBeFalsy()
})

test('assistants can look but get no add, edit or tools; an unknown page falls back to Exercises', async () => {
  locked = true
  const el = await mount('/coach/library/nope')
  expect(el.textContent).toContain('View only.'); expect(el.textContent).toContain('AirBike')
  for (const t of ['Add exercise', 'Edit', 'Library tools']) expect(btn(el, t)).toBeFalsy()
})
