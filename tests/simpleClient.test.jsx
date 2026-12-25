// @vitest-environment jsdom
// Update 220: Daily Rx cards, the Lifestyle page, the macro boxes on Eat, and
// everything that came off Home still having a home.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { localDateStr } from '../src/lib/weeks'
import { addDays } from '../src/lib/dashboard'
import { DAILY_TOTALS } from '../src/lib/foodlog'
import { macroForm, readMacros, readBody, lifestyleCount, formKcal } from '../src/lib/lifestyle'
import { lockedPath } from '../src/lib/checkinNag'
import { tabFor } from '../src/lib/clientRx'

let sb
vi.mock('../src/lib/supabase', () => ({ supabase: { from: t => sb.from(t), rpc: async () => ({ data: [], error: null }) } }))
const auth = { profile: null, session: null, signOut: () => {}, refreshProfile: async () => {} }
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../src/lib/push', () => ({ callApi: async () => ({}) }))

import DailyRx from '../src/pages/client/DailyRx'
import ClientLifestyle from '../src/pages/client/ClientLifestyle'
import ClientEat from '../src/pages/client/ClientEat'
import ClientOverview, { ClientMyPlan } from '../src/pages/client/ClientOverview'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const today = localDateStr()
const tick = (ms = 25) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const btn = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.includes(t))
const box = (el, label) => el.querySelector(`input[aria-label="${label}"]`)
const type = (el, label, v) => act(async () => {
  const i = box(el, label)
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, v)
  i.dispatchEvent(new Event('input', { bubbles: true }))
})
async function mount(node, path = '/app') {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>) })
  await tick(); await tick()
  return el
}
const lifestyle = path => mount(<Routes><Route path="/app" element={<p>HOME</p>} /><Route path="/app/lifestyle" element={<ClientLifestyle />} /></Routes>, path)
beforeEach(() => {
  document.body.innerHTML = ''
  auth.profile = { id: 'me', full_name: 'Izzy Quinn', protein_g: 146, carbs_g: 320, fat_g: 52, steps_target: 10000 }
  sb = makeSb({ profiles: [auth.profile], meal_logs: [], daily_logs: [], meal_plans: [], client_todos: [{ id: 't1', client_id: 'me', label: 'Drink water', position: 0 }], client_todo_ticks: [] })
  window.confirm = () => true
})

test('rules: macros go together, blanks never wipe, commas work', () => {
  expect(formKcal({ p: '146', c: '320', f: '52', fi: '' })).toBe(2332)
  expect(readMacros({ p: '', c: '', f: '', fi: '' })).toEqual({ empty: true })
  expect(readMacros({ p: '150', c: '', f: '', fi: '' }).error).toContain('carbohydrates and fat')
  expect(readMacros({ p: '150', c: '0', f: 'x', fi: '' }).error).toContain('Fat')
  expect(readBody({ weight: '218,4', steps: '10,500', sleep_hours: '' }, { weight: '', steps: '', sleep_hours: '' })).toEqual({ patch: { weight: 218.4, steps: 10500 } })
  expect(readBody({ weight: '200', steps: '', sleep_hours: '8' }, { weight: '200', steps: '9000', sleep_hours: '8' })).toEqual({ patch: { steps: null } })
  expect(readBody({ weight: '2184', steps: '', sleep_hours: '' }, { weight: '', steps: '', sleep_hours: '' }).error).toContain('Weight')
  expect(macroForm([{ meal: 'Lunch', logged_on: today, protein_g: 50, carbs_g: 60, fat_g: 10 }]).source).toBe('items')
  expect(lifestyleCount([], { steps: 0, weight: null })).toEqual({ done: 1, total: 4 })
})

test('a locked client can’t log around the lock, and the right tab lights up', () => {
  expect(lockedPath('/app/lifestyle')).toBe(true)
  expect(lockedPath('/app/nutrition/log')).toBe(true)
  expect(tabFor('/app/lifestyle')).toBe('home')
  expect(tabFor('/app/overview')).toBe('progress')
})

test('Lifestyle: one page saves food, weight, steps and sleep, and leaves the rest of the day alone', async () => {
  sb.db.daily_logs.push({ id: 'd', client_id: 'me', log_date: today, energy: 7, steps: 4000, steps_source: 'shortcut' })
  const el = await lifestyle('/app/lifestyle')
  expect(btn(el, 'Finish Lifestyle').disabled).toBe(true)
  expect(box(el, 'Steps').value).toBe('4000')
  await type(el, 'Protein', '146'); await type(el, 'Carbohydrates', '320')
  await act(async () => btn(el, 'Finish Lifestyle').click()); await tick()
  expect(el.textContent).toContain('Add fat too'); expect(sb.db.meal_logs).toHaveLength(0)
  await type(el, 'Fat', '52'); await type(el, 'Weight', '218.4')
  expect(el.querySelector('[data-locked="Calories"]').textContent).toContain('2,332')
  await act(async () => btn(el, 'Finish Lifestyle').click()); await tick(); await tick()
  expect(el.textContent).toBe('HOME')
  expect(sb.db.meal_logs).toHaveLength(1)
  expect(sb.db.meal_logs[0]).toMatchObject({ client_id: 'me', logged_on: today, meal: DAILY_TOTALS, protein_g: 146, carbs_g: 320, fat_g: 52 })
  expect(sb.db.daily_logs).toHaveLength(1)
  expect(sb.db.daily_logs[0]).toMatchObject({ weight: 218.4, energy: 7, steps: 4000, steps_source: 'shortcut' })
})

test('Lifestyle: a past day saves to that day; a future one falls back to today', async () => {
  const y = addDays(today, -1)
  const el = await lifestyle('/app/lifestyle?d=' + y)
  await type(el, 'Sleep', '7.5')
  await act(async () => btn(el, 'Finish Lifestyle').click()); await tick()
  expect(sb.db.daily_logs[0]).toMatchObject({ log_date: y, sleep_hours: 7.5 })
  expect((await lifestyle('/app/lifestyle?d=' + addDays(today, 2))).textContent).toContain('Today')
})

test('Eat: boxes show logged foods, typing replaces them, and the food log can be put back', async () => {
  sb.db.meal_logs.push({ id: 'm1', client_id: 'me', logged_on: today, meal: 'Lunch', meal_name: 'Chicken', protein_g: 50, carbs_g: 60, fat_g: 10 })
  const el = await mount(<ClientEat />)
  expect(box(el, 'Protein').value).toBe('50')
  expect(btn(el, 'Save totals').disabled).toBe(true)
  for (const h of ['/app/nutrition/log', '/app/nutrition/plan', '/app/nutrition/shopping']) expect(el.querySelector(`a[href="${h}"]`)).toBeTruthy()
  await type(el, 'Protein', '180')
  await act(async () => btn(el, 'Save totals').click()); await tick(); await tick()
  expect(sb.db.meal_logs.find(r => r.meal === DAILY_TOTALS)).toMatchObject({ protein_g: 180, carbs_g: 60, fat_g: 10 })
  expect(sb.db.meal_logs).toHaveLength(2)
  await act(async () => btn(el, 'Use my food log').click()); await tick(); await tick()
  expect(sb.db.meal_logs.map(r => r.id)).toEqual(['m1'])
  expect(box(el, 'Protein').value).toBe('50')
})

test('Home: Lifestyle and Check In cards open on tap', async () => {
  sb.db.daily_logs.push({ client_id: 'me', log_date: today, weight: 218.4 })
  const weekly = { state: 'due', dueDate: today, open: true, lateDays: 0 }
  const el = await mount(<DailyRx profile={auth.profile} weekly={weekly} />)
  expect(el.textContent).toContain('1/4')
  expect(el.textContent).not.toContain('Carbohydrates')
  await act(async () => btn(el, 'Lifestyle').click())
  expect(el.textContent).toContain('/ 2,332'); expect(el.textContent).toContain('218.4 lb')
  expect(el.querySelector(`a[href="/app/lifestyle?d=${today}"]`)).toBeTruthy()
  await act(async () => btn(el, 'Check In').click())
  expect(el.querySelector('a[href="/app/checkin"]')).toBeTruthy()
  const none = await mount(<DailyRx profile={auth.profile} weekly={null} />)
  expect(none.textContent).not.toContain('Check In')
})

test('nothing that came off Home was lost', async () => {
  const week = await mount(<ClientOverview />, '/app/overview')
  for (const t of ['How are you feeling today?', 'This week\'s to-do', 'Drink water', 'Week of coaching', 'Progress to goal']) expect(week.textContent).toContain(t)
  await act(async () => btn(week, '4').click()); await tick()
  expect(sb.db.daily_logs[0]).toMatchObject({ log_date: today, readiness: 4 })
  const plan = await mount(<ClientMyPlan />, '/app/my-plan')
  for (const t of ['Daily macros', 'Weekly training split', 'Client profile']) expect(plan.textContent).toContain(t)
})
