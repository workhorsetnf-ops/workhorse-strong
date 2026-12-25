// Client info beside the message thread, CoachRx-style (Update 227): who they
// are, program, stats, what needs attention, health insights and goals, so you
// can answer without leaving Messages. Beside the chat on a wide screen, a
// slide-over on anything narrower.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { X, Flame, Dumbbell, Leaf, CalendarCheck, TriangleAlert, Moon, HeartPulse, Footprints, Scale, Utensils, Activity, Medal, ExternalLink } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { localDateStr } from '../../lib/weeks'
import { heightText } from '../../lib/dashboard'
import { buildClientInfo, loadClientInfo, WINDOWS } from '../../lib/clientInfo'
import Avatar from '../Avatar'

const ATTN = {
  pain: ['var(--red)', TriangleAlert], late: ['var(--red)', CalendarCheck], checkin: ['var(--gold)', CalendarCheck],
  exercise: ['var(--blue)', Dumbbell], lifestyle: ['var(--teal)', Leaf],
}
const ICON = { sleep: Moon, heart: HeartPulse, steps: Footprints, weight: Scale, training: Dumbbell, food: Utensils }
const TONE = { good: 'var(--green)', warn: 'var(--gold)', neutral: 'var(--muted)' }
const pctColor = p => (p == null ? 'var(--muted)' : p >= 80 ? 'var(--green)' : p >= 50 ? 'var(--gold)' : 'var(--red)')
const day = (ymd, o = { weekday: 'short', month: 'short', day: 'numeric' }) => new Date(ymd + 'T00:00:00').toLocaleDateString('en-US', o)

const Compliance = ({ label, values }) => (
  <div data-compliance={label}>
    <div className="ci-sub">{label}</div>
    <div className="ci-pills">
      {WINDOWS.map((n, i) => <span key={n} className="ci-pill">{n}d: <b style={{ color: pctColor(values[i]) }}>{values[i] == null ? '–' : `${values[i]}%`}</b></span>)}
    </div>
  </div>
)

export default function ClientInfoSidebar({ clientId, onClose }) {
  const [info, setInfo] = useState(null)
  const [err, setErr] = useState('')
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let gone = false
    setInfo(null); setErr('')
    const today = localDateStr()
    loadClientInfo(supabase, clientId, today).then(d => { if (!gone) setInfo(buildClientInfo(d, today)) })
      .catch(e => { if (!gone) setErr(e.message || 'Unknown error') })
    return () => { gone = true }   // switched clients before it loaded
  }, [clientId, tries])

  const c = info?.client
  const facts = c && [c.age && `${c.age}y`, c.height_in && heightText(c.height_in), info.weight && `${info.weight} lb`].filter(Boolean).join(' · ')
  const since = c && (c.start_date || c.created_at)
  return (
    <aside className="ci" aria-label="Client info">
      <button type="button" className="ci-close" aria-label="Hide client info" onClick={onClose}><X size={20} /></button>
      {err ? (
        <div style={{ paddingTop: 26 }}>
          <p style={{ fontSize: 14 }}>Couldn’t load their info: {err}</p>
          <button type="button" className="btn-ghost" style={{ marginTop: 10, padding: '7px 14px', fontSize: 13 }} onClick={() => setTries(n => n + 1)}>Try again</button>
        </div>
      ) : !info ? <p className="muted" style={{ fontSize: 14 }}>Loading…</p> : <>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', paddingRight: 26 }}>
          <Avatar url={c.avatar_url} name={c.full_name} size={54} />
          <div style={{ minWidth: 0 }}>
            <Link to={`/coach/client/${c.id}`} className="ci-name">{c.full_name || c.email || 'Client'}</Link>
            {facts && <div className="muted" style={{ fontSize: 13 }}>{facts}</div>}
            {since && <div className="muted" style={{ fontSize: 13 }}>Client since {day(localDateStr(new Date(String(since).length <= 10 ? since + 'T00:00:00' : since)), { month: 'short', year: 'numeric' })}</div>}
          </div>
        </div>
        {info.synced && <div className="ci-note"><Activity size={15} /> Apple Health connected</div>}
        {info.paused && <div className="ci-note" style={{ color: 'var(--gold)', background: 'rgba(224,179,65,.12)' }}>On pause: nothing counts as due</div>}

        <h3>Training</h3>
        <div className="ci-row"><span className="muted">Program</span><span>{info.program || 'None assigned'}</span></div>
        <div className="ci-row"><span className="muted">Today</span><span>{info.today || (info.trainedToday ? 'Trained' : 'Rest day')}{info.today && info.trainedToday && <b style={{ color: 'var(--green)' }}> ✓</b>}</span></div>
        {info.next && <div className="ci-row"><span className="muted">Next</span><span>{info.next.label}, {day(info.next.date, { weekday: 'short' })}</span></div>}
        {c.protein_g > 0 && <div className="ci-row"><span className="muted">Macros</span><span>{c.protein_g}P · {c.carbs_g || 0}C · {c.fat_g || 0}F</span></div>}
        {info.recent.length > 0 && <>
          <div className="ci-sub">Last workouts</div>
          {info.recent.map(r => (
            <Link key={r.date} className="ci-workout" to={`/coach/day/${c.id}?date=${r.date}`} title="Open this day">
              <b>{day(r.date)}</b><span className="muted">{r.exercises.slice(0, 2).join(', ')}{r.exercises.length > 2 ? ` +${r.exercises.length - 2}` : ''}</span>
            </Link>
          ))}
        </>}

        <h3>Stats</h3>
        <div className="ci-stat"><Flame size={16} color="var(--orange-hot)" /> Streak <b data-stat="streak">{info.streak}</b></div>
        <div className="ci-stat"><Dumbbell size={16} color="var(--blue)" /> Workouts, last 90 days <b data-stat="workouts">{info.workouts}</b></div>
        <Compliance label="Exercise compliance" values={info.exercise} />
        <Compliance label="Lifestyle compliance" values={info.lifestyle} />
        {info.start && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Compliance counted from {day(info.start, { month: 'short', day: 'numeric', year: 'numeric' })}</div>}

        <h3>Needs attention</h3>
        <div className="ci-pills">
          {info.attention.length === 0 && <span className="muted" style={{ fontSize: 13.5 }}>{info.paused ? 'Nothing while they’re on pause.' : 'All caught up.'}</span>}
          {info.attention.map((a, i) => { const [color, Icon] = ATTN[a.kind]; return <span key={i} className="ci-pill" data-attention={a.kind}><Icon size={14} color={color} style={{ flexShrink: 0 }} /> {a.text}</span> })}
        </div>

        <h3>Health insights</h3>
        {info.insights.length === 0 && <span className="muted" style={{ fontSize: 13.5 }}>Not enough logged yet to spot a trend.</span>}
        {info.insights.map((x, i) => { const Icon = ICON[x.icon]; return <div key={i} className="ci-insight" data-tone={x.tone}><Icon size={16} color={TONE[x.tone]} /> <span>{x.text}</span></div> })}

        <h3>Goals & priorities</h3>
        {c.goal && <div style={{ display: 'flex', gap: 8, fontSize: 14 }}><Medal size={16} style={{ flexShrink: 0, marginTop: 3 }} /> <span style={{ whiteSpace: 'pre-wrap', minWidth: 0, overflowWrap: 'anywhere' }}>{c.goal}</span></div>}
        {(c.goals || []).length > 0 && <div className="ci-pills" style={{ marginTop: 8 }}>{c.goals.map(g => <span key={g} className="ci-pill">{g}</span>)}</div>}
        {c.target_weight ? <div className="ci-row"><span className="muted">Goal weight</span><span>{c.target_weight} lb</span></div> : null}
        {c.event_date && c.event_date >= localDateStr() && <div className="ci-row"><span className="muted">{c.event_name || 'Event'}</span><span>{day(c.event_date)}</span></div>}
        {c.limitations && <div className="ci-row"><span className="muted">Limitations</span><span>{c.limitations}</span></div>}
        {!c.goal && !(c.goals || []).length && <Link to={`/coach/client/${c.id}?panel=goals`} style={{ fontSize: 13.5, color: 'var(--orange-hot)' }}>No goals set yet. Add them</Link>}

        <Link to={`/coach/client/${c.id}`} className="btn-ghost ci-open">Open client page <ExternalLink size={14} /></Link>
      </>}
    </aside>
  )
}
