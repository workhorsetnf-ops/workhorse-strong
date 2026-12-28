// Dashboard "My Stats" (Update 235): one number at a time with dots, like CoachRx,
// over the last 7, 14 or 30 days. Compliance uses the same schedule maths as the
// Clients table; contact and calls count 1:1 clients only (group plans have neither).
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { localDateStr } from '../../lib/weeks'
import { addDays } from '../../lib/dashboard'

const pct = (n, of) => (of ? Math.round((n / of) * 100) : null)

// clients: 1:1 · everyone: 1:1 + group · stats: scheduleStats() · lastContact: id -> newest message either way or check-in
// consults: null while loading, else [{ client_id, starts_at }] already past and not cancelled
export function statCards({ clients, everyone, stats, lastContact, consults, days, today, now = Date.now() }) {
  const vals = everyone.map(c => stats?.[c.id]?.['pct' + days]).filter(v => v != null)
  const from = new Date(addDays(today, -days) + 'T00:00:00').getTime()
  const called = new Set((consults || []).filter(b => new Date(b.starts_at).getTime() >= from).map(b => b.client_id))
  const reached = clients.filter(c => lastContact[c.id] && now - new Date(lastContact[c.id]).getTime() < days * 864e5).length
  return [
    { key: 'clients', value: everyone.length, split: [[clients.length, '1:1 coaching'], [everyone.length - clients.length, 'Group coaching']], title: 'Clients' },
    { key: 'compliance', pct: vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null, title: 'Exercise compliance', sub: `Scheduled training done in the last ${days} days.` },
    { key: 'consults', pct: consults ? pct(clients.filter(c => called.has(c.id)).length, clients.length) : null, title: 'Consult rate', sub: `1:1 clients who had a call in the last ${days} days.` },
    { key: 'touch', pct: pct(reached, clients.length), title: 'Touchpoints', sub: `1:1 clients with a message or check-in in the last ${days} days.` },
  ]
}

export default function MyStats({ clients, groupClients, stats, lastContact }) {
  const [days, setDays] = useState(30)
  const [at, setAt] = useState(0)
  const [consults, setConsults] = useState(null)
  const today = localDateStr()
  useEffect(() => {
    let live = true
    supabase.from('bookings').select('client_id, starts_at, status').neq('status', 'cancelled')
      .gte('starts_at', addDays(today, -31) + 'T00:00:00').lte('starts_at', new Date().toISOString())
      .then(({ data, error }) => { if (live && !error) setConsults(data || []) })
    return () => { live = false }
  }, [today])
  const cards = statCards({ clients, everyone: [...clients, ...groupClients], stats, lastContact, consults, days, today })
  const c = cards[at], p = c.pct
  return (
    <section aria-label="My Stats">
      <div className="rx-side-head">
        <h2>My Stats</h2>
        <select aria-label="Stats period" value={days} onChange={e => setDays(Number(e.target.value))}>
          {[7, 14, 30].map(n => <option key={n} value={n}>{n} Days</option>)}
        </select>
      </div>
      <div className="rx-panel rx-stat">
        <div className="rx-stat-row" aria-live="polite" data-stat-card={c.key}>
          {c.split ? c.split.map(([n, label]) => <div key={label} className="rx-split" data-plan={label}><span className="rx-ring" style={{ '--p': 0 }}><b>{n}</b></span><strong>{label}</strong></div>) : <>
          <span className="rx-ring" style={{ '--p': p || 0 }}><b>{p == null ? '–' : p + '%'}</b></span>
          <div><strong>{c.title}</strong><p className="muted">{c.sub}</p></div>
          </>}
        </div>
        <div className="rx-dots">
          {cards.map((x, i) => <button key={x.key} type="button" aria-label={`Show ${x.title}`} aria-pressed={i === at} onClick={() => setAt(i)} />)}
        </div>
      </div>
    </section>
  )
}
