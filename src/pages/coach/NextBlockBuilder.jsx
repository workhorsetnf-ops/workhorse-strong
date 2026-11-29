// Coach: build the next block of a program from the one before it (Update 175).
// Same days, sets and reps; RIR restarts from the rules (rirRules.js) so the
// jump comes from load. Swap exercises or change the method, then save.
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { buildLibraryIndex } from '../../lib/parse'
import { DEFAULT_STEP, METHODS, weeksPreview, nextBlockName } from '../../lib/nextBlock'
import { loadBlockSource, buildRows, planFromCarry, createNextBlock } from '../../lib/blockDraft'

export default function NextBlockBuilder({ program, block, blocks, assignments, library, onDone, onClose }) {
  const [days, setDays] = useState(null)
  const [exs, setExs] = useState({})       // dayId -> exercises
  const [rots, setRots] = useState([])
  const [name, setName] = useState(nextBlockName(block.name, blocks.length))
  const [weeks, setWeeks] = useState(block.weeks || 4)
  const [step, setStep] = useState(DEFAULT_STEP)
  const [plan, setPlan] = useState({})     // exId -> { name, method, custom, customType }
  const [roll, setRoll] = useState(true)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [carried, setCarried] = useState({}) // exId -> { alt_name, reason } from clients' block-long swaps (Update 187)

  useEffect(() => {
    ;(async () => {
      try {
        const clientIds = assignments.filter(a => a.program_id === program.id).map(a => a.client_id)
        const src = await loadBlockSource(supabase, block, clientIds)
        setDays(src.days); setExs(src.exs); setRots(src.rots); setCarried(src.carry)
        const carriedPlan = planFromCarry(src.carry)
        setPlan(p => {
          const n = { ...p }
          for (const [id, c] of Object.entries(carriedPlan)) if (n[id]?.name === undefined) n[id] = { ...(n[id] || {}), ...c }
          return n
        })
      } catch (e) { setErr(e.message) }
    })()
  }, [block.id])

  const libIndex = useMemo(() => buildLibraryIndex(library || []), [library])
  const W = Math.max(1, Math.min(16, Number(weeks) || 1))
  const lifting = d => (d.track || 'exercise') === 'exercise'
  const built = useMemo(() => buildRows(exs, plan, W, block.weeks || 4, step), [exs, plan, W, step, block.weeks])
  const setP = (id, patch) => setPlan(p => ({ ...p, [id]: { ...(p[id] || {}), ...patch } }))
  const manual = assignments.filter(a => a.program_id === program.id && a.week_mode !== 'auto')
  const errors = Object.values(built).filter(b => b.error).length

  async function save() {
    if (errors) return setErr('Fix the custom lines marked in red first.')
    setBusy('Building…'); setErr('')
    try {
      const nb = await createNextBlock(supabase, { program, block, blocks, src: { days, exs, rots }, built, plan, name, weeks: W, libIndex, manual, roll })
      setBusy(''); onDone?.(nb)
    } catch (e) { setErr(e.message); setBusy('') }
  }

  const stepInput = (k, label, opts) => (
    <label style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>{label}
      <select value={step[k]} onChange={e => setStep(s => ({ ...s, [k]: Number(e.target.value) }))} style={{ width: 'auto', padding: '4px 8px', fontSize: 12.5 }}>
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  )

  return (
    <div className="card" style={{ marginTop: 12, borderLeft: '3px solid var(--orange)', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <div>
          <div className="eyebrow" style={{ fontSize: 10 }}>Next block from “{block.name}”</div>
          <p className="muted" style={{ fontSize: 13, margin: '4px 0 0' }}>Same days, sets and reps. RIR starts back at 2 and follows your rules, so the jump comes from load. Swap any exercise or change its method below, then build.</p>
        </div>
        <button className="btn-ghost" onClick={onClose} style={{ padding: '5px 10px', fontSize: 12 }}>Close</button>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Block name" style={{ flex: 1, minWidth: 180 }} />
        <label style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>Weeks
          <input inputMode="numeric" value={weeks} onChange={e => setWeeks(e.target.value)} style={{ width: 60, padding: '5px 8px' }} />
        </label>
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', padding: '8px 10px', background: 'var(--coal)', borderRadius: 10 }}>
        <strong style={{ fontSize: 12.5, width: '100%' }}>Optional extra step (RIR/RPE follow your rules)</strong>
        {stepInput('pct', '%', [[0, 'same'], [2.5, '+2.5%'], [5, '+5%']])}
        {stepInput('reps', 'Reps', [[-2, '−2'], [-1, '−1'], [0, 'same'], [1, '+1'], [2, '+2']])}
      </div>

      {!days && <p className="muted" style={{ fontSize: 13, margin: 0 }}>Loading the block…</p>}
      {days?.map(d => (
        <div key={d.id} style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
          <strong style={{ fontSize: 13.5 }}>Day {d.day_number} · {d.day_label}{!lifting(d) && <span className="muted" style={{ fontWeight: 500 }}> · copied as is</span>}</strong>
          {lifting(d) && (exs[d.id] || []).map(ex => {
            const p = plan[ex.id] || {}
            const b = built[ex.id] || {}
            if (ex.kind === 'conditioning') return <div key={ex.id} className="muted" style={{ fontSize: 12.5 }}>{ex.letter && `${ex.letter}) `}{ex.name} · conditioning, copied as is</div>
            return (
              <div key={ex.id} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 0' }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ color: 'var(--orange-hot)', fontWeight: 800, minWidth: 24, fontSize: 13 }}>{ex.letter}</span>
                  <input list="nb-lib" value={p.name ?? ex.name} onChange={e => setP(ex.id, { name: e.target.value })} aria-label={`Exercise for ${ex.name}`}
                    style={{ flex: 1, minWidth: 160, padding: '5px 8px', fontSize: 13, borderColor: (p.name ?? ex.name) !== ex.name ? 'var(--orange)' : undefined }} />
                  <select value={p.method || 'keep'} onChange={e => setP(ex.id, { method: e.target.value })} aria-label={`Method for ${ex.name}`} style={{ width: 'auto', padding: '5px 8px', fontSize: 12.5 }}>
                    {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
                {carried[ex.id] && (p.name ?? ex.name) === carried[ex.id].alt_name && (
                  <div style={{ fontSize: 11.5, paddingLeft: 30, color: 'var(--orange-hot)' }}>
                    ⇄ Swapped from {ex.name} all last block{carried[ex.id].reason === 'equipment' ? ' (no equipment)' : ''}.{' '}
                    <button type="button" onClick={() => setP(ex.id, { name: ex.name })} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--muted)', textDecoration: 'underline', fontSize: 11.5, cursor: 'pointer' }}>Use {ex.name}</button>
                  </div>
                )}
                {p.method === 'custom' && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingLeft: 30 }}>
                    <input value={p.custom || ''} onChange={e => setP(ex.id, { custom: e.target.value })} placeholder="e.g. 4x6-8 @1  or  5@8, 8@7, 8@7"
                      style={{ flex: 1, minWidth: 180, padding: '5px 8px', fontSize: 13, borderColor: b.error ? 'var(--red)' : undefined }} />
                    <select value={p.customType || ex.progression_type || 'rir'} onChange={e => setP(ex.id, { customType: e.target.value })} style={{ width: 'auto', padding: '5px 8px', fontSize: 12.5 }}>
                      <option value="rir">RIR</option><option value="rpe">RPE</option><option value="percent">%</option>
                    </select>
                  </div>
                )}
                <div className="muted" style={{ fontSize: 11.5, paddingLeft: 30, color: b.error ? 'var(--red)' : undefined }}>
                  {b.error || weeksPreview(b.row)}
                </div>
              </div>
            )
          })}
        </div>
      ))}
      <datalist id="nb-lib">{(library || []).map(l => <option key={l.id} value={l.name} />)}</datalist>

      {manual.length > 0 && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13 }}>
          <input type="checkbox" checked={roll} onChange={e => setRoll(e.target.checked)} style={{ width: 'auto', marginTop: 3 }} />
          <span>Roll {manual.length} client{manual.length === 1 ? '' : 's'} on manual weeks straight into the new block when this one ends. They stay on the week they’re on now and switch to automatic weeks.</span>
        </label>
      )}
      <p className="muted" style={{ fontSize: 12, margin: 0 }}>Clients on automatic weeks roll into it on their own.</p>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn" disabled={!days || !!busy} onClick={save}>{busy || `Build ${name || 'block'}`}</button>
        {err && <span style={{ color: 'var(--red)', fontSize: 13 }}>{err}</span>}
      </div>
    </div>
  )
}
