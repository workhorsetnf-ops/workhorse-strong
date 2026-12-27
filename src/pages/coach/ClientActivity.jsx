// Activity on a client's page (Update 231): the Dashboard's Activity Feed for
// this one client. Exercises, Lifestyle and Weekly Check-Ins, newest first,
// each with its comments.
import { useEffect, useState } from 'react'
import { Check, MessageSquare } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { fetchAll } from '../../lib/fetchAll'
import { localDateStr, logDate } from '../../lib/weeks'
import { addDays } from '../../lib/dashboard'
import { dateRange, effortOf, loadByDate } from '../../lib/clientRx'
import { lifestyleRows } from '../client/DailyRx'
import SessionThread from '../SessionThread'
import CheckinFeedCard, { needsReply } from './CheckinFeedCard'
import { WorkoutStats } from './WorkoutStats'

export const FEED_TABS = [['exercises', 'Exercises'], ['lifestyle', 'Lifestyle'], ['checkins', 'Weekly Check-Ins']]
const PAGE = 8
const long = ymd => new Date(ymd + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })

export function setsText(sets) {
  return [...sets].sort((a, b) => (a.set_number || 0) - (b.set_number || 0))
    .map(s => s.result_text || (s.weight != null || s.reps != null ? (s.weight ? `${s.weight}×${s.reps ?? '–'}` : `${s.reps ?? '–'} reps`) : '')).filter(Boolean).join(', ')
}

export default function ClientActivity({ client, me, tab, onTab }) {
  const id = client.id
  const [d, setD] = useState(null)
  const [show, setShow] = useState(PAGE)
  const [reload, setReload] = useState(0)
  useEffect(() => { setD(null) }, [id])
  useEffect(() => { setShow(PAGE) }, [id, tab])
  useEffect(() => {
    let gone = false
    const since = addDays(localDateStr(), -60)
    const mine = (t, cols = '*') => supabase.from(t).select(cols).eq('client_id', id)
    Promise.all([
      fetchAll(() => mine('workout_logs', 'id, exercise_id, exercise_name, set_number, weight, reps, result_text, logged_date, logged_at, session_track').gte('logged_at', since + 'T00:00:00').order('logged_at', { ascending: false }).order('id')),
      mine('session_feedback').gte('session_date', since),
      mine('daily_logs').gte('log_date', since),
      fetchAll(() => mine('meal_logs').gte('logged_on', since).order('logged_on').order('id')),
      mine('meal_plans').maybeSingle(),
      mine('checkins').order('submitted_at', { ascending: false }).limit(30),
      mine('session_comments').gte('ref_date', since).order('created_at', { ascending: true }),
    ]).then(([w, fb, dl, ml, mp, ck, cm]) => {
      if (gone) return
      if (w.error || dl.error || ck.error) return setD({ error: (w.error || dl.error || ck.error).message })
      setD({ logs: (w.data || []).filter(l => l.session_track !== 'lifestyle'), feedback: fb.data || [], daily: dl.data || [], meals: ml.data || [], plan: mp.data || null, checkins: ck.data || [], comments: cm.error ? null : cm.data || [] })
    }).catch(e => { if (!gone) setD({ error: e.message }) })
    return () => { gone = true }
  }, [id, reload])

  const thread = (kind, day) => (d.comments === null ? null : d.comments.filter(c => c.kind === kind && c.ref_date === day))
  const items = !d || d.error ? [] : tab === 'exercises' ? [...new Set(d.logs.map(logDate).filter(Boolean))].sort().reverse()
    : tab === 'lifestyle' ? [...new Set([...d.daily.map(r => r.log_date), ...d.meals.map(m => m.logged_on)])].sort().reverse()
      : [...d.checkins].sort((a, b) => needsReply(b) - needsReply(a) || String(b.submitted_at).localeCompare(String(a.submitted_at)))

  return (
    <section aria-label="Activity" style={{ maxWidth: 860 }}>
      <div className="rx-tabs cs-feedtabs" role="tablist" aria-label="Activity">
        {FEED_TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => onTab(k)}>{l}</button>)}
      </div>
      {!d && <p className="muted">Loading…</p>}
      {d?.error && <p role="status">Couldn’t load their activity: {d.error} <button type="button" className="cs-link" onClick={() => setReload(n => n + 1)}>Try again</button></p>}
      {d && !d.error && !items.length && <p className="rx-empty muted">{tab === 'exercises' ? 'No workouts logged in the last 60 days.' : tab === 'lifestyle' ? 'Nothing logged in the last 60 days.' : 'No check-ins yet.'}</p>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {items.slice(0, show).map(it => {
          if (tab === 'checkins') return <CheckinFeedCard key={it.id} c={it} client={client} me={me} onChanged={() => setReload(n => n + 1)} />
          if (tab === 'lifestyle') {
            const daily = d.daily.find(r => r.log_date === it), food = d.meals.filter(m => m.logged_on === it)
            return (
              <Item key={'l' + it} title="Lifestyle" date={it} me={me} client={client} kind="lifestyle" threadTitle="Daily log" thread={thread('lifestyle', it)}>
                {lifestyleRows(client, d.plan, food, daily).filter(r => r[1] != null).map(([label, val, goal]) => (
                  <div key={label} className="cs-line"><span>{label}</span><span><b>{val}</b>{goal && <span className="muted"> / {goal}</span>}</span></div>
                ))}
              </Item>
            )
          }
          const logs = d.logs.filter(l => logDate(l) === it)
          const fb = d.feedback.filter(f => f.session_date === it)
          const by = new Map()
          for (const l of [...logs].reverse()) { const k = l.exercise_id || l.exercise_name; if (!by.has(k)) by.set(k, { name: l.exercise_name || 'Exercise', sets: [] }); by.get(k).sets.push(l) }
          const title = fb.map(f => f.day_label).filter(Boolean).join(' + ') || 'Workout'
          return (
            <Item key={'w' + it} title={title} date={it} me={me} client={client} kind="workout" threadTitle={title} thread={thread('workout', it)}>
              <WorkoutStats clientId={id} date={it} w={{ effort: fb.map(effortOf).filter(Boolean).pop() || null, minutes: fb.reduce((n, f) => n + (Number(f.minutes) || 0), 0) || null, trend: loadByDate(d.logs, dateRange(it, 7)) }} />
              <div style={{ marginTop: 10 }}>
                {[...by.values()].map((x, i) => (
                  <div key={i} className="cs-line" data-logged={x.name}><span><b>{x.name}</b><span className="muted" style={{ display: 'block', fontSize: 13.5 }}>{setsText(x.sets)}</span></span><Check size={18} strokeWidth={3} color="var(--green)" aria-label="done" style={{ flexShrink: 0 }} /></div>
                ))}
              </div>
            </Item>
          )
        })}
      </div>
      {items.length > show && <button type="button" className="btn-ghost" onClick={() => setShow(n => n + PAGE)} style={{ marginTop: 14, width: '100%' }}>Show more</button>}
    </section>
  )
}

function Item({ title, date, me, client, kind, threadTitle, thread, children }) {
  const [open, setOpen] = useState(false)
  const [added, setAdded] = useState(0)
  return (
    <article className="card" data-feed-day={date} style={{ padding: '16px 18px' }}>
      <strong style={{ fontSize: 18, display: 'block', lineHeight: 1.2 }}>{title}</strong>
      <span className="muted" style={{ fontSize: 13.5 }}>{long(date)}</span>
      <div style={{ marginTop: 8 }}>{children}</div>
      <button type="button" className="cs-comments" aria-expanded={open} onClick={() => setOpen(v => !v)}><MessageSquare size={15} /> Comments{(thread?.length || 0) + added > 0 && ` (${(thread?.length || 0) + added})`}</button>
      <div hidden={!open} style={{ marginTop: 10 }}>{open && <SessionThread me={me} clientId={client.id} recipientId={client.id} kind={kind} refDate={date} title={threadTitle} clientName={client.full_name} onPosted={r => { if (r?.row) setAdded(n => n + 1) }} />}</div>
    </article>
  )
}
