// Coach: one client's workspace, CoachRx-style (Update 195).
// Top (Update 231): the status card (tags, compliance), then Day / Calendar /
// Activity. Finished weeks in the calendar fold to one line.
// Left: an icon rail (Chat, Trends, Check-ins & Consultations, Notes &
// Documents, Assessments, Metrics, Goals, Training Schedule, Equipment,
// Profile) that slides a panel out next to it; keyboard letters open them too.
// Right: a full month calendar with every session written out inside its day:
// green = trained, red = missed, orange = coming up. A workout done on another
// day that week shows in full on the day it was done, and its planned day says
// "Done Saturday" (Update 241). "+" on any day opens the
// CoachRx-style day menu (Update 204): Assign program (starting that day),
// Rest day (skip what's scheduled, so it isn't missed), New workout (a one-off
// for just this client) and Paste (a copied session onto that day).
// Every session card has a Copy button for Paste. On a phone the rail stays
// down the side (the arrow shows the names) and the calendar becomes the existing Day view.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowRight, MessageSquare, ChevronLeft, ChevronRight, Plus, Check, X, Dumbbell, HeartPulse, Copy, ClipboardPaste, FilePlus, Footprints, CalendarPlus, Undo2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { localDateStr, logDate, mondayOf, WEEKDAY_SHORT, weekdayNumber } from '../../lib/weeks'
import { addDays } from '../../lib/dashboard'
import { fetchAll } from '../../lib/fetchAll'
import { CONDITIONING_COLOR, loadProgramSchedule, sessionsOnDate, scheduledSessions, skippedOn } from '../../lib/conditioning'
import { rxGroups, exerciseMark } from '../../lib/clientRx'
import { complianceStart, lifestyleDays } from '../../lib/compliance'
import { rxLine, lifestyleRows } from '../client/DailyRx'
import { useAuth } from '../../context/AuthContext'
import Avatar from '../Avatar'
import SessionThread from '../SessionThread'
import ClientStatusCard from './ClientStatusCard'
import ClientActivity, { FEED_TABS } from './ClientActivity'
import CoachClientDay, { OneOffBuilder } from './CoachClientDay'
import { PANELS, Panel } from './ClientPanels'
import { doneAnotherDay, monthGrid, sessionState, GROUP_COLORS } from '../../lib/workspace'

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
  const [names, setNames] = useState(false)   // phone: the rail with its labels showing
  // Day (everything due on a date), Calendar (computer only) or Activity.
  // Opens on Day or Calendar, whichever was used last; a phone always gets the day.
  const [lastView, setLastView] = useState(() => { try { return localStorage.getItem('ws_client_view') } catch { return null } })
  const asked = params.get('view') || lastView || 'month'
  const view = asked === 'activity' ? 'activity' : asked === 'day' || !wide ? 'day' : 'month'
  const feedTab = FEED_TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'exercises'
  const go = next => setParams(p => {
    const n = new URLSearchParams(p)
    for (const k of ['view', 'date', 'tab', 'panel']) n.delete(k)
    for (const [k, v] of Object.entries(next)) n.set(k, v)
    return n
  }, { replace: true })
  const setView = v => {
    if (v !== 'activity') { try { localStorage.setItem('ws_client_view', v) } catch { /* private mode */ } setLastView(v) }
    go({ view: v })
  }
  // a tag opens what it's about: a side panel, or that tab of Activity
  const openPart = part => (PANELS.some(p => p.id === part) && part !== 'checkins' ? setPanel(part) : go({ view: 'activity', tab: part }))
  const { inboxId, profile: signedIn } = useAuth()
  const me = inboxId || signedIn?.id
  const [refresh, setRefresh] = useState(0)   // re-reads the status card after a panel closes
  const hadPanel = useRef(panel)
  useEffect(() => { if (hadPanel.current && !panel) setRefresh(n => n + 1); hadPanel.current = panel }, [panel])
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
      <nav className={names ? 'cw-rail names' : 'cw-rail'} aria-label="Client tools">
        <Avatar url={client?.avatar_url} name={client?.full_name} size={34} />
        <span style={{ height: 1, width: 32, background: 'var(--line)', margin: '8px 0' }} />
        {PANELS.map(p => (
          <button key={p.id} type="button" aria-label={p.label} aria-pressed={panel === p.id} style={{ '--accent': p.color }}
            onClick={() => { setNames(false); setPanel(panel === p.id ? null : p.id) }}>
            <p.Icon size={20} />
            <span className="cw-tip">{p.label} <kbd>{p.key}</kbd></span>
          </button>
        ))}
        <button type="button" className="cw-names" aria-expanded={names} aria-label={names ? 'Hide names' : 'Show names'} onClick={() => setNames(n => !n)}><ArrowRight size={20} style={{ transform: names ? 'rotate(180deg)' : 'none' }} /></button>
      </nav>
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
        <ClientStatusCard key={clientId} clientId={clientId} client={client} wide={wide} refresh={refresh} onOpen={openPart} onDay={d => go({ view: 'day', date: d })} />
        <div role="group" aria-label="View" className="cs-views">
          {[['day', 'Day'], wide && ['month', 'Calendar'], ['activity', 'Activity']].filter(Boolean).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}>{l}</button>
          ))}
        </div>
        {view === 'activity' ? client && <ClientActivity client={client} me={me} tab={feedTab} onTab={t => go({ view: 'activity', tab: t })} />
          : view === 'month' ? <MonthView clientId={clientId} client={client} me={me} />
            : <CoachClientDay key={clientId + (params.get('date') || '')} embedded />}
      </section>
    </div>
  )
}

// ---------------------------------------------------------------- month view
function MonthView({ clientId, client, me }) {
  const today = localDateStr()
  const [ym, setYm] = useState(today.slice(0, 7))
  const [tab, setTab] = useState('exercise')
  const [data, setData] = useState(null)
  const [exByDay, setExByDay] = useState({})
  const [adding, setAdding] = useState(null)   // ymd
  const [menuFor, setMenuFor] = useState(null) // ymd with the day menu open
  const [assigning, setAssigning] = useState(null) // ymd
  const [clip, setClip] = useState(null)       // a copied session { s, label }
  const [flash, setFlash] = useState(null)
  const [reload, setReload] = useState(0)
  const [openWeeks, setOpenWeeks] = useState({})  // finished weeks are folded; this holds the ones opened
  const [talk, setTalk] = useState(null)          // { kind, date, title } comment thread open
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
      supabase.from('daily_logs').select('client_id, log_date, quick_checkin_at, weight, steps, steps_source, sleep_hours, nutrition_hit, trained, readiness').eq('client_id', clientId).gte('log_date', first).lte('log_date', last),
      supabase.from('program_assignments').select('*').eq('client_id', clientId),
      supabase.from('profiles').select('id, compliance_start, created_at, start_date').eq('id', clientId).maybeSingle(),
      fetchAll(() => supabase.from('meal_logs').select('*').eq('client_id', clientId).gte('logged_on', first).lte('logged_on', last).order('logged_on').order('id')),
      supabase.from('meal_plans').select('*').eq('client_id', clientId).maybeSingle(),
      supabase.from('session_comments').select('kind, ref_date').eq('client_id', clientId).gte('ref_date', first).lte('ref_date', last),
      supabase.from('habit_logs').select('client_id, log_date').eq('client_id', clientId).gte('log_date', first).lte('log_date', last),
      supabase.from('checkins').select('client_id, submitted_at').eq('client_id', clientId).gte('submitted_at', from + 'T00:00:00').lte('submitted_at', addDays(last, 1) + 'T23:59:59'),
    ]).then(([schedule, mv, lg, ms, dl, asg, pr, ml, mp, cm, hb, ck]) => {
      if (gone) return
      setData({
        schedule, moves: mv.data || [], logs: (lg.data || []).filter(l => l.session_track !== 'lifestyle'),
        missed: ms.error ? [] : ms.data || [], daily: Object.fromEntries((dl.data || []).map(r => [r.log_date, r])),
        assignments: asg.data || [],
        profile: pr?.data || null, meals: ml.data || [], plan: mp.data || null, habits: hb.data || [], checkins: ck.data || [],
        talk: (cm.data || []).reduce((m, r) => { const k = `${r.kind}|${r.ref_date}`; m[k] = (m[k] || 0) + 1; return m }, {}),
      })
    })
    return () => { gone = true }
  }, [clientId, ym, reload])

  const sessionsFor = d => (data?.schedule ? sessionsOnDate(d, data.schedule, data.moves) : [])
  const skippedFor = d => (data?.schedule ? skippedOn(d, scheduledSessions(d, data.schedule), data.moves) : [])
  const refresh = () => { setExByDay({}); setReload(n => n + 1) }
  const say = text => { setFlash(text); setTimeout(() => setFlash(f => (f === text ? null : f)), 3500) }

  // Rest day: everything scheduled that day is skipped (not missed). Undo puts it back.
  async function restDay(d) {
    setMenuFor(null)
    const list = sessionsFor(d).filter(s => !s.oneOff && !s.movedFrom && (s.track || 'exercise') !== 'lifestyle')
    const oneOffs = sessionsFor(d).filter(s => s.oneOff)
    if (!list.length && !oneOffs.length) return say('Nothing scheduled that day, so it’s already a rest day.')
    if (oneOffs.length && !confirm(`Delete the one-off workout${oneOffs.length > 1 ? 's' : ''} on this day (${oneOffs.map(s => s.day_label).join(', ')})?`)) return
    for (const s of oneOffs) await supabase.from('program_days').delete().eq('id', s.id)
    if (list.length) {
      const { error } = await supabase.from('session_moves').upsert(
        list.map(s => ({ client_id: clientId, day_id: s.id, from_date: d, to_date: d, skipped: true })), { onConflict: 'client_id,day_id,from_date' })
      if (error) return say(/skipped/.test(error.message) ? 'Run the Update 204 migration in Supabase first.' : 'Couldn’t set the rest day: ' + error.message)
    }
    refresh(); say('Rest day set. Nothing that day counts as missed.')
  }
  async function undoRest(d, s) {
    await supabase.from('session_moves').delete().eq('client_id', clientId).eq('day_id', s.id).eq('from_date', d)
    refresh()
  }

  // Paste: a copy of the session as a one-off on that day, exercises and all
  async function paste(d) {
    setMenuFor(null)
    if (!clip) return
    const src = clip.s
    const { data: day, error } = await supabase.from('program_days').insert({
      client_id: clientId, on_date: d, day_label: src.day_label || 'Workout', day_number: weekdayNumber(d), track: src.track || 'exercise',
      warmup: src.warmup || '', cooldown: src.cooldown || '', position: 0, program_id: null, block_id: null,
    }).select().single()
    if (error) return say(/client_id|on_date|program_id/.test(error.message) ? 'Run the Update 190 migration in Supabase first.' : 'Couldn’t paste: ' + error.message)
    const { data: exs } = await supabase.from('program_exercises').select('*').eq('day_id', src.id).order('position')
    if (exs?.length) {
      // eslint-disable-next-line no-unused-vars
      const rows = exs.map(({ id, created_at, day_id, ...rest }) => ({ ...rest, day_id: day.id }))
      const { error: e2 } = await supabase.from('program_exercises').insert(rows)
      if (e2) { await supabase.from('program_days').delete().eq('id', day.id); return say('Couldn’t paste the exercises: ' + e2.message) }
    }
    refresh(); say(`Pasted “${src.day_label}” on ${md(d, { weekday: 'short', month: 'short', day: 'numeric' })}.`)
  }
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
  const moved = useMemo(() => {
    const all = weeks.map(wk => doneAnotherDay(wk, d => byDate[d] || [], loggedEx, exByDay))
    return { doneOn: Object.assign({}, ...all.map(a => a.doneOn)), extra: Object.assign({}, ...all.map(a => a.extra)) }
  }, [weeks, byDate, loggedEx, exByDay])
  const [y, m] = ym.split('-').map(Number)
  const shift = n => { const d = new Date(y, m - 1 + n, 1); setYm(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`) }

  const start = complianceStart(data?.profile)
  // same rule as the lifestyle % (food, weigh-ins, habits, check-ins...)
  const lifeDays = useMemo(() => (data ? lifestyleDays(clientId, { daily: Object.values(data.daily), meals: data.meals, habits: data.habits, checkins: data.checkins }) : new Set()), [data])
  const lifeLogged = d => lifeDays.has(d)
  const comments = (kind, date, title) => (
    <button type="button" className="cw-talk" aria-label={`Comments on ${title}, ${date}`} onClick={() => setTalk({ kind, date, title })}><MessageSquare size={13} /> Comments{data?.talk?.[`${kind}|${date}`] ? ` (${data.talk[`${kind}|${date}`]})` : ''}</button>
  )
  function dayCell(d) {
    const ss = (byDate[d] || []).filter(s => (tab === 'lifestyle') === ((s.track || 'exercise') === 'lifestyle'))
    const skipped = tab === 'exercise' ? skippedFor(d) : []
    const extra = tab === 'exercise' ? moved.extra[d] || [] : []
    const logged = lifeLogged(d)
    return (
      <div key={d} className={`cw-day${d.slice(0, 7) !== ym ? ' out' : ''}${d === today ? ' today' : ''}`} data-date={d}>
        <div className="cw-dayhead">
          <Link className="cw-date" to={`/coach/client/${clientId}?view=day&date=${d}`} title="See what’s due this day">{Number(d.slice(8)) === 1 ? md(d, { month: 'short', day: '2-digit' }) : d.slice(8)}</Link>
        </div>
        {tab === 'exercise' && <button type="button" className="cw-add" onClick={() => setMenuFor(f => (f === d ? null : d))} aria-expanded={menuFor === d} aria-label={`Options for ${d}`}><Plus size={14} /> Add New</button>}
        {menuFor === d && tab === 'exercise' && (
          <div className="cw-daymenu" role="menu" aria-label={`Options for ${d}`}>
            <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setAssigning(d) }}><CalendarPlus size={20} /> Assign program</button>
            <button type="button" role="menuitem" onClick={() => restDay(d)}><Footprints size={20} /> Rest day</button>
            <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setAdding(d) }}><FilePlus size={20} /> New workout</button>
            <button type="button" role="menuitem" disabled={!clip} title={clip ? `Paste “${clip.s.day_label}”` : 'Copy a session first (the copy icon on any session)'} onClick={() => paste(d)}><ClipboardPaste size={20} /> Paste</button>
          </div>
        )}
        {!data ? null : tab === 'exercise' ? <>
          {ss.map((s, i) => moved.doneOn[`${s.id}|${d}`] ? (
            <div key={s.id + d} className="cw-session" data-done-elsewhere={s.day_label} style={{ borderColor: 'var(--line)' }}>
              <strong style={{ color: 'var(--green)', overflowWrap: 'anywhere' }}>{s.day_label}</strong>
              <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><Check size={13} strokeWidth={3} color="var(--green)" /> Done {md(moved.doneOn[`${s.id}|${d}`], { weekday: 'long' })}</span>
              {i === 0 && data.talk?.[`workout|${d}`] > 0 && comments('workout', d, s.day_label || 'Workout')}
            </div>
          ) : <SessionCard key={s.id + d} s={s} d={d} today={today} exs={exByDay[s.id]} loggedEx={loggedEx} missedEx={missedEx} loggedDay={loggedDays.has(d)}
            copied={clip?.s.id === s.id} onCopy={() => { setClip({ s }); say(`Copied “${s.day_label}”. Open Add New on any day and Paste.`) }} foot={i === 0 && comments('workout', d, s.day_label || 'Workout')} />)}
          {extra.map(({ s, planned }, i) => <SessionCard key={'extra' + s.id + d} s={{ ...s, movedFrom: null }} d={d} today={today} exs={exByDay[s.id]} loggedEx={loggedEx} missedEx={missedEx} loggedDay
            note={planned ? `Planned for ${md(planned, { weekday: 'long' })}` : 'Not on the schedule'}
            copied={clip?.s.id === s.id} onCopy={() => { setClip({ s }); say(`Copied “${s.day_label}”. Open Add New on any day and Paste.`) }} foot={i === 0 && !ss.length && comments('workout', d, s.day_label || 'Workout')} />)}
          {skipped.map(s => (
            <div key={'skip' + s.id} className="cw-session" data-skipped={s.day_label} style={{ borderColor: 'var(--line)' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><strong style={{ flex: 1, color: 'var(--green)' }}>Rest Day</strong>
                <button type="button" className="btn-ghost" onClick={() => undoRest(d, s)} title="Put this session back" style={{ padding: '1px 7px', fontSize: 11, display: 'flex', alignItems: 'center', gap: 3 }}><Undo2 size={11} /> Undo</button></span>
              <span className="muted" style={{ fontSize: 11.5 }}>{s.day_label} skipped</span>
            </div>
          ))}
          {!ss.length && !extra.length && !skipped.length && (loggedDays.has(d)
            ? <div className="cw-session" style={{ borderColor: 'var(--green)' }}><strong style={{ color: 'var(--green)' }}>Trained ✓</strong><span className="muted" style={{ fontSize: 11.5 }}>Not on the schedule</span>{comments('workout', d, 'Workout')}</div>
            : Object.values(byDate).some(l => l.length) && <span className="cw-rest">Rest Day</span>)}
        </> : <LifestyleCell sessions={ss} log={data.daily[d]} client={client} plan={data.plan} food={data.meals.filter(m => m.logged_on === d)}
          state={logged ? 'done' : d < today && (!start || d >= start) && !(data.assignments[0]?.week_mode === 'paused' || client?.status === 'paused') ? 'missed' : 'planned'} foot={comments('lifestyle', d, 'Daily log')} />}
      </div>
    )
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
        <strong style={{ fontSize: 22, minWidth: 120 }}>{new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</strong>
        <button type="button" aria-label="Previous month" className="btn-ghost" onClick={() => shift(-1)} style={{ padding: 6, display: 'flex' }}><ChevronLeft size={18} /></button>
        <button type="button" aria-label="Next month" className="btn-ghost" onClick={() => shift(1)} style={{ padding: 6, display: 'flex' }}><ChevronRight size={18} /></button>
        <button type="button" className="btn-ghost" onClick={() => setYm(today.slice(0, 7))} style={{ padding: '6px 12px', fontSize: 13.5 }}>Today</button>
        <span style={{ flex: 1 }} />
        <div role="tablist" aria-label="Calendar view" style={{ display: 'flex', background: 'var(--steel)', borderRadius: 8, padding: 3 }}>
          {[['exercise', 'Exercise'], ['lifestyle', 'Lifestyle']].map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setTab(k)}
              style={{ border: 'none', borderRadius: 6, padding: '6px 14px', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', background: tab === k ? 'var(--white)' : 'transparent', color: tab === k ? '#111' : 'var(--muted)' }}>{l}</button>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 14, fontSize: 12, marginBottom: 8 }} className="muted">
{tab === 'exercise' ? <>
        <span><b style={{ color: 'var(--green)' }}>■</b> Trained</span><span><b style={{ color: 'var(--red)' }}>■</b> Missed</span>
        <span><b style={{ color: 'var(--orange)' }}>■</b> Coming up</span><span><b style={{ color: CONDITIONING_COLOR }}>■</b> Conditioning</span>
        </> : <><span><b style={{ color: 'var(--green)' }}>■</b> Logged</span><span><b style={{ color: 'var(--red)' }}>■</b> Nothing logged</span></>}
      </div>

      {data && <EmptyReason data={data} weeks={weeks} byDate={byDate} onJump={d => setYm(d.slice(0, 7))} clientId={clientId} />}

      <div className="cw-cal" data-month={ym}>
        {WEEKDAY_SHORT.map(w => <div key={w} className="dow">{w.toUpperCase()}</div>)}
        {weeks.map(wk => {
          const past = wk[6] < mondayOf(today) && ym === today.slice(0, 7)
          const shut = past && !openWeeks[wk[0]]
          return (
            <Fragment key={wk[0]}>
              {past && <button type="button" className="cw-weekbar" data-week-toggle={wk[0]} aria-expanded={!shut} onClick={() => setOpenWeeks(o => ({ ...o, [wk[0]]: !o[wk[0]] }))}>
                <ChevronRight size={15} style={{ transform: shut ? 'none' : 'rotate(90deg)' }} /> {md(wk[0], { month: 'short', day: 'numeric' })} to {md(wk[6], { month: 'short', day: 'numeric' })}
                {data && <span className="muted">{tab === 'exercise' ? `Trained ${wk.filter(d => loggedDays.has(d)).length} days` : `Logged ${wk.filter(lifeLogged).length} of 7 days`}</span>}
              </button>}
              {!shut && wk.map(dayCell)}
            </Fragment>
          )
        })}
      </div>
      {talk && (
        <div role="dialog" aria-modal="true" aria-label="Comments" onClick={() => setTalk(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 70, display: 'grid', placeItems: 'center', padding: 12 }}>
          <div className="card" onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 480, maxHeight: '85vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <strong style={{ flex: 1, fontSize: 18 }}>{talk.title}<span className="muted" style={{ display: 'block', fontSize: 13.5, fontWeight: 500 }}>{md(talk.date, { weekday: 'long', month: 'short', day: 'numeric' })}</span></strong>
              <button type="button" className="cs-icon" aria-label="Close comments" onClick={() => setTalk(null)}><X size={22} /></button>
            </div>
            <SessionThread me={me} clientId={clientId} recipientId={clientId} kind={talk.kind} refDate={talk.date} title={talk.title} clientName={client?.full_name}
              onPosted={r => { if (r?.row) setData(x => { const k = `${talk.kind}|${talk.date}`; return { ...x, talk: { ...x.talk, [k]: (x.talk[k] || 0) + 1 } } }) }} />
          </div>
        </div>
      )}
      {flash && <div role="status" className="cw-flash">{flash}</div>}
      {assigning && <AssignProgram clientId={clientId} date={assigning} current={data?.assignments?.[0]} onClose={() => setAssigning(null)}
        onDone={name => { setAssigning(null); refresh(); say(`${name} starts ${md(assigning, { weekday: 'short', month: 'short', day: 'numeric' })}.`) }} />}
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

function SessionCard({ s, d, today, exs, loggedEx, missedEx, loggedDay, onCopy, copied, foot, note }) {
  const cond = s.track === 'conditioning'
  const anyLogged = (exs || []).some(x => loggedEx.has(`${x.id}|${d}`)) || (!exs?.length && loggedDay)
  const state = sessionState(d, today, anyLogged)
  const color = cond && state !== 'done' && state !== 'missed' ? CONDITIONING_COLOR : STATE_COLOR[state]
  let g = 0
  return (
    <div className="cw-session" data-session={s.day_label} data-state={state} style={{ borderColor: color }}>
      <strong style={{ color, display: 'flex', alignItems: 'center', gap: 5 }}>
        {cond ? <HeartPulse size={13} /> : <Dumbbell size={13} />} <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{String(s.day_label || '').split('/').map((x, i) => <Fragment key={i}>{i > 0 && <>/<wbr /></>}{x}</Fragment>)}</span>
        {state === 'done' && <Check size={14} strokeWidth={3} />}{state === 'missed' && <X size={14} strokeWidth={3} />}
        {onCopy && <button type="button" onClick={onCopy} aria-label={`Copy ${s.day_label}`} title={copied ? 'Copied: open + on any day and Paste' : 'Copy this session'}
          style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: copied ? 'var(--orange-hot)' : 'var(--muted)', display: 'flex' }}><Copy size={12.5} /></button>}
      </strong>
      {note && <span className="muted" style={{ fontSize: 11.5 }}>{note}</span>}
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
              {mark === 'done' && <span className="cw-mark" style={{ background: 'var(--green)' }}><Check size={11} strokeWidth={4} /></span>}
              {mark === 'missed' && <span className="cw-mark" style={{ background: 'var(--red)' }}><X size={11} strokeWidth={4} /></span>}
            </div>
          )
        })
      })}
      {s.cooldown && <div className="cw-ex"><span><span className="nm">Cooldown</span><span className="rx">{s.cooldown.split('\n')[0].slice(0, 60)}</span></span></div>}
      <span className="muted" style={{ fontSize: 10.5 }}>{s.oneOff ? 'One-off' : `Wk ${s.wk}${s.blockName ? ' · ' + s.blockName : ''}`}{s.movedFrom ? ` · moved from ${md(s.movedFrom, { weekday: 'short' })}` : ''}</span>
      {foot}
    </div>
  )
}

// One day's targets with what they logged. Red outline = a past day with nothing in.
function LifestyleCell({ sessions, log, client, plan, food, state, foot }) {
  const rows = lifestyleRows(client, plan, food, log).filter(([, val, goal]) => val != null || goal)
  const extra = [
    log?.readiness != null && ['Readiness', `${log.readiness}/5`],
    typeof log?.nutrition_hit === 'boolean' && ['Nutrition', log.nutrition_hit ? '✓ on plan' : '✕ off plan'],
  ].filter(Boolean)
  return (
    <div className="cw-session" data-life={state} style={{ borderColor: { done: 'var(--green)', missed: 'var(--red)' }[state] || 'var(--line)' }}>
      <strong>Calories/Macros</strong>
      {sessions.map(s => <span key={s.id} style={{ color: 'var(--teal)', fontWeight: 700 }}>{s.day_label}</span>)}
      {[...rows, ...extra].map(([k, v, goal]) => (
        <div key={k} className="cw-life"><span>{k === 'Carbohydrates' ? 'Carbs' : k}</span><span>{v != null && <b>{v}</b>}{goal && <span className="muted">{v != null ? ' / ' : ''}{goal}</span>}</span></div>
      ))}
      {foot}
    </div>
  )
}

// Assign a program starting on a day (Update 204). Week 1 is that week; nothing
// shows before that day. Replaces whatever program they're on now, and their
// logs stay with them.
function AssignProgram({ clientId, date, current, onClose, onDone }) {
  const [programs, setPrograms] = useState(null)
  const [pick, setPick] = useState('')
  const [q, setQ] = useState('')
  const [state, setState] = useState('')
  useEffect(() => {
    supabase.from('programs').select('id, name, weeks').order('name').then(({ data }) => setPrograms(data || []))
  }, [])
  const currentName = programs?.find(p => p.id === current?.program_id)?.name
  const shown = (programs || []).filter(p => !q.trim() || (p.name || '').toLowerCase().includes(q.trim().toLowerCase()))
  async function save() {
    if (!pick) return
    setState('saving')
    const { data: blocks } = await supabase.from('program_blocks').select('id').eq('program_id', pick).order('position')
    const { error } = await supabase.from('program_assignments').upsert({
      program_id: pick, client_id: clientId, current_week: 1, current_block_id: blocks?.[0]?.id || null,
      week_mode: 'auto', start_date: date, paused_at: null, pauses: [],
    }, { onConflict: 'client_id' })
    if (error) return setState('Couldn’t assign it: ' + error.message)
    onDone(programs.find(p => p.id === pick)?.name || 'Program')
  }
  return (
    <div role="dialog" aria-modal="true" aria-label="Assign program" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 70, display: 'grid', placeItems: 'center', padding: 12 }}>
      <div className="card" onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 480, maxHeight: '85vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <strong style={{ fontSize: 19 }}>Assign program</strong>
        <span className="muted" style={{ fontSize: 13.5 }}>Starts {md(date, { weekday: 'long', month: 'short', day: 'numeric' })} as week 1.{currentName ? <> Replaces <b style={{ color: 'var(--white)' }}>{currentName}</b>; their logs stay.</> : null}</span>
        <input aria-label="Search programs" placeholder="Search programs…" value={q} onChange={e => setQ(e.target.value)} />
        <div role="listbox" aria-label="Programs" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {programs === null && <span className="muted">Loading…</span>}
          {programs && !shown.length && <span className="muted">No programs found.</span>}
          {shown.map(p => (
            <button key={p.id} type="button" role="option" aria-selected={pick === p.id} onClick={() => setPick(p.id)}
              style={{ textAlign: 'left', padding: '9px 12px', borderRadius: 8, cursor: 'pointer', border: `1px solid ${pick === p.id ? 'var(--orange)' : 'var(--line)'}`, background: pick === p.id ? 'rgba(255,85,0,.12)' : 'var(--coal)', color: 'inherit' }}>
              <strong>{p.name}</strong>{p.weeks ? <span className="muted"> · {p.weeks} wk</span> : null}{p.id === current?.program_id ? <span className="muted"> · current</span> : null}
            </button>
          ))}
        </div>
        {state && state !== 'saving' && <span role="alert" style={{ color: 'var(--red)', fontSize: 13 }}>{state}</span>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn" disabled={!pick || state === 'saving'} onClick={save}>{state === 'saving' ? 'Assigning…' : 'Assign'}</button>
        </div>
      </div>
    </div>
  )
}
