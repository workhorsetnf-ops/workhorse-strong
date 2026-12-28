// Fixing a food that's already logged (Update 234). Pure rules, so the screen
// and the tests agree. Daily-totals rows aren't edited here: they have their own card.
import { toNum } from './num.js'
import { DAILY_TOTALS } from './foodlog.js'

const blank = v => v === null || v === undefined || String(v).trim() === ''
const r1 = n => Math.round(n * 10) / 10
export const FOOD_MACROS = [
  { key: 'p', col: 'protein_g', label: 'Protein', round: Math.round },
  { key: 'c', col: 'carbs_g', label: 'Carbs', round: Math.round },
  { key: 'f', col: 'fat_g', label: 'Fat', round: Math.round },
  { key: 'fi', col: 'fiber_g', label: 'Fiber', round: r1 },
]

// Logged names end in their portion: "Oats — 80g", "Whey — 1× serving".
// -> { name, amount, unit: 'g' | 'serving' | null }
export function splitPortion(row) {
  const full = String(row?.meal_name || '').trim()
  const m = full.match(/^(.*\S)\s+—\s+(\d*\.?\d+)\s*(g|× serving)$/)
  const grams = Number(row?.grams) || 0
  if (m && m[3] !== 'g' && Number(m[2]) > 0) return { name: m[1], amount: Number(m[2]), unit: 'serving' }
  if (m && m[3] === 'g' && (grams || Number(m[2])) > 0) return { name: m[1], amount: grams || Number(m[2]), unit: 'g' }
  return { name: full, amount: grams > 0 ? grams : null, unit: grams > 0 ? 'g' : null, bare: true }
}

export function foodForm(row, slot = '') {
  const { name, amount } = splitPortion(row)
  return {
    name, amount: amount ? String(amount) : '', meal: row?.meal || slot,
    ...Object.fromEntries(FOOD_MACROS.map(m => [m.key, row && !blank(row[m.col]) ? String(Number(row[m.col])) : ''])),
  }
}

// New portion: macros scale from what was logged, so typing 2, 20, 200 on the
// way to the right number never compounds the rounding.
export function withAmount(form, row, amount) {
  const was = splitPortion(row).amount
  const n = toNum(amount)
  if (!was || n === null || n <= 0) return { ...form, amount }
  return { ...form, amount, ...Object.fromEntries(FOOD_MACROS.map(m => [m.key, String(m.round((Number(row[m.col]) || 0) * n / was))])) }
}

// -> { error } | { values } ready for meal_logs. `row` is null for a new food.
export function readFood(form, row = null) {
  const name = String(form.name || '').trim()
  if (!name) return { error: 'Give the food a name.' }
  const values = { meal: !form.meal || form.meal === DAILY_TOTALS ? 'Other' : form.meal }
  for (const m of FOOD_MACROS) {
    const n = blank(form[m.key]) ? 0 : toNum(form[m.key])
    if (n === null || n < 0) return { error: `${m.label} should be a number.` }
    values[m.col] = m.round(n)
  }
  const { unit, bare } = splitPortion(row)
  if (!unit) return { values: { ...values, meal_name: name } }
  const n = toNum(form.amount)
  if (n === null || n <= 0) return { error: unit === 'g' ? 'Enter the grams.' : 'Enter the servings.' }
  if (unit === 'g') values.grams = n
  values.meal_name = bare ? name : `${name} — ${n}${unit === 'g' ? 'g' : '× serving'}`
  return { values }
}
