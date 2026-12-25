// The day's food as five boxes (Update 221): calories add themselves up, then
// protein, carbs, fat and fiber. Shared by the Lifestyle page and the Eat tab.
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { isFromHealth } from '../../lib/foodlog'
import { targetsFrom } from '../../lib/mealplan'
import { MACROS, formKcal, macroForm, readMacros, saveMacros } from '../../lib/lifestyle'
import GoalBox from './GoalBox'

export function useDayMacros(profile, day) {
  const [data, setData] = useState(null)     // { form, source, typed, items, day }
  const [form, setForm] = useState(null)
  const [targets, setTargets] = useState(() => targetsFrom(profile, null))
  const [error, setError] = useState('')

  async function load(isCurrent = () => true) {
    const { data: rows, error: err } = await supabase.from('meal_logs').select('*').eq('client_id', profile.id).eq('logged_on', day)
    if (!isCurrent()) return
    // couldn't read the day: don't offer empty boxes that could save over it
    if (err) { setError('Could not load your food for this day. Check your connection and try again.'); return }
    const m = macroForm(rows)
    setData({ ...m, day }); setForm(m.form); setError('')
  }
  useEffect(() => {
    if (!profile?.id) return
    let live = true
    setData(null); setForm(null); setError('')
    load(() => live)
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id, day])
  useEffect(() => {
    if (!profile?.id) return
    let live = true
    Promise.all([
      supabase.from('profiles').select('protein_g, carbs_g, fat_g, calories, phase').eq('id', profile.id).maybeSingle(),
      supabase.from('meal_plans').select('*').eq('client_id', profile.id).maybeSingle(),
    ]).then(([{ data: me }, { data: plan }]) => { if (live) setTargets(targetsFrom(me || profile, plan)) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id, profile?.protein_g, profile?.carbs_g, profile?.fat_g])

  const ready = !!form && data?.day === day
  const dirty = ready && MACROS.some(m => form[m.key].trim() !== data.form[m.key].trim())
  // -> error text, or null when saved (or nothing to save)
  async function save() {
    if (!dirty) return null
    const read = readMacros(form)
    if (read.error) return read.error
    if (read.empty) return data.typed ? `To clear this day, tap “${data.items ? 'Use my food log' : 'Clear totals'}”.` : 'Fill in your totals before saving.'
    const { error: err } = await saveMacros(supabase, profile.id, day, read.values, data.typed)
    if (err) return 'Could not save: ' + err.message
    await load()
    return null
  }
  async function clear() {
    if (!data?.typed) return null
    const { error: err } = await supabase.from('meal_logs').delete().eq('id', data.typed.id)
    if (err) return 'Could not clear: ' + err.message
    await load()
    return null
  }
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  return { ready, form, set, dirty, save, clear, targets, error, source: data?.source, typed: data?.typed, items: data?.items || 0 }
}

export default function MacroBoxes({ macros: m, onError }) {
  if (m.error) return <div className="card" role="alert" style={{ fontSize: 14, borderLeft: '3px solid var(--red)' }}>{m.error}</div>
  if (!m.ready) return <p className="muted">Loading…</p>
  const kcal = formKcal(m.form)
  const target = { p: m.targets.p, c: m.targets.c, f: m.targets.f, fi: m.targets.fi }
  async function clear() {
    if (!window.confirm(m.items ? 'Clear the totals you typed and use the foods you logged instead?' : 'Clear the totals for this day?')) return
    const err = await m.clear()
    if (err) onError?.(err)
  }
  return (
    <>
      <GoalBox label="Calories" locked target={m.targets.kcal} value={kcal ? kcal.toLocaleString() : ''} />
      {MACROS.map(x => (
        <GoalBox key={x.key} label={x.label} hint={x.optional ? '(optional)' : ''} unit="g" mode="decimal" target={target[x.key]} value={m.form[x.key]} onChange={v => m.set(x.key, v)} />
      ))}
      {m.source === 'items' && (
        <p className="muted" style={{ fontSize: 13.5 }}>Added up from {m.items} food{m.items === 1 ? '' : 's'} you logged. If you change a number here, your totals count for the whole day instead.</p>
      )}
      {isFromHealth(m.typed) && <p style={{ fontSize: 13.5, color: 'var(--green)' }}>✓ Synced from Apple Health. If you change these, the next nightly sync puts the Health numbers back.</p>}
      {m.typed && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="muted" style={{ flex: '1 1 200px', fontSize: 13.5 }}>{m.items ? `These totals count for the whole day, so the ${m.items} food${m.items === 1 ? '' : 's'} you logged ${m.items === 1 ? 'isn’t' : 'aren’t'} added on top.` : 'These totals count for the whole day.'}</span>
          <button type="button" className="btn-ghost" style={{ padding: '8px 12px', fontSize: 13.5 }} onClick={clear}>{m.items ? 'Use my food log' : 'Clear totals'}</button>
        </div>
      )}
    </>
  )
}
