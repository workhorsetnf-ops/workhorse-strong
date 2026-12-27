// Top of a client's page (Update 231): name, tags, and a compliance panel that
// folds away. Tapping a tag opens the part of the page it's about.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, CalendarCheck, Check, ChevronDown, Dumbbell, Leaf, MessageCircle, MoreVertical, TriangleAlert, Users, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { localDateStr } from '../../lib/weeks'
import { addDays } from '../../lib/dashboard'
import { buildClientInfo, loadClientInfo } from '../../lib/clientInfo'
import { clientOverview } from '../../lib/clientOverview'
import Avatar from '../Avatar'

const TAG = {
  pain: ['var(--red)', TriangleAlert], late: ['var(--red)', CalendarCheck], checkin: ['var(--gold)', CalendarCheck],
  exercise: ['var(--blue)', Dumbbell], lifestyle: ['var(--green)', Leaf], consult: ['var(--purple)', Users],
}
const WORD = { done: 'trained', missed: 'missed workout', life: 'no lifestyle logged', rest: 'rest day', today: 'today', none: '' }
const KEY = 'ws_client_stats'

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

export default function ClientStatusCard({ clientId, client, wide, refresh, onOpen, onDay }) {
  const [o, setO] = useState(null)
  const [err, setErr] = useState(false)
  const [tries, setTries] = useState(0)
  const [menu, setMenu] = useState(false)
  const [open, setOpen] = useState(() => { try { const v = localStorage.getItem(KEY); return v ? v === '1' : wide } catch { return wide } })
  const toggle = () => { try { localStorage.setItem(KEY, open ? '0' : '1') } catch { /* private mode */ } setOpen(!open) }

  useEffect(() => { setO(null) }, [clientId])
  useEffect(() => {
    let gone = false
    const today = localDateStr()
    setErr(false)
    Promise.all([
      loadClientInfo(supabase, clientId, today),
      supabase.from('messages').select('created_at').eq('recipient_id', clientId).order('created_at', { ascending: false }).limit(1),
      supabase.from('client_events').select('kind, start_date, end_date').eq('client_id', clientId).gte('end_date', addDays(today, -90)),
    ]).then(([d, m, ev]) => {
      if (gone) return
      const last = m.error ? undefined : m.data?.[0] ? localDateStr(new Date(m.data[0].created_at)) : null
      setO(clientOverview(buildClientInfo(d, today), { today, lastContact: last, events: ev.data || [] }))
    }).catch(() => { if (!gone) setErr(true) })
    return () => { gone = true }
  }, [clientId, refresh, tries])
  useEffect(() => {
    if (!menu) return
    const close = e => { if (e.key === 'Escape' || (e.type === 'mousedown' && !e.target.closest?.('.cs-more'))) setMenu(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [menu])

  return (
    <header className="cs" data-status-card>
      <div className="cs-top">
        <Link to="/coach/clients" aria-label="Back to clients" style={{ color: 'inherit', display: 'flex' }}><ArrowLeft size={22} /></Link>
        <span className="cs-av"><Avatar url={client?.avatar_url} name={client?.full_name} size={46} ring="2px solid var(--green)" /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1>{client?.full_name || client?.email || 'Client'}</h1>
          {client && <span className="muted" style={{ fontSize: 13 }}>{[client.phase && client.phase[0].toUpperCase() + client.phase.slice(1), client.goal].filter(Boolean).join(' · ')}</span>}
        </div>
        <button type="button" className="cs-icon" aria-label="Message" title="Message" onClick={() => onOpen('chat')}><MessageCircle size={22} /></button>
        <div className="cs-more">
          <button type="button" className="cs-icon" aria-label="More" aria-expanded={menu} onClick={() => setMenu(m => !m)}><MoreVertical size={22} /></button>
          {menu && (
            <div role="menu" className="cs-menu">
              <Link role="menuitem" to={`/coach/review/${clientId}`}>Weekly review</Link>
              <Link role="menuitem" to={`/coach/logs/${clientId}`}>All logs</Link>
              <a role="menuitem" href={`/coach/print/${clientId}`} target="_blank" rel="noreferrer">Print summary</a>
              <Link role="menuitem" to={`/coach/clients?edit=${clientId}`}>Edit client</Link>
            </div>
          )}
        </div>
      </div>

      {err && !o && <p className="muted" role="status" style={{ fontSize: 13.5 }}>Couldn’t load their stats. <button type="button" className="cs-link" onClick={() => setTries(n => n + 1)}>Try again</button></p>}
      {o && <>
        {o.tags.length > 0 && (
          <div className="cs-tags">
            {o.tags.map(t => { const [color, Icon] = TAG[t.kind]; return <button key={t.text} type="button" data-tag={t.kind} style={{ background: color }} onClick={() => onOpen(t.goto)}><Icon size={14} strokeWidth={2.4} /> {t.text}</button> })}
          </div>
        )}
        <button type="button" className="cs-sum" aria-expanded={open} onClick={toggle}>
          <span>{o.last7.of ? <><b>{o.last7.hit} of last {o.last7.of}</b> workouts hit</> : 'No workouts due yet'}</span>
          {o.contact && <span><b>Last touchpoint:</b> {o.contact}</span>}
          <ChevronDown size={18} aria-label={open ? 'Hide compliance' : 'Show compliance'} style={{ marginLeft: 'auto', flexShrink: 0, transform: open ? 'rotate(180deg)' : 'none' }} />
        </button>
        {open && (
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
        )}
      </>}
    </header>
  )
}
