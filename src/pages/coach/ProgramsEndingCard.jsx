// Coach Home: clients whose program runs out in the next 2 weeks (or already
// has), soonest first, so the next block gets built in time. Update 186.
// Hidden when nobody is close. Goes away on its own once the next block is
// added to their program or a new program is assigned.
// Each program also gets its next block drafted automatically (same days,
// sets and reps, RIR restarted from the rules): Approve builds it in one tap,
// Review opens the full builder to swap exercises first.
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { Hammer } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { localDateStr } from '../../lib/weeks'
import { loadEnding, whenText } from '../../lib/programEnd'
import { buildLibraryIndex } from '../../lib/parse'
import { nextBlockName } from '../../lib/nextBlock'
import { loadBlockSource, buildRows, planFromCarry, createNextBlock } from '../../lib/blockDraft'

const lastBlock = blocks => [...(blocks || [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).pop()

// One tap: build the drafted block exactly as the review screen would by default.
async function approveDraft(program, blocks) {
  const block = lastBlock(blocks)
  const weeks = Number(block.weeks) || 4
  const { data: asg, error } = await supabase.from('program_assignments').select('*').eq('program_id', program.id)
  if (error) throw new Error(error.message)
  const src = await loadBlockSource(supabase, block, (asg || []).map(a => a.client_id))
  const plan = planFromCarry(src.carry)
  const built = buildRows(src.exs, plan, weeks, weeks)
  const { data: lib } = await supabase.from('exercise_library').select('*')
  return createNextBlock(supabase, {
    program, block, blocks, src, built, plan, weeks,
    name: nextBlockName(block.name, blocks.length), libIndex: buildLibraryIndex(lib || []),
    manual: (asg || []).filter(a => a.week_mode !== 'auto'), roll: true,
  })
}

const md = d => new Date(d + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

export default function ProgramsEndingCard() {
  const [rows, setRows] = useState([])
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const { programsLocked } = useAuth() || {}
  const nav = useNavigate()
  const reload = () => loadEnding(supabase, localDateStr()).then(setRows).catch(() => setRows([]))
  useEffect(() => { reload() }, [])
  if (!rows.length) return msg ? <div className="card" style={{ marginBottom: 20, fontSize: 14, color: msg.startsWith('✓') ? 'var(--green)' : 'var(--red)' }}>{msg}</div> : null
  // one draft per program, however many clients are on it
  const drafts = []
  const seen = new Set()
  for (const r of rows) {
    if (!r.program || !r.blocks?.length || seen.has(r.program.id)) continue
    seen.add(r.program.id)
    const last = lastBlock(r.blocks)
    drafts.push({ program: r.program, blocks: r.blocks, name: nextBlockName(last.name, r.blocks.length), weeks: Number(last.weeks) || 4, from: last.name,
      clients: rows.filter(x => x.program?.id === r.program.id).length })
  }
  async function approve(d) {
    if (!window.confirm(`Build ${d.name} (${d.weeks} weeks) for ${d.program.name}?\n\nSame days, sets and reps as ${d.from}. RIR starts back at 2 and follows your rules. Clients roll into it when ${d.from} ends.`)) return
    setBusy(d.program.id); setMsg('')
    try { await approveDraft(d.program, d.blocks); setMsg(`✓ ${d.name} built for ${d.program.name}`); await reload() }
    catch (e) { setMsg('Could not build it: ' + e.message) }
    setBusy('')
  }
  const over = rows.some(r => r.end.daysLeft < 0)
  return (
    <div className="card" style={{ marginBottom: 20, borderLeft: `3px solid ${over ? 'var(--red)' : 'var(--orange-hot)'}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <strong style={{ fontSize: 15, display: 'flex', alignItems: 'center', gap: 7 }}>
          <Hammer size={16} strokeWidth={2} /> Programs ending soon
        </strong>
        <Link to="/coach/programs" className="muted" style={{ fontSize: 13 }}>Programs →</Link>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
        {rows.map(r => {
          const late = r.end.daysLeft < 0, close = r.end.daysLeft <= 7
          return (
            <div key={r.assignment.id} style={{ display: 'flex', gap: 8, fontSize: 14, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <Link to={`/coach/review/${r.client.id}`} style={{ fontWeight: 700, textDecoration: 'none', color: 'inherit' }}>{r.client.full_name || 'Client'}</Link>
                <span className="muted"> · {r.program?.name || 'Program'}</span>
              </span>
              <span style={{ fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', color: late ? 'var(--red)' : close ? 'var(--orange-hot)' : 'var(--muted)' }}>
                {whenText(r.end.daysLeft).replace(/^./, c => c.toUpperCase())}
              </span>
              <span className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }} title={r.end.estimate ? 'Manual weeks: assumes you move them on a week at a time' : undefined}>
                last day {md(r.end.endDate)}{r.end.estimate ? '*' : ''}
              </span>
            </div>
          )
        })}
      </div>
      {!programsLocked && drafts.length > 0 && (
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="eyebrow" style={{ fontSize: 10 }}>Next blocks drafted</div>
          {drafts.map(d => (
            <div key={d.program.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13.5 }}>
              <span style={{ flex: 1, minWidth: 160 }}>
                <strong>{d.program.name}</strong> <span className="muted">· {d.name}, {d.weeks} wk from {d.from}{d.clients > 1 ? ` · ${d.clients} clients` : ''}</span>
              </span>
              <button className="btn" style={{ padding: '5px 12px', fontSize: 12.5 }} disabled={!!busy} onClick={() => approve(d)}>{busy === d.program.id ? 'Building…' : 'Approve'}</button>
              <button className="btn-ghost" style={{ padding: '5px 12px', fontSize: 12.5 }} disabled={!!busy} onClick={() => nav(`/coach/programs?nextBlock=${d.program.id}`)}>Review</button>
            </div>
          ))}
        </div>
      )}
      {msg && <div style={{ fontSize: 13, marginTop: 8, color: msg.startsWith('✓') ? 'var(--green)' : 'var(--red)' }}>{msg}</div>}
      {rows.some(r => r.end.estimate) && (
        <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>* Manual weeks: assumes you move them on one week at a time.</div>
      )}
    </div>
  )
}
