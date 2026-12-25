// The client's own phase checkpoint (Update 220): which phase they're in, what
// it takes to earn the next one, and where they stand. `compact` is the one-line
// version on Home. Shows nothing until the coach starts their roadmap.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronRight } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { localDateStr } from '../../lib/weeks'
import { PHASES, loadCheckpointData, onRoadmap, phaseOf, progressText, score, weekText } from '../../lib/checkpoints'

export function usePhase(profile) {
  const [state, setState] = useState(null)         // { s } | { done: true } | { failed } | null
  useEffect(() => {
    if (!profile?.id || !onRoadmap(profile)) return
    let gone = false
    ;(async () => {
      const { data: rows, error } = await supabase.from('client_checkpoints').select('*').eq('client_id', profile.id).order('phase')
      if (gone || error || !rows?.length) return
      const row = rows.find(r => r.status === 'active')
      if (!row) { setState({ done: rows.some(r => r.phase === 4) }); return }
      const today = localDateStr()
      const data = await loadCheckpointData(supabase, [{ row, client: profile }], today)
      if (!gone) setState({ s: score(row, profile, data[profile.id], today) })
    })().catch(() => {})
    return () => { gone = true }
  }, [profile?.id])
  return state
}
const Bar = ({ n, done }) => <div aria-hidden="true" style={{ display: 'flex', gap: 4 }}>{PHASES.map(p => <span key={p.n} style={{ flex: 1, height: 7, borderRadius: 4, background: done || p.n <= n ? p.color : 'var(--steel)', opacity: done || p.n < n ? 0.55 : 1 }} />)}</div>

export default function PhaseCard({ profile, compact = false }) {
  const st = usePhase(profile)
  if (!st || (!st.s && !st.done)) return null
  if (st.done) return compact ? null : <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}><div className="eyebrow">Dark Match to Main Event</div><Bar done /><strong style={{ fontSize: 20 }}>All four phases. You finished it. 🔥</strong></div>
  const { s } = st, next = PHASES[s.phase.n]
  if (compact) return (
    <Link to="/app/roadmap" className="card" style={{ display: 'flex', flexDirection: 'column', gap: 9, textDecoration: 'none', color: 'inherit' }}>
      <Bar n={s.phase.n} />
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span style={{ flex: 1 }}><strong style={{ fontSize: 16 }}>{s.phase.name}</strong> <span className="muted" style={{ fontSize: 13.5 }}>· {weekText(s)}{s.win.started ? ` · ${s.met} of ${s.total} on track` : ''}</span></span><ChevronRight size={18} color="var(--muted)" /></span>
    </Link>
  )
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="eyebrow">Dark Match to Main Event · Phase {s.phase.n} of 4</div>
      <Bar n={s.phase.n} />
      <div><h2 style={{ fontSize: 26 }}>{s.phase.name}</h2><div style={{ fontSize: 15 }}>{s.phase.focus}</div><div className="muted" style={{ fontSize: 13.5, marginTop: 3 }}>{weekText(s)}</div></div>
      <strong style={{ fontSize: 14 }}>{s.win.retry ? 'What’s left' : 'What it takes'}{next ? ` to earn ${next.name}` : ' to finish'}</strong>
      {s.items.filter(i => i.state !== 'na').map(i => (
        <div key={i.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <span style={{ width: 22, height: 22, borderRadius: 11, flexShrink: 0, display: 'grid', placeItems: 'center', background: i.met ? 'var(--green)' : 'transparent', border: i.met ? 'none' : `2px solid ${i.state === 'behind' ? 'var(--red)' : 'var(--line)'}` }}>{i.met && <Check size={14} color="#000" strokeWidth={3} />}</span>
          <span style={{ flex: 1 }}><span style={{ fontSize: 14.5 }}>{i.label}</span>{i.note && i.key !== 'shows' && <span className="muted" style={{ display: 'block', fontSize: 12.5 }}>{i.note}</span>}{i.key === 'shows' && <span className="muted" style={{ display: 'block', fontSize: 12.5 }}>Tell Coach your food plan before you leave. Coach marks these.</span>}</span>
          <strong style={{ fontSize: 13.5, whiteSpace: 'nowrap', color: i.state === 'behind' ? 'var(--red)' : undefined }}>{progressText(i)}</strong>
        </div>
      ))}
      {s.win.over && <div style={{ fontSize: 14, borderTop: '1px solid var(--line)', paddingTop: 10 }}>Coach is reviewing this phase and will let you know.</div>}
    </div>
  )
}
