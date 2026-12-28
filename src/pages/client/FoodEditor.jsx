// Fix one logged food, or add one that was missed (Update 234). Used by today's
// log and by Past days. `row` null = adding a food to `date`.
import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import { MEAL_SLOTS, kcalOf } from '../../lib/foodlog'
import { FOOD_MACROS, foodForm, readFood, splitPortion, withAmount } from '../../lib/foodEdit'

const lab = { fontSize: 11.5, color: 'var(--muted)', fontWeight: 700, display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }

export default function FoodEditor({ clientId, date, row = null, slot = 'Other', onDone, onCancel }) {
  const [form, setForm] = useState(() => foodForm(row, slot))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const { unit } = splitPortion(row)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  // meals from a coach's plan can have their own names: keep that one pickable
  const slots = form.meal && !MEAL_SLOTS.includes(form.meal) ? [form.meal, ...MEAL_SLOTS] : MEAL_SLOTS
  const read = readFood(form, row)

  async function run(query, msg) {
    setBusy(true); setErr('')
    const { data, error } = await query
    setBusy(false)
    if (error) return setErr('Could not save: ' + error.message)
    // no error but nothing changed: the food was already removed somewhere else
    if (row && Array.isArray(data) && !data.length) return setErr('That food is no longer in your log. Refresh and try again.')
    onDone?.(msg)
  }
  function save(e) {
    e.preventDefault()
    if (busy) return
    if (read.error) return setErr(read.error)
    const log = supabase.from('meal_logs')
    return row
      ? run(log.update(read.values).eq('id', row.id).eq('client_id', clientId).select('id'), 'Food updated')
      : run(log.insert({ ...read.values, client_id: clientId, logged_on: date }), 'Food added')
  }
  function remove() {
    if (busy || !window.confirm(`Delete "${row.meal_name}" from your log?`)) return
    return run(supabase.from('meal_logs').delete().eq('id', row.id).eq('client_id', clientId), 'Food deleted')
  }

  return (
    <form onSubmit={save} aria-label={row ? `Edit ${row.meal_name}` : 'Add a food'}
      style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12, background: 'var(--coal)', borderLeft: '3px solid var(--orange)', textAlign: 'left' }}>
      <label style={lab}>Food<input value={form.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Chicken, rice, broccoli" /></label>
      <div style={{ display: 'grid', gridTemplateColumns: unit ? '1fr 1fr' : '1fr', gap: 8 }}>
        {unit && <label style={lab}>{unit === 'g' ? 'Grams' : 'Servings'}<input inputMode="decimal" value={form.amount} onChange={e => { const v = e.target.value; setForm(f => withAmount(f, row, v)) }} /></label>}
        <label style={lab}>Meal<select value={form.meal} onChange={e => set('meal', e.target.value)}>
          {!form.meal && <option value="">Pick a meal</option>}
          {slots.map(s => <option key={s} value={s}>{s}</option>)}
        </select></label>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
        {FOOD_MACROS.map(m => (
          <label key={m.key} style={lab}>{m.label}<input inputMode="decimal" placeholder="0" value={form[m.key]} onChange={e => set(m.key, e.target.value)} /></label>
        ))}
      </div>
      {unit && <div className="muted" style={{ fontSize: 11.5 }}>Change the {unit === 'g' ? 'grams' : 'servings'} and the macros update.</div>}
      {read.values && <div style={{ fontSize: 13, fontWeight: 700 }}>{Math.round(kcalOf(read.values)).toLocaleString()} kcal</div>}
      {err && <div role="alert" style={{ color: 'var(--red)', fontSize: 13, fontWeight: 700 }}>{err}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="submit" className="btn" disabled={busy}>{busy ? 'Saving…' : row ? 'Save changes' : 'Add food'}</button>
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        {row && <button type="button" className="btn-ghost" disabled={busy} style={{ color: 'var(--red)', marginLeft: 'auto' }} onClick={remove}>Delete</button>}
      </div>
    </form>
  )
}
