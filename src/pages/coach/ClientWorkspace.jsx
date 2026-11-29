// Coach: one client's workspace, CoachRx-style (Update 195).
// Left: an icon rail (Chat, Trends, Check-ins & Consultations, Notes &
// Documents, Assessments, Metrics, Goals, Training Schedule, Equipment,
// Profile) that slides a panel out next to it; keyboard letters open them too.
// Right: a full month calendar with every session written out inside its day:
// green = trained, red = missed, orange = coming up. "+ Add" on any day makes a
// one-off workout for just this client. On a phone the rail becomes a row of
// chips and the calendar becomes the existing Day view.
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ChevronLeft, ChevronRight, Plus, Check, X, Dumbbell, HeartPulse, ClipboardList } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { localDateStr, logDate, WEEKDAY_SHORT } from '../../lib/weeks'
import { addDays } from '../../lib/dashboard'
import { CONDITIONING_COLOR, loadProgramSchedule, sessionsOnDate } from '../../lib/conditioning'
import { rxGroups, sessionStreak, dateRange, exerciseMark } from '../../lib/clientRx'
import { rxLine } from '../client/DailyRx'
import Avatar from '../Avatar'
import CoachClientDay, { OneOffBuilder } from './CoachClientDay'
import { PANELS, Panel } from './ClientPanels'
import { monthGrid, sessionState, GROUP_COLORS } from '../../lib/workspace'

const STATE_COLOR = { done: 'var(--green)', missed: 'var(--red)', planned: 'var(--orange)', today: 'var(--orange)' }
const md = (ymd, o) => new Date(ymd + 'T00:00:00').toLocaleDateString(undefined, o)

function useWide() {
  const q = '(min-width: 901px)'
  const [wide, setWide] = useState(() => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q).matches : true))
  useEffect(() => {
    if (!window.matchMedia) return
    const m = window.matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener?.('change', on)
    return () => m.removeEventListener?.('change', on)
  }, [])
  return wide
}

export default function ClientWorkspace() {
  const { clientId } = useParams()
  const [params, setParams] = useSearchParams()
  const wide = useWide()
  const [client, setClient] = useState(null)
  const panel = params.get('panel') || null
  const setPanel = k => setParams(p => { const n = new URLSearchParams(p); if (k) n.set('panel', k); else n.delete('panel'); return n }, { replace: true })

  const loadClient = () => supabase.from('profiles').select('*').eq('id', clientId).maybeSingle().then(({ data }) => setClient(data || null))
  useEffect(() => { loadClient() }, [clientId])

  // keyboard: the letter on each rail icon opens it, Esc closes
  useEffect(() => {
    const onKey = e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.key === 'Escape') return setPanel(null)
      const hit = PANELS.find(p => p.key.toLowerCase() === e.key.toLowerCase())
      if (hit) setPanel(panel === hit.id ? null : hit.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const active = PANELS.find(p => p.id === panel)
  return (
    <div className="cw" data-client-workspace>
      <nav className="cw-rail" aria-label="Client tools">
        <Avatar url={client?.avatar_url} name={client?.full_name} size={34} />
        <span style={{ height: 1, width: 32, background: 'var(--line)', margin: '8px 0' }} />
        {PANELS.map(p => (
          <button key={p.id} type="button" aria-label={p.label} aria-pressed={panel === p.id} style={{ '--accent': p.color }}
            onClick={() => setPanel(panel === p.id ? null : p.id)}>
            <p.Icon size={20} />
            <span className="cw-tip">{p.label} <kbd>{p.key}</kbd></span>
          </button>
        ))}
      </nav>
      <div className="cw-mobilebar">
        {PANELS.map(p => (
          <button key={p.id} type="button" onClick={() => setPanel(p.id)}><p.Icon size={15} color={p.color} /> {p.short || p.label}</button>
        ))}
      </div>

      {active && client && (
        <aside className="cw-panel" aria-label={active.label}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><active.Icon size={20} color={active.color} /> {active.label}</h2>
            <button type="button" aria-label="Close panel" onClick={() => setPanel(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', display: 'flex' }}><X size={24} /></button>
          </div>
          <Panel id={active.id} client={client} onClientChange={loadClient} />
        </aside>
      )}

      <section className="cw-body">
        <header style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
          <Link to="/coach/clients" aria-label="Back to clients" style={{ color: 'inherit', display: 'flex' }}><ArrowLeft size={22} /></Link>
          <Avatar url={client?.avatar_url} name={client?.full_name} size={40} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ fontSize: 26, lineHeight: 1.05 }}>{client?.full_name || client?.email || 'Client'}</h1>
            {client && <span className="muted" style={{ fontSize: 13 }}>{[client.phase && client.phase[0].toUpperCase() + client.phase.slice(1), client.goal].filter(Boolean).join(' · ')}</span>}
          </div>
          <Link to={`/coach/logs/${clientId}`} className="btn-ghost" title="All logs" style={{ padding: 9, display: 'flex' }}><ClipboardList size={18} /></Link>
          <Link to={`/coach/review/${clientId}`} className="btn-ghost" style={{ padding: '8px 12px', fontSize: 13.5, textDecoration: 'none' }}>Weekly review</Link>
        </header>
        {wide ? <MonthView clientId={clientId} /> : <CoachClientDay embedded />}
      </section>
    </div>
  )
}

// ---------------------------------------------------------------- month view
function MonthView({ clientId }) {
  const today = localDateStr()
  const [ym, setYm] = useState(today.slice(0, 7))
  const [tab, setTab] = useState('exercise')
  const [data, setData] = useState(null)
  const [exByDay, setExByDay] = useState({})
  const [adding, setAdding] = useState(null)   // ymd
  const [reload, setReload] = useState(0)
  const weeks = useMemo(() => monthGrid(ym), [ym])
  const first = weeks[0][0], last = weeks[weeks.length - 1][6]

  useEffect(() => {
    let gone = false
    setData(null)
    const from = addDays(first, -1)
    Promise.all([
      loadProgramSchedule(supabase, clientId).catch(() => null),
      supabase.from('session_moves').select('*').eq('client_id', clientId),
      supabase.from('workout_logs').select('exercise_id, logged_date, logged_at, session_track').eq('client_id', clientId).gte('logged_at', from + 'T00:00:00').lte('logged_at', addDays(last, 1) + 'T23:59:59').limit(20000),
      supabase.from('exercise_missed').select('*').eq('client_id', clientId).gte('missed_date', from).lte('missed_date', last),
      supabase.from('daily_logs').select('log_date, weight, steps, sleep_hours, nutrition_hit, trained, readiness').eq('client_id', clientId).gte('log_date', first).lte('log_date', last),
      supabase.from('workout_logs').select('logged_date, logged_at, session_track').eq('client_id', clientId).gte('logged_at', addDays(today, -60) + 'T00:00:00').limit(20000),
      supabase.from('program_assignments').select('*').eq('client_id', clientId),
    ]).then(([schedule, mv, lg, ms, dl, recent, asg]) => {
      if (gone) return
      setData({
        schedule, moves: mv.data || [], logs: (lg.data || []).filter(l => l.session_track !== 'lifestyle'),
        missed: ms.error ? [] : ms.data || [], daily: Object.fromEntries((dl.data || []).map(r => [r.log_date, r])),
        recent: new Set((recent.data || []).filter(l => l.session_track !== 'lifestyle').map(logDate).filter(Boolean)),
        assignments: asg.data || [],
      })
    })
    return () => { gone = true }
  }, [clientId, ym, reload])

  const sessionsFor = d => (data?.schedule ? sessionsOnDate(d, data.schedule, data.moves) : [])
  const byDate = useMemo(() => Object.fromEntries(weeks.flat().map(d => [d, sessionsFor(d)])), [data, weeks])

  // exercises for every program day showing this month
  useEffect(() => {
    const need = [...new Set(Object.values(byDate).flat().map(s => s.id))].filter(id => !exByDay[id])
    if (!need.length) return
    ;(async () => {
      const by = Object.fromEntries(need.map(id => [id, []]))
      for (let i = 0; i < need.length; i += 150) {
        const { data: rows } = await supabase.from('program_exercises').select('*').in('day_id', need.slice(i, i + 150)).order('position')
        for (const r of rows || []) (by[r.day_id] ||= []).push(r)
      }
      setExByDay(m => ({ ...m, ...by }))
    })()
  }, [byDate])

  const loggedEx = useMemo(() => {
    const m = new Set()
    for (const l of data?.logs || []) m.add(`${l.exercise_id}|${logDate(l)}`)
    return m
  }, [data])
  const loggedDays = useMemo(() => new Set((data?.logs || []).map(logDate).filter(Boolean)), [data])
  const missedEx = useMemo(() => new Set((data?.missed || []).map(m => `${m.exercise_id}|${m.missed_date}`)), [data])
  const streak = useMemo(() => {
    if (!data) return null
    const dates = dateRange(today, 60)
    const counts = Object.fromEntries(dates.map(d => [d, sessionsFor(d).filter(s => (s.track || 'exercise') !== 'lifestyle').length]))
    return sessionStreak(dates, today, counts, data.recent)
  }, [data])

  const [y, m] = ym.split('-').map(Number)
  const shift = n => { const d = new Date(y, m - 1 + n, 1); setYm(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`) }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
        <strong style={{ fontSize: 22, minWidth: 120 }}>{new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</strong>
        <button type="button" aria-label="Previous month" className="btn-ghost" onClick={() => shift(-1)} style={{ padding: 6, display: 'flex' }}><ChevronLeft size={18} /></button>
        <button type="button" aria-label="Next month" className="btn-ghost" onClick={() => shift(1)} style={{ padding: 6, display: 'flex' }}><ChevronRight size={18} /></button>
        <button type="button" className="btn-ghost" onClick={() => setYm(today.slice(0, 7))} style={{ padding: '6px 12px', fontSize: 13.5 }}>Today</button>
        <span className="cw-pill" style={{ background: 'rgba(76,175,109,0.16)', color: 'var(--green)' }}>Streak {streak ?? '–'} 🔥</span>
        <span style={{ flex: 1 }} />
        <div role="tablist" aria-label="Calendar view" style={{ display: 'flex', background: 'var(--steel)', borderRadius: 8, padding: 3 }}>
          {[['exercise', 'Exercise'], ['lifestyle', 'Lifestyle']].map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setTab(k)}
              style={{ border: 'none', borderRadius: 6, padding: '6px 14px', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', background: tab === k ? 'var(--white)' : 'transparent', color: tab === k ? '#111' : 'var(--muted)' }}>{l}</button>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 14, fontSize: 12, marginBottom: 8 }} className="muted">
        <span><b style={{ color: 'var(--green)' }}>■</b> Trained</span><span><b style={{ color: 'var(--red)' }}>■</b> Missed</span>
        <span><b style={{ color: 'var(--orange)' }}>■</b> Coming up</span><span><b style={{ color: CONDITIONING_COLOR }}>■</b> Conditioning</span>
      </div>

      {data && <EmptyReason data={data} weeks={weeks} byDate={byDate} onJump={d => setYm(d.slice(0, 7))} clientId={clientId} />}

      <div className="cw-cal" data-month={ym}>
        {WEEKDAY_SHORT.map(w => <div key={w} className="dow">{w.toUpperCase()}</div>)}
        {weeks.flat().map(d => {
          const out = d.slice(0, 7) !== ym
          const ss = (byDate[d] || []).filter(s => (tab === 'lifestyle') === ((s.track || 'exercise') === 'lifestyle'))
          const dl = data?.daily?.[d]
          return (
            <div key={d} className={`cw-day${out ? ' out' : ''}${d === today ? ' today' : ''}`} data-date={d}>
              <div className="cw-dayhead">
                {tab === 'exercise' && !ss.length && <span className="muted" style={{ fontSize: 11.5, border: '1px solid var(--line)', borderRadius: 999, padding: '0 6px' }}>{loggedDays.has(d) ? 'trained' : 'rest'}</span>}
                {tab === 'exercise' && <button type="button" className="cw-add" onClick={() => setAdding(d)} aria-label={`Add a workout on ${d}`}><Plus size={12} /> Add</button>}
                <Link className="cw-date" to={`/coach/day/${clientId}?date=${d}`} title="Open this day">{Number(d.slice(8)) === 1 ? md(d, { month: 'short', day: '2-digit' }) : d.slice(8)}</Link>
              </div>
              {!data ? null : tab === 'exercise' ? ss.map(s => <SessionCard key={s.id + d} s={s} d={d} today={today} exs={exByDay[s.id]} loggedEx={loggedEx} missedEx={missedEx} loggedDay={loggedDays.has(d)} />)
                : <LifestyleCell sessions={ss} log={dl} />}
            </div>
          )
        })}
      </div>
      {adding && (
        <div role="dialog" aria-modal="true" aria-label="Add a workout" onClick={() => setAdding(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 70, display: 'grid', placeItems: 'center', padding: 12 }}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 620, maxHeight: '90vh', overflowY: 'auto' }}>
            <OneOffBuilder clientId={clientId} date={adding} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); setExByDay({}); setReload(n => n + 1) }} />
          </div>
        </div>
      )}
    </div>
  )
}

// Says why the month is empty instead of leaving a blank grid.
function EmptyReason({ data, weeks, byDate, onJump }) {
  const first = weeks[0][0], last = weeks[weeks.length - 1][6]
  const any = Object.values(byDate).some(l => l.length)
  const a = data.assignments || []
  const bar = (color, text, extra) => (
    <div role="status" data-empty-reason style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '10px 14px', marginBottom: 10, borderRadius: 10, background: 'var(--coal)', border: '1px solid var(--line)', borderLeft: `4px solid ${color}`, fontSize: 14 }}>
      <span style={{ flex: 1, minWidth: 220 }}>{text}</span>{extra}
    </div>
  )
  if (a.length > 1) return bar('var(--red)', <>This client has <b>{a.length} program assignments</b>, so the app can't tell which one to show and the calendar stays empty. Remove the extra one on the Programs page.</>,
    <Link to="/coach/programs" className="btn-ghost" style={{ padding: '5px 12px', fontSize: 13, textDecoration: 'none' }}>Programs</Link>)
  if (a[0]?.week_mode === 'paused') return bar('var(--gold)', <>Program <b>paused</b> since {md(String(a[0].paused_at || '').slice(0, 10) || first, { month: 'short', day: 'numeric' })}. No workouts show and nothing counts as missed. Resume it on the Programs page (week mode → Auto).</>,
    <Link to="/coach/programs" className="btn-ghost" style={{ padding: '5px 12px', fontSize: 13, textDecoration: 'none' }}>Programs</Link>)
  if (any) return null
  if (!a.length) return bar('var(--gold)', <>No program assigned yet. Assign one on the Programs page, or hover any day and use <b>+ Add</b> for a one-off workout.</>,
    <Link to="/coach/programs" className="btn-ghost" style={{ padding: '5px 12px', fontSize: 13, textDecoration: 'none' }}>Programs</Link>)
  const start = a[0].start_date
  if (start && start > last) return bar('var(--blue)', <>Their program starts <b>{md(start, { weekday: 'short', month: 'short', day: 'numeric' })}</b>. Nothing shows before that.</>,
    <button type="button" className="btn-ghost" onClick={() => onJump(start)} style={{ padding: '5px 12px', fontSize: 13 }}>Go to {md(start, { month: 'short' })}</button>)
  if (!data.schedule?.blocks?.length) return bar('var(--gold)', <>Their program has no blocks or workouts in it yet. Build it on the Programs page.</>)
  return bar('var(--gold)', <>Nothing scheduled between {md(first, { month: 'short', day: 'numeric' })} and {md(last, { month: 'short', day: 'numeric' })}. Check their training days (Training Schedule panel) and that the program has workouts.</>)
}

function SessionCard({ s, d, today, exs, loggedEx, missedEx, loggedDay }) {
  const cond = s.track === 'conditioning'
  const anyLogged = (exs || []).some(x => loggedEx.has(`${x.id}|${d}`)) || (!exs?.length && loggedDay)
  const state = sessionState(d, today, anyLogged)
  const color = cond && state !== 'done' && state !== 'missed' ? CONDITIONING_COLOR : STATE_COLOR[state]
  let g = 0
  return (
    <div className="cw-session" data-session={s.day_label} data-state={state} style={{ borderColor: color }}>
      <strong style={{ color, display: 'flex', alignItems: 'center', gap: 5 }}>
        {cond ? <HeartPulse size={13} /> : <Dumbbell size={13} />} <span style={{ flex: 1, minWidth: 0 }}>{s.day_label}</span>
        {state === 'done' && <Check size={14} strokeWidth={3} />}{state === 'missed' && <X size={14} strokeWidth={3} />}
      </strong>
      {s.warmup && <div className="cw-ex"><span><span className="nm">Warmup</span><span className="rx">{s.warmup.split('\n')[0].slice(0, 60)}</span></span></div>}
      {exs === undefined ? <span className="muted" style={{ fontSize: 11.5 }}>Loading…</span> : rxGroups(exs).map((grp, gi) => {
        const bar = grp.grouped ? GROUP_COLORS[g++ % GROUP_COLORS.length] : 'transparent'
        return grp.items.map(ex => {
          const mark = exerciseMark(d, today, loggedEx.has(`${ex.id}|${d}`), missedEx.has(`${ex.id}|${d}`))
          return (
            <div key={ex.id} className="cw-ex" style={{ borderLeftColor: bar }} data-ex={ex.name}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="nm">{ex.letter ? `${ex.letter}) ` : ''}{ex.name}</span>
                <span className="rx">{ex.kind === 'conditioning' ? (ex.description || '').split('\n')[0].slice(0, 60) : rxLine(ex, s.wk)}</span>
              </span>
              {mark === 'done' && <Check size={13} color="var(--green)" strokeWidth={3} />}
              {mark === 'missed' && <X size={13} color="var(--red)" strokeWidth={3} />}
            </div>
          )
        })
      })}
      {s.cooldown && <div className="cw-ex"><span><span className="nm">Cooldown</span><span className="rx">{s.cooldown.split('\n')[0].slice(0, 60)}</span></span></div>}
      <span className="muted" style={{ fontSize: 10.5 }}>{s.oneOff ? 'One-off' : `Wk ${s.wk}${s.blockName ? ' · ' + s.blockName : ''}`}{s.movedFrom ? ` · moved from ${md(s.movedFrom, { weekday: 'short' })}` : ''}</span>
    </div>
  )
}

function LifestyleCell({ sessions, log }) {
  const rows = [
    log?.weight != null && ['Weight', `${log.weight} lb`],
    log?.steps != null && ['Steps', Number(log.steps).toLocaleString()],
    log?.sleep_hours != null && ['Sleep', `${log.sleep_hours} h`],
    log?.readiness != null && ['Readiness', `${log.readiness}/5`],
    typeof log?.nutrition_hit === 'boolean' && ['Nutrition', log.nutrition_hit ? '✓ on plan' : '✕ off plan'],
  ].filter(Boolean)
  if (!rows.length && !sessions.length) return null
  return (
    <div className="cw-session" style={{ borderColor: rows.length ? 'var(--teal)' : 'var(--line)' }}>
      {sessions.map(s => <strong key={s.id} style={{ color: 'var(--teal)' }}>{s.day_label}</strong>)}
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}><span className="muted">{k}</span><span style={{ fontWeight: 700, color: k === 'Nutrition' ? (v.startsWith('✓') ? 'var(--green)' : 'var(--red)') : undefined }}>{v}</span></div>
      ))}
    </div>
  )
}

