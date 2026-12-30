// Status tags and the compliance panel, shared by the client page and the
// Dashboard's Needs Attention (Update 232) so both always show the same thing.
import { useEffect, useState } from 'react'
import { CalendarCheck, Check, Dumbbell, Leaf, TriangleAlert, Users, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { localDateStr } from '../../lib/weeks'
import { addDays } from '../../lib/dashboard'
import { buildClientInfo, loadClientInfo } from '../../lib/clientInfo'
import { clientOverview, laterOf } from '../../lib/clientOverview'

const TAG = {
  pain: ['var(--red)', TriangleAlert], late: ['var(--red)', CalendarCheck], checkin: ['var(--gold)', CalendarCheck],
  exercise: ['var(--blue)', Dumbbell], lifestyle: ['var(--green)', Leaf], consult: ['var(--purple)', Users], payment: ['var(--red)', TriangleAlert],
}
const WORD = { done: 'trained', missed: 'missed workout', life: 'no lifestyle logged', rest: 'rest day', today: 'today', none: '' }

export function StatusTag({ kind, onClick, children }) {
  const [color, Icon] = TAG[kind]
  return <button type="button" data-tag={kind} style={{ background: color }} onClick={onClick}><Icon size={14} strokeWidth={2.4} /> {children}</button>
}

export function useClientOverview(clientId, refresh = 0) {
  const [o, setO] = useState(null)
  const [err, setErr] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => { setO(null) }, [clientId])
  useEffect(() => {
    let gone = false
    const today = localDateStr()
    setErr(false)
    Promise.all([
      loadClientInfo(supabase, clientId, today),
      supabase.from('messages').select('created_at').eq('recipient_id', clientId).order('created_at', { ascending: false }).limit(1),
      supabase.from('messages').select('created_at').eq('sender_id', clientId).order('created_at', { ascending: false }).limit(1),
      supabase.from('client_events').select('kind, start_date, end_date').eq('client_id', clientId).gte('end_date', addDays(today, -90)),
    ]).then(([d, m, from, ev]) => {
      if (gone) return
      const at = laterOf(laterOf(m.data?.[0]?.created_at, from.data?.[0]?.created_at), d.checkins[0]?.submitted_at)   // either way, or a check-in (Update 237)
      const last = m.error || from.error ? undefined : at ? localDateStr(new Date(at)) : null
      setO(clientOverview(buildClientInfo(d, today), { today, lastContact: last, events: ev.data || [] }))
    }).catch(() => { if (!gone) setErr(true) })
    return () => { gone = true }
  }, [clientId, refresh, tries])
  return { o, err, retry: () => setTries(n => n + 1) }
}

function Ring({ pct, color, label }) {
  const r = 42, c = 2 * Math.PI * r
  return (
    <div className="cs-ring" data-ring={label}>
      <svg viewBox="0 0 96 96" role="img" aria-label={`${label}: ${pct == null ? 'not enough yet' : pct + '%'}`}>
        <circle cx="48" cy="48" r={r} fill="none" stroke="var(--line)" strokeWidth="5" />
        {pct > 0 && <circle cx="48" cy="48" r={r} fill="none" stroke={color} strokeWidth="5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, pct) / 100)} transform="rotate(-90 48 48)" />}
        <text x="48" y="56" textAnchor="middle" fontSize="23" fontWeight="800" fill="var(--white)">{pct == null ? '–' : pct}{pct != null && <tspan fontSize="13">%</tspan>}</text>
      </svg>
      <span>{label}</span>
    </div>
  )
}

export function CompliancePanel({ o, onDay }) {
  return (
    <div className="cs-stats" data-compliance-panel>
      <div>
        <div className="cs-grid">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <b key={i}>{d}</b>)}
          {o.grid.flat().map(d => {
            const label = `${new Date(d.date + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}${WORD[d.state] ? ': ' + WORD[d.state] : ''}`
            return (
              <button key={d.date} type="button" data-state={d.state} data-day={d.date} title={label} aria-label={label} onClick={() => onDay(d.date)}>
                {d.state === 'done' ? <Check size={14} strokeWidth={4} color="var(--green)" /> : d.state === 'missed' ? <X size={14} strokeWidth={4} color="var(--red)" /> : d.state !== 'none' && <i />}
              </button>
            )
          })}
        </div>
        <span className="cs-cap">Compliance (last 4 weeks)</span>
        <span className="cs-key"><i /> rest day, but no lifestyle logged</span>
      </div>
      <div className="cs-nums">
        <div><strong>{o.workouts}</strong><span>Workouts (90d)</span></div>
        <div><strong>{o.bestStreak}</strong><span>Best streak (90d)</span></div>
      </div>
      <div className="cs-rings">
        <Ring pct={o.overall} color="var(--purple)" label="Compliance (30d)" />
        <Ring pct={o.exercise} color="var(--blue)" label="Exercise (30d)" />
        <Ring pct={o.lifestyle} color="var(--green)" label="Lifestyle (30d)" />
      </div>
    </div>
  )
}
