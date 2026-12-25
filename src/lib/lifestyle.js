// The daily Lifestyle card (Update 221), CoachRx-style: the day's food numbers
// plus weight, steps and sleep, answered in one place. Pure rules only, so the
// Home card, the Lifestyle page and the Eat page always agree.
import { toNum } from './num.js'
import { DAILY_TOTALS, isDailyTotals, totalsOf } from './foodlog.js'

const has = v => v !== null && v !== undefined && String(v).trim() !== ''
const r0 = n => Math.round(Number(n) || 0)

// ---------- food boxes ----------
export const MACROS = [
  { key: 'p', col: 'protein_g', label: 'Protein' },
  { key: 'c', col: 'carbs_g', label: 'Carbohydrates' },
  { key: 'f', col: 'fat_g', label: 'Fat' },
  { key: 'fi', col: 'fiber_g', label: 'Fiber', optional: true },
]

// What the boxes show for a day's food rows.
//   source 'totals' — typed in (or synced) as the day's totals
//   source 'items'  — added up from foods logged one by one
//   source null     — nothing logged yet
export function macroForm(rows) {
  const typed = (rows || []).find(isDailyTotals) || null
  const items = (rows || []).filter(r => !isDailyTotals(r))
  const sum = totalsOf(typed ? [typed] : items)
  const source = typed ? 'totals' : items.length ? 'items' : null
  const form = Object.fromEntries(MACROS.map(m => [m.key, source && (sum[m.key] || !m.optional) ? String(r0(sum[m.key])) : '']))
  return { form, source, typed, items: items.length }
}

export const formKcal = f => r0(toNum(f.p)) * 4 + r0(toNum(f.c)) * 4 + r0(toNum(f.f)) * 9

// Checks the boxes before saving. -> { empty } | { error } | { values }
// Protein, carbs and fat go together, so calories are never half a day.
export function readMacros(f) {
  if (!MACROS.some(m => has(f[m.key]))) return { empty: true }
  const missing = MACROS.filter(m => !m.optional && !has(f[m.key]))
  if (missing.length) return { error: `Add ${missing.map(m => m.label.toLowerCase()).join(' and ')} too, so your calories add up. Put 0 if you had none.` }
  const values = {}
  for (const m of MACROS) {
    const n = has(f[m.key]) ? toNum(f[m.key]) : 0
    if (n === null || n < 0) return { error: `${m.label} should be a number.` }
    values[m.col] = Math.round(n)
  }
  return { values }
}

// Saves the typed totals for one day: one row per day, edited in place.
export async function saveMacros(sb, clientId, day, values, typed) {
  return typed
    ? sb.from('meal_logs').update(values).eq('id', typed.id)
    : sb.from('meal_logs').insert({ client_id: clientId, logged_on: day, meal: DAILY_TOTALS, meal_name: DAILY_TOTALS, ...values })
}

// ---------- weight / steps / sleep ----------
export const BODY = [
  { key: 'weight', label: 'Weight', unit: 'lb', mode: 'decimal', min: 50, max: 800, target: () => null },
  { key: 'steps', label: 'Steps', unit: '', mode: 'numeric', min: 0, max: 200000, whole: true, target: p => (p?.steps_target ? Number(p.steps_target) : null) },
  { key: 'sleep_hours', label: 'Sleep', unit: 'hrs', mode: 'decimal', min: 0, max: 24, target: () => null },
]
export const bodyForm = row => Object.fromEntries(BODY.map(b => [b.key, has(row?.[b.key]) ? String(row[b.key]) : '']))

// Only the boxes they actually changed are written, so nothing already in the
// Daily Log gets wiped by an untouched box. Emptying a filled box clears it.
// -> { patch } | { error }
export function readBody(form, saved) {
  const patch = {}
  for (const b of BODY) {
    if (String(form[b.key] ?? '').trim() === String(saved[b.key] ?? '').trim()) continue
    if (!has(form[b.key])) { patch[b.key] = null; continue }
    const n = toNum(form[b.key])
    if (n === null || n < b.min || n > b.max) return { error: `${b.label} looks off. Check the number and try again.` }
    patch[b.key] = b.whole ? Math.round(n) : n
  }
  return { patch }
}

// The "2/4" on the Home card: food, weight, steps, sleep.
export function lifestyleCount(foodRows, daily) {
  const done = [(foodRows || []).length > 0, ...BODY.map(b => has(daily?.[b.key]))].filter(Boolean).length
  return { done, total: 1 + BODY.length }
}
