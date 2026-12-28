// @vitest-environment jsdom
// Fixing foods already logged (Update 234): today's log and past days.
import { test, vi, beforeEach } from 'vitest'
import assert from 'node:assert/strict'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { foodForm, readFood, splitPortion, withAmount } from '../src/lib/foodEdit'
import { localDateStr } from '../src/lib/weeks'
import { shiftDate } from '../src/lib/foodHistory'

let sb
vi.mock('../src/lib/supabase', () => ({ supabase: { from: (...a) => sb.from(...a) } }))
const profile = { id: 'u1', protein_g: 180, carbs_g: 200, fat_g: 60, calories: 2060 }
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile }) }))
import ClientNutrition from '../src/pages/client/ClientNutrition'
import ClientEat from '../src/pages/client/ClientEat'
import { DayLog } from '../src/pages/coach/FoodLogViews'

const TODAY = localDateStr(), YDAY = shiftDate(TODAY, -1), OLD = shiftDate(TODAY, -3)
const oats = { id: 'o', client_id: 'u1', meal: 'Breakfast', meal_name: 'Oats — 80g', grams: 80, protein_g: 10, carbs_g: 54, fat_g: 6, fiber_g: 8, logged_on: TODAY }

// ---------- rules
test('splitPortion reads grams, servings and foods with no portion', () => {
  assert.deepEqual(splitPortion(oats), { name: 'Oats', amount: 80, unit: 'g' })
  assert.deepEqual(splitPortion({ meal_name: 'Whey (ON) — 1.5× serving' }), { name: 'Whey (ON)', amount: 1.5, unit: 'serving' })
  assert.equal(splitPortion({ meal_name: 'Turkey wrap' }).unit, null)
  assert.equal(splitPortion(null).unit, null)
})

test('changing the portion scales from the original, however it is typed', () => {
  let f = foodForm(oats)
  for (const v of ['1', '16', '160']) f = withAmount(f, oats, v)
  assert.deepEqual([f.p, f.c, f.f, f.fi], ['20', '108', '12', '16'])
  assert.deepEqual(readFood(f, oats).values, { meal: 'Breakfast', meal_name: 'Oats — 160g', grams: 160, protein_g: 20, carbs_g: 108, fat_g: 12, fiber_g: 16 })
  assert.equal(withAmount(f, oats, '').p, '20')   // clearing the box doesn't zero the macros
  const whey = { meal_name: 'Whey — 1× serving', protein_g: 25 }
  assert.equal(readFood(withAmount(foodForm(whey), whey, '1,5'), whey).values.meal_name, 'Whey — 1.5× serving')
})

test('an untouched food saves back exactly as it was', () => {
  const { values } = readFood(foodForm(oats), oats)
  for (const k of Object.keys(values)) assert.equal(values[k], oats[k], k)
})

test('readFood rejects bad input and never files a food as daily totals', () => {
  assert.ok(readFood({ ...foodForm(oats), name: ' ' }, oats).error)
  assert.ok(readFood({ ...foodForm(oats), p: 'abc' }, oats).error)
  assert.ok(readFood({ ...foodForm(oats), p: '-5' }, oats).error)
  assert.ok(readFood({ ...foodForm(oats), amount: '' }, oats).error)
  assert.equal(readFood({ name: 'x', meal: 'Daily totals' }).values.meal, 'Other')
})

// ---------- screens
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const wait = () => new Promise(r => setTimeout(r, 15))
async function mount(node, url = '/app/nutrition/log') {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[url]}>{node}</MemoryRouter>) })
  await act(wait)
  return el
}
const click = el => act(async () => { el.click(); await wait() })
const btn = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === t)
const field = (root, t) => [...root.querySelectorAll('form label')].find(l => l.textContent.startsWith(t)).querySelector('input,select')
async function type(el, v) {
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement
  await act(async () => { Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) })
}
const row = id => sb.db.meal_logs.find(l => l.id === id)

beforeEach(() => {
  document.body.innerHTML = ''
  sb = makeSb({ meal_logs: [
    { ...oats },
    { ...oats, id: 'y', meal_name: 'Rice — 200g', grams: 200, meal: 'Lunch', logged_on: YDAY },
    { ...oats, id: 'old', meal_name: 'Turkey wrap', grams: null, meal: 'Lunch', logged_on: OLD },
  ] })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

test('today: tap a food, change the grams and meal, save', async () => {
  const el = await mount(<ClientNutrition />)
  await click(el.querySelector('[aria-label="Edit Oats — 80g"]'))
  await type(field(el, 'Grams'), '40')
  assert.equal(field(el, 'Protein').value, '5')
  await type(field(el, 'Meal'), 'Dinner')
  await click(btn(el, 'Save changes'))
  assert.equal(row('o').meal_name, 'Oats — 40g'); assert.equal(row('o').grams, 40)
  assert.equal(row('o').protein_g, 5); assert.equal(row('o').meal, 'Dinner')
  assert.equal(row('y').meal_name, 'Rice — 200g')
  assert.equal(el.querySelector('form'), null)
  assert.ok(el.textContent.includes('Oats — 40g'))
})

test('past day from the Eat link: fix, delete and add land on that day, not today', async () => {
  const el = await mount(<ClientNutrition />, `/app/nutrition/log?day=${OLD}`)
  await click(el.querySelector('[aria-label="Edit Turkey wrap"]'))
  await type(field(el, 'Protein'), '35')
  await click(btn(el, 'Save changes'))
  assert.equal(row('old').protein_g, 35); assert.equal(row('old').logged_on, OLD)

  await click([...el.querySelectorAll('button')].find(b => b.textContent.startsWith('Add a food to')))
  await click(btn(el, 'Add food'))
  assert.ok(el.querySelector('form [role=alert]'))   // no name yet
  await type(field(el, 'Food'), 'Banana'); await type(field(el, 'Carbs'), '27')
  await click(btn(el, 'Add food'))
  const b = sb.db.meal_logs.find(l => l.meal_name === 'Banana')
  assert.equal(b.logged_on, OLD); assert.equal(b.client_id, 'u1'); assert.equal(b.carbs_g, 27)

  await click(el.querySelector('[aria-label="Edit Turkey wrap"]'))
  await click(btn(el, 'Delete'))
  assert.equal(row('old'), undefined); assert.ok(row('o')); assert.ok(row('y'))
})

test('moving to another day closes the form, and a removed food says so', async () => {
  const el = await mount(<ClientNutrition />, `/app/nutrition/log?day=${YDAY}`)
  await click(el.querySelector('[aria-label="Edit Rice — 200g"]'))
  await click(btn(el, '‹'))
  assert.equal(el.querySelector('form'), null)
  await click(btn(el, '›'))
  await click(el.querySelector('[aria-label="Edit Rice — 200g"]'))
  sb.db.meal_logs = sb.db.meal_logs.filter(l => l.id !== 'y')
  await click(btn(el, 'Save changes'))
  assert.ok(el.querySelector('form [role=alert]').textContent.includes('no longer'))
})

test('Eat tab links to the picked day, and the coach log stays read-only text', async () => {
  const el = await mount(<ClientEat />, '/app/nutrition')
  const link = () => [...el.querySelectorAll('a')].find(a => a.textContent.includes('See or fix')).getAttribute('href')
  assert.equal(link(), '/app/nutrition/log')
  await click(el.querySelectorAll('[role=tab]')[5])
  assert.equal(link(), `/app/nutrition/log?day=${YDAY}`)
  const coach = await mount(<DayLog logs={[oats]} onRemove={() => {}} />)
  assert.equal(coach.querySelector('[aria-label^="Edit"]'), null)
})
