// Everyone weighs uncooked (Update 251).
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { STARTER_PLAN, weighNote, shopNote, isCookedFood } from '../src/lib/mealplan.js'
import { STARTER_GROUP_PLAN, DEFAULT_GUIDE } from '../src/lib/nutritionGuide.js'
import { matchFood } from '../src/lib/mealPaste.js'

const schema = readFileSync('src/lib/schema.sql', 'utf8')
test('starter plans hold no cooked weights, and every starter food is in the library', () => {
  for (const [name] of STARTER_PLAN.flatMap(m => m.items)) { assert.ok(!isCookedFood(name), name); assert.ok(schema.includes(`('${name}',`), name) }
  for (const it of STARTER_GROUP_PLAN.meals.flatMap(m => m.items)) assert.ok(!isCookedFood(it.food_name), it.food_name)
  assert.match(DEFAULT_GUIDE, /Weigh your food uncooked/)
})
test('an older plan with a cooked food still says to weigh that one cooked', () => {
  const raw = [{ food_name: 'Chicken Breast (raw)' }, { food_name: 'Rice (uncooked)' }], old = [...raw, { food_name: 'Potato (baked)' }]
  assert.ok(!/exception/.test(weighNote(raw))); assert.ok(/exception/.test(weighNote(old)))
  assert.ok(/buy what/.test(shopNote(raw))); assert.ok(/except/.test(shopNote(old)))
})
test('pasting "chicken breast" means the raw one when the library has both', () => {
  const lib = ['Chicken Breast (cooked)', 'Chicken Breast (raw)'].map(name => ({ id: name, name }))
  assert.equal(matchFood('chicken breast', lib).food.name, 'Chicken Breast (raw)')
  assert.equal(matchFood('grilled chicken breast', lib).food.name, 'Chicken Breast (cooked)')
})
