import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { itemMacros, sumMacros, FOOD_CATEGORIES, fmt0 } from '../../lib/mealplan'
import { parseMealPlan, resolvePlan, unsettled, fitPlan, canFit, onTarget, savePlan } from '../../lib/mealPaste'
import { PlanTargets } from './MealPlanView'
import FoodPicker from './FoodPicker'

const EXAMPLE = `Breakfast
Oats (dry) 80g
Whey Protein 35g - mix in after cooking
Whole Eggs 100g
Swap: whole wheat bread 100g + egg whites 200g

Lunch
Chicken Breast (raw) 290g
White Rice (dry) 70g`

// Paste a whole meal plan onto a client: preview, fix what's flagged, fit the
// grams to their macros, save. Nothing is written until Save.
export default function MealPaste({ clientId, clientName, targets, library, meals: current, onLibraryChange, onSaved, onClose }) {
  const [text, setText] = useState('')
  const [fixes, setFixes] = useState({})
  const [search, setSearch] = useState({})
  const [newFood, setNewFood] = useState(null)
  const [fitChoice, setFitChoice] = useState(null)   // null = decide from the pasted totals
  const [mode, setMode] = useState('replace')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const parsed = useMemo(() => parseMealPlan(text), [text])
  const base = useMemo(() => resolvePlan(parsed, library, fixes), [parsed, library, fixes])
  const open = unsettled(base)
  const adding = current.length > 0 && mode === 'add'
  const fittable = canFit(targets) && !adding && base.length > 0
  // On by default only when the plan as pasted misses the client's macros.
  const fit = fittable && (fitChoice ?? !onTarget(sumMacros(base), targets))
  const { lines, swaps } = useMemo(
    () => (fit && !open.length ? fitPlan(parsed.meals, base, targets) : { lines: base, swaps: parsed.meals.map(m => m.swap) }),
    [fit, open.length, parsed, base, targets.p, targets.c, targets.f]) // eslint-disable-line react-hooks/exhaustive-deps
  const totals = sumMacros(lines)
  const who = clientName || 'the client'

  const fix = (key, patch) => setFixes(f => ({ ...f, [key]: { ...f[key], ...patch } }))

  async function addFood(e) {
    e.preventDefault()
    const row = { name: newFood.name.trim(), category: newFood.category }
    for (const k of ['protein', 'carbs', 'fat', 'fiber']) {
      const v = Number(String(newFood[k] || 0).replace(',', '.'))
      if (!(v >= 0 && v <= 100)) return setNewFood({ ...newFood, error: 'Macros are per 100 g, so each one is a number from 0 to 100.' })
      row[k] = v
    }
    if (!row.name) return
    if (row.protein + row.carbs + row.fat === 0) return setNewFood({ ...newFood, error: 'Enter the macros per 100 g.' })
    const { data, error: err } = await supabase.from('food_library').insert(row).select().single()
    if (err) return setNewFood({ ...newFood, error: /duplicate|unique/i.test(err.message) ? 'That food is already in the library. Search for it instead.' : err.message })
    fix(newFood.key, { food: data }); setNewFood(null); onLibraryChange()
  }

  async function save() {
    if (!adding && current.length && !window.confirm(`Replace ${who}'s current plan (${current.length} ${current.length === 1 ? 'meal' : 'meals'}) with this one?`)) return
    setBusy(true); setError('')
    try {
      await savePlan(supabase, clientId, { meals: parsed.meals, swaps, lines, replaceIds: adding ? [] : current.map(m => m.id), startAt: adding ? Math.max(...current.map(m => Number(m.position) || 0)) + 1 : 0 })
      await onSaved(); onClose()
    } catch (e) { setError(e.message); setBusy(false) }
  }

  const small = { fontSize: 12 }
  const amber = '#ffc266', red = '#ff8a80'
  return (
    <section className="card" aria-label="Paste meal plan" style={{ display: 'flex', flexDirection: 'column', gap: 12, borderTop: '3px solid var(--orange)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <strong style={{ fontSize: 16 }}>Paste a meal plan</strong>
        <button className="btn-ghost" aria-label="Close paste" onClick={onClose} style={{ padding: '4px 8px', display: 'flex' }}><X size={16} /></button>
      </div>
      <p className="muted" style={{ ...small, margin: 0 }}>Meal name on its own line, then one food per line with its uncooked weight (g, oz or lb). Cooking steps, totals and shopping lists are left out, so you can paste a full plan as it is.</p>
      <textarea aria-label="Meal plan text" rows={10} value={text} placeholder={EXAMPLE} onChange={e => setText(e.target.value)} style={{ width: '100%', fontSize: 14, lineHeight: 1.5, boxSizing: 'border-box' }} />

      {text.trim() && !parsed.meals.length && <div style={{ ...small, color: amber }}>No foods found yet. Put each food on its own line with a weight, like "Oats (dry) 80g".</div>}

      {base.length > 0 && <>
        {current.length > 0 && (
          <div role="radiogroup" aria-label="What to do with the current plan" style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13.5 }}>
            {[['replace', 'Replace the current plan'], ['add', 'Add to the current plan']].map(([k, l]) => (
              <label key={k} style={{ display: 'flex', gap: 7, alignItems: 'center' }}><input type="radio" name="paste-mode" checked={mode === k} onChange={() => setMode(k)} style={{ width: 'auto' }} /> {l}</label>
            ))}
          </div>
        )}
        {canFit(targets)
          ? <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, opacity: adding ? 0.55 : 1 }}>
              <input type="checkbox" checked={fit} disabled={adding} onChange={e => setFitChoice(e.target.checked)} style={{ width: 'auto' }} />
              <span>Adjust the grams to hit {who}'s macros <strong>({fmt0(targets.p)}P / {fmt0(targets.c)}C / {fmt0(targets.f)}F)</strong></span>
            </label>
          : <div style={{ ...small, color: amber }}>{who} has no macro targets yet, so grams stay as pasted. Set them with Edit targets and this can fit the plan to them.</div>}
        {adding && canFit(targets) && <div className="muted" style={small}>When adding to a plan, save first, then use "Re-fit grams to targets" to balance the whole day.</div>}

        {open.length > 0
          ? <div role="status" style={{ ...small, color: red, fontWeight: 700 }}>{open.length} {open.length === 1 ? 'food needs' : 'foods need'} a fix below before this can be saved{fit ? ' or fitted to their macros' : ''}.</div>
          : adding ? null : <PlanTargets targets={targets} totals={totals} />}
        {fit && !open.length && !onTarget(totals, targets) && <div role="status" style={{ ...small, color: amber }}>This is as close as these foods get at sensible portions. Swap or add a food to close the gap.</div>}

        {parsed.meals.map((m, mi) => {
          const list = lines.filter(l => l.meal === mi)
          if (!list.length) return null
          const t = sumMacros(list)
          return (
            <div key={mi} style={{ border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', padding: '8px 12px', background: 'var(--steel)' }}>
                <strong style={{ color: 'var(--orange-hot)' }}>{m.label}</strong>
                <span className="muted" style={small}>{fmt0(t.kcal)} kcal · {fmt0(t.p)}P · {fmt0(t.c)}C · {fmt0(t.f)}F</span>
              </div>
              {list.map(l => {
                const x = itemMacros(l), src = base.find(b => b.key === l.key)
                const moved = l.was != null && Number(l.was) !== Number(l.grams)
                return (
                  <div key={l.key} data-food={l.pasted} style={{ padding: '8px 12px', borderTop: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ flex: '1 1 180px', fontWeight: 700, fontSize: 14 }}>{l.food_name}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 13.5 }}>
                        <input inputMode="decimal" aria-label={`${l.pasted} grams`} value={fixes[l.key]?.grams ?? (src.grams || '')} onChange={e => fix(l.key, { grams: e.target.value })}
                          style={{ width: 74, padding: '6px 7px', fontSize: 13, textAlign: 'center', borderColor: l.grams > 0 ? undefined : red, opacity: moved ? 0.65 : 1 }} />
                        <span className="muted" style={small}>g</span>
                        {moved && <strong style={{ color: 'var(--orange-hot)', whiteSpace: 'nowrap' }}>→ {l.grams} g</strong>}
                      </span>
                      <span className="muted" style={{ ...small, minWidth: 130, marginLeft: 'auto', textAlign: 'right' }}>{l.source ? `${fmt0(x.p)}P · ${fmt0(x.c)}C · ${fmt0(x.f)}F` : ''}</span>
                      <button aria-label={`Leave out ${l.pasted}`} onClick={() => fix(l.key, { removed: true })} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 4 }}><X size={14} /></button>
                    </div>
                    {(l.amountNote || l.note) && <div className="muted" style={{ ...small, fontStyle: 'italic' }}>{[l.amountNote, l.note].filter(Boolean).join(' · ')}</div>}
                    {!(l.grams > 0) && <div style={{ ...small, color: red }}>Needs a weight in grams{l.why ? ` (${l.why})` : ''}.</div>}
                    {l.source === 'check' && <div style={{ ...small, color: amber }}>You pasted "{l.pasted}". Check this is the right one.{' '}
                      <button className="btn-ghost" onClick={() => setSearch(s => ({ ...s, [l.key]: s[l.key] ?? '' }))} style={{ padding: '2px 8px', fontSize: 11.5 }}>Change</button></div>}
                    {l.source === 'pasted' && <div style={{ ...small, color: amber }}>Not in the food library. Using the macros from your paste.</div>}
                    {!l.source && <div style={{ ...small, color: red }}>{l.options.length ? 'Not an exact match in the food library. Pick the right one or add it:' : 'Not in the food library. Search for it or add it:'}</div>}
                    {!l.source && l.options.length > 0 && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {l.options.map(f => <button key={f.id} className="btn-ghost" onClick={() => fix(l.key, { food: f })} style={{ padding: '5px 10px', fontSize: 12.5 }}>{f.name}</button>)}
                      </div>
                    )}
                    {(!l.source || l.key in search) && newFood?.key !== l.key && (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                        <div style={{ flex: '1 1 240px' }}>
                          <FoodPicker foods={library} value={search[l.key] || ''} placeholder="Search the food library" ariaLabel={`Find ${l.pasted}`} onFocus={onLibraryChange}
                            onChange={v => setSearch(s => ({ ...s, [l.key]: v }))}
                            onPick={f => { fix(l.key, { food: f }); setSearch(s => { const n = { ...s }; delete n[l.key]; return n }) }}
                            unknownLabel={name => `Add "${name}" to the food library`}
                            onAddUnknown={name => setNewFood({ key: l.key, name, category: 'Other' })} />
                        </div>
                        <button className="btn-ghost" onClick={() => setNewFood({ key: l.key, name: l.pasted, category: 'Other' })} style={{ padding: '7px 12px', fontSize: 13 }}>+ New food</button>
                      </div>
                    )}
                    {newFood?.key === l.key && (
                      <form onSubmit={addFood} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
                        <label style={{ ...small, flex: '1 1 180px' }}>Name<input value={newFood.name} onChange={e => setNewFood({ ...newFood, name: e.target.value })} /></label>
                        <label style={small}>Type<select value={newFood.category} onChange={e => setNewFood({ ...newFood, category: e.target.value })}>{FOOD_CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></label>
                        {['protein', 'carbs', 'fat', 'fiber'].map(k => <label key={k} style={{ ...small, width: 74 }}>{k[0].toUpperCase() + k.slice(1)}<input inputMode="decimal" value={newFood[k] || ''} onChange={e => setNewFood({ ...newFood, [k]: e.target.value })} /></label>)}
                        <button className="btn" type="submit" style={{ padding: '8px 14px', fontSize: 13 }}>Add to library</button>
                        <button className="btn-ghost" type="button" onClick={() => setNewFood(null)}>Cancel</button>
                        <div className="muted" style={{ ...small, flexBasis: '100%', color: newFood.error ? red : undefined }}>{newFood.error || 'Macros per 100 g.'}</div>
                      </form>
                    )}
                  </div>
                )
              })}
              {swaps[mi] && <div className="muted" style={{ ...small, fontStyle: 'italic', padding: '8px 12px', borderTop: '1px solid var(--line)' }}>{swaps[mi]}</div>}
            </div>
          )
        })}

        {parsed.skipped.length > 0 && (
          <details style={small} open={parsed.skipped.length <= 6}>
            <summary style={{ cursor: 'pointer', color: amber }}>{parsed.skipped.length} {parsed.skipped.length === 1 ? 'line' : 'lines'} left out</summary>
            {parsed.skipped.map((s, i) => <div key={i} className="muted" style={{ padding: '3px 0' }}>{s.raw} <em>({s.why})</em></div>)}
          </details>
        )}
        {error && <div role="alert" style={{ color: red, fontSize: 13 }}>{error}</div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" disabled={busy || open.length > 0} onClick={save} style={{ opacity: busy || open.length ? 0.5 : 1 }}>{busy ? 'Saving…' : adding ? 'Add to plan' : current.length ? 'Replace plan' : 'Save plan'}</button>
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
        </div>
      </>}
    </section>
  )
}
