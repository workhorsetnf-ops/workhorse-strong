// @vitest-environment jsdom
// Paste a whole meal plan and fit it to the client's macros (Update 250).
import { test, vi, beforeEach } from 'vitest'
import assert from 'node:assert/strict'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { parseMealPlan, parseFoodLine, matchFood, resolvePlan, fitPlan, scaleSwap, onTarget, savePlan, unsettled } from '../src/lib/mealPaste'
import { sumMacros } from '../src/lib/mealplan'

let sb
vi.mock('../src/lib/supabase', () => ({ supabase: { from: (...a) => sb.from(...a) } }))
import CoachNutrition from '../src/pages/coach/CoachNutrition'

const food = (id, name, category, protein, carbs, fat, fiber = 0) => ({ id, name, category, protein, carbs, fat, fiber })
const LIB = [
  food('chx', 'Chicken Breast (cooked)', 'Protein', 31, 0, 3.6), food('raw', 'Tyson Frozen Chicken Breast (raw)', 'Protein', 22, 0, 2),
  food('eggs', 'Whole Eggs', 'Protein', 12.6, 0.7, 9.5), food('whites', 'Egg Whites', 'Protein', 11, 0.7, 0.2),
  food('whey', 'Whey Protein', 'Protein', 80, 8, 6), food('rice', 'White Rice (cooked)', 'Carb', 2.7, 28, 0.3, 0.4),
  food('cakes', 'Rice Cakes', 'Carb', 8, 80, 3, 4), food('oats', 'Oats (dry)', 'Carb', 13, 68, 6.5, 10),
  food('pb', 'Peanut Butter', 'Fat', 25, 20, 50, 6), food('oil', 'Olive Oil', 'Fat', 0, 0, 100), food('broc', 'Broccoli', 'Veg', 2.8, 7, 0.4, 2.6),
]
const PLAN = `Breakfast
Oats (dry) 80g
Whey Protein 35g - mix in after cooking
Whole Eggs 100g (2 large)
Swap: rice cakes 60g + egg whites 200g

Lunch
Chicken Breast (cooked) 210g
White Rice (cooked) 200g
Broccoli 150g
Olive Oil 10g`
const T = { p: 180, c: 200, f: 60, kcal: 2060, fi: 35 }
const line = s => { const { name, grams, note, amountNote, macros } = parseFoodLine(s); return [name, grams, note, amountNote, macros] }

test('reads weights however they are written', () => {
  assert.deepEqual(line('80g Oats (dry)'), ['Oats (dry)', 80, '', '', null])
  assert.deepEqual(line('Rice: 200 g'), ['Rice', 200, '', '', null])
  assert.deepEqual(line('Chicken breast (6 oz)'), ['Chicken breast', 170, '', '', null])
  assert.deepEqual(line('8 oz (227g) sirloin'), ['Sirloin', 227, '', '', null])
  assert.deepEqual(line('1½ lb cod'), ['Cod', 680, '', '', null])
  assert.deepEqual(line('1 tbsp (15g) Peanut Butter'), ['Peanut Butter', 15, '', '1 tbsp', null])
  assert.deepEqual(line('Whole Eggs 100g (2 large)'), ['Whole Eggs', 100, '', '2 large', null])
  assert.deepEqual(line('93/7 Ground Beef 180g cooked'), ['93/7 Ground Beef (cooked)', 180, '', '', null])
  assert.deepEqual(line('210g Chicken (P: 65g, C: 0g, F: 7.5g)'), ['Chicken', 210, '', '', { p: 65, c: 0, f: 7.5 }])
  assert.deepEqual(line('Greek yogurt 250g 160 kcal 25P / 9C / 1F'), ['Greek yogurt', 250, '', '', { p: 25, c: 9, f: 1 }])
})

test('never guesses a weight', () => {
  for (const [s, name] of [['1 cup rice', 'Rice'], ['2 eggs', 'Eggs'], ['3 rice cakes', 'Rice cakes'], ['150-200g potato', 'Potato'], ['Broccoli', 'Broccoli'], ['Oats 0g', 'Oats']]) {
    const it = parseFoodLine(s)
    assert.equal(it.grams, null, s); assert.ok(it.why, s); assert.equal(it.name, name)
  }
})

test('a plan becomes meals, foods, notes and swaps', () => {
  const { meals, skipped } = parseMealPlan(PLAN)
  assert.deepEqual(meals.map(m => [m.label, m.items.length, m.swap]), [['Breakfast', 3, 'Swap: rice cakes 60g + egg whites 200g'], ['Lunch', 4, '']])
  assert.equal(meals[0].items[1].note, 'mix in after cooking')
  assert.deepEqual(skipped, [])
})

test('the meal plan skill’s full write-up pastes as it is', () => {
  const { meals } = parseMealPlan(`**Plan Overview**
| | Protein | Carbs | Fat |
|---|---|---|---|
| Meal 1 | 50g | 60g | 15g |
---
**Meal 1 – Turkey Bowl (Pre-Workout)**

Ingredients (Cooked Weights):
* 180g Ground Turkey (P: 45g, C: 0g, F: 13g)
* 200g White Rice (P: 5g, C: 56g, F: 1g)
* Cumin, lime juice (negligible macros)

Meal Macronutrients: Protein: 50g | Carbs: 56g | Fat: 14g

Cooking Instructions:
1. Heat 5g oil in a pan.
2. Breakfast - serve with 200g rice.

Snack 1 – Shake
Ingredients:
* 40g Whey Protein (P: 32g, C: 3g, F: 2g)

Total Daily Macronutrients:
Protein: 82g | Carbohydrates: 59g | Fat: 16g
(Target: Protein 80g | Carbs 60g | Fat 15g)

Shopping List
Proteins:
- Ground Turkey — 2 lb
Would you like to swap out any individual meal?`)
  assert.deepEqual(meals.map(m => [m.label, m.items.map(i => `${i.name} ${i.grams}`)]), [
    ['Meal 1 - Turkey Bowl (Pre-Workout)', ['Ground Turkey 180', 'White Rice 200']], ['Snack 1 - Shake', ['Whey Protein 40']]])
  const [turkey] = resolvePlan({ meals }, LIB)
  assert.equal(turkey.source, 'pasted'); assert.equal(turkey.protein100, 25)
})

test('foods on one line, swaps under their own heading, and a second day', () => {
  const { meals, skipped } = parseMealPlan('Breakfast: oats 80g, whey 35g\nBreakfast sausage 60g\nDinner\nsalmon 150g\nSubstitution for Meal 1:\n* 150g Turkey\n* 100g Rice\nDay 1\nDay 2\nLunch\nrice 10g')
  assert.deepEqual(meals.map(m => [m.label, m.items.map(i => i.name), m.swap]), [['Breakfast', ['Oats', 'Whey', 'Breakfast sausage'], 'Swap: Turkey 150 g + Rice 100 g'], ['Dinner', ['Salmon'], '']])
  assert.match(skipped.at(-1).why, /first day/)
})

test('only a clear match is used, raw is never swapped for cooked', () => {
  const m = n => { const x = matchFood(n, LIB); return [x.food?.id, x.sure] }
  assert.deepEqual(m('grilled chicken breast'), ['chx', true])
  assert.deepEqual(m('chicken breast'), ['chx', false])
  assert.deepEqual(m('oats'), ['oats', false])
  for (const n of ['raw chicken breast', 'eggs', 'rice', 'butter', 'peanut butter powder', 'turkey']) assert.equal(m(n)[0], undefined, n)
  assert.deepEqual(matchFood('eggs', LIB).options.map(f => f.id).sort(), ['eggs', 'whites'])
})

test('fitting lands several different clients on their macros and keeps notes honest', () => {
  const parsed = parseMealPlan(PLAN), base = resolvePlan(parsed, LIB)
  for (const t of [T, { p: 160, c: 210, f: 55 }, { p: 225, c: 300, f: 75 }, { p: 185, c: 225, f: 65 }]) {
    const { lines } = fitPlan(parsed.meals, base, t), got = sumMacros(lines)
    for (const k of ['p', 'c', 'f']) assert.ok(Math.abs(got[k] - t[k]) / t[k] <= 0.05, `${JSON.stringify(t)} ${k} ${got[k]}`)
    assert.ok(lines.every((l, i) => l.food_id === base[i].food_id && l.grams > 0))
  }
  const { lines, swaps } = fitPlan(parsed.meals, base, { p: 225, c: 300, f: 75 })
  const eggs = lines.find(l => l.food_id === 'eggs')
  assert.equal(eggs.amountNote, eggs.grams === 100 ? '2 large' : '')
  assert.equal(lines.find(l => l.food_id === 'whey').note, 'mix in after cooking')
  assert.notEqual(swaps[0], parsed.meals[0].swap)
  assert.equal(scaleSwap('Swap: 93/7 beef 200 g + oil 10g', 1.5), 'Swap: 93/7 beef 300 g + oil 15g')
  assert.equal(onTarget(sumMacros(lines), { p: 225, c: 300, f: 75 }), true)
})

test('a failed save leaves the old plan alone', async () => {
  const parsed = parseMealPlan(PLAN), lines = resolvePlan(parsed, LIB)
  assert.equal(unsettled(lines).length, 0)
  const real = makeSb({ meal_plan_meals: [{ id: 'old', client_id: 'c1' }] })
  const broken = { from: t => (t === 'meal_plan_items' ? { insert: async () => ({ error: { message: 'offline' } }) } : real.from(t)) }
  await assert.rejects(savePlan(broken, 'c1', { meals: parsed.meals, swaps: ['', ''], lines, replaceIds: ['old'] }), /offline/)
  assert.deepEqual(real.db.meal_plan_meals.map(m => m.id), ['old'])
})

// ---------- screen
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const wait = () => new Promise(r => setTimeout(r, 15))
const click = el => act(async () => { el.click(); await wait() })
const btn = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === t)
async function type(el, v) {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement
  await act(async () => { Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); await wait() })
}
async function openPaste(text) {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={['/n/c1']}><Routes><Route path="/n/:clientId" element={<CoachNutrition />} /></Routes></MemoryRouter>); await wait() })
  await click(btn(el, 'Paste meal plan'))
  await type(el.querySelector('[aria-label="Meal plan text"]'), text)
  return el
}
const plan = () => sb.db.meal_plan_items.filter(i => i.client_id === 'c1')
beforeEach(() => {
  document.body.innerHTML = ''
  sb = makeSb({
    profiles: [{ id: 'c1', full_name: 'Test Client', protein_g: 180, carbs_g: 200, fat_g: 60, calories: 2060 }],
    food_library: LIB.map(f => ({ ...f })), meal_plans: [{ client_id: 'c1', fiber_target: 42 }],
    meal_plan_meals: [{ id: 'm0', client_id: 'c1', label: 'Old meal', position: 0 }, { id: 'zz', client_id: 'c2', label: 'Someone else', position: 0 }], meal_plan_items: [],
  })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

test('paste, fit to macros, replace the plan', async () => {
  const el = await openPaste(PLAN)
  assert.equal(el.querySelector('section input[type=checkbox]').checked, true)   // off target as pasted
  assert.equal(plan().length, 0)                                                 // nothing written yet
  await click(btn(el, 'Replace plan'))
  assert.deepEqual(sb.db.meal_plan_meals.filter(m => m.client_id === 'c1').map(m => m.label), ['Breakfast', 'Lunch'])
  assert.ok(sb.db.meal_plan_meals.some(m => m.id === 'zz'))
  assert.equal(sb.db.meal_plans[0].fiber_target, 42)
  assert.equal(plan().length, 7)
  assert.equal(onTarget(sumMacros(plan()), T), true)
  assert.equal(el.querySelector('[aria-label="Paste meal plan"]'), null)
})

test('fit off keeps the grams exactly as pasted; add keeps the old meals', async () => {
  let el = await openPaste(PLAN)
  await click(el.querySelector('section input[type=checkbox]'))
  await click(btn(el, 'Replace plan'))
  assert.deepEqual(plan().map(i => i.grams), [80, 35, 100, 210, 200, 150, 10])
  assert.equal(plan()[2].note, '2 large')
  el = await openPaste('Snack\nWhey Protein 40g')
  await click(el.querySelectorAll('section input[type=radio]')[1])
  assert.equal(el.querySelector('section input[type=checkbox]').checked, false)
  await click(btn(el, 'Add to plan'))
  assert.deepEqual(sb.db.meal_plan_meals.filter(m => m.client_id === 'c1').map(m => [m.label, m.position]), [['Breakfast', 0], ['Lunch', 1], ['Snack', 2]])
})

test('flagged foods block saving until they are fixed', async () => {
  const el = await openPaste('Lunch\nEggs 100g\n1 cup White Rice\nBison 150g')
  const save = btn(el, 'Replace plan')
  assert.equal(save.disabled, true)
  assert.ok(el.textContent.includes('3 foods need a fix'))
  await click(btn(el, 'Whole Eggs'))
  await type(el.querySelector('[aria-label="White Rice grams"]'), '180')
  await click(btn(el.querySelector('[data-food="Bison"]'), '+ New food'))
  const num = t => [...el.querySelectorAll('form label')].find(l => l.textContent.startsWith(t)).querySelector('input')
  await type(num('Protein'), '28'); await type(num('Fat'), '9')
  await click(btn(el, 'Add to library'))
  assert.ok(sb.db.food_library.some(f => f.name === 'Bison' && f.protein === 28))
  assert.equal(save.disabled, false)
  await click(el.querySelector('section input[type=checkbox]'))
  await click(save)
  assert.deepEqual(plan().map(i => [i.food_name, i.grams]), [['Whole Eggs', 100], ['White Rice (cooked)', 180], ['Bison', 150]])
})
