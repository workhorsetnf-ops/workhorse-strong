// Dashboard "My Tasks" (Update 225): today's booked calls and tasks in one
// time-ordered list, split into In Progress and Completed. Open on a computer,
// folded on a phone (and it remembers); folded, your next call still shows so it can't be missed.
// Calls get a Join button, tasks with a link get Open. Tasks can have a time
// and a reminder; /api/push-agenda sends those and the call reminders.
import { useEffect, useState } from 'react'
import { CheckSquare, Square, Plus, Repeat, Trash2, Pencil, Video, ExternalLink, Bell, ChevronDown } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { localDateStr } from '../../lib/weeks'
import { buildAgenda, callPhase, fmtTime, fmtTaskTime, localDateIn, loadDone, startsInText, TASK_REMIND_OPTIONS } from '../../lib/agenda'

const BLANK = { title: '', recurring: false, due_date: '', due_time: '', link: '', remind_minutes: 10 }

// Accept "zoom.us/j/123" as well as a full URL.
export function cleanLink(s) {
  const v = String(s || '').trim()
  if (!v) return ''
  return /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`
}

const remindLabel = m => m === 0 ? 'At the start time' : `${m} min before`

export default function TodayAgenda() {
  const [tz, setTz] = useState('America/New_York')
  const [tasks, setTasks] = useState([])
  const [doneIds, setDoneIds] = useState(new Map())   // task id -> day ticked
  const [bookings, setBookings] = useState([])
  const [tab, setTab] = useState('open')        // open | done
  const [open, setOpen] = useState(() => {
    let saved = null
    try { saved = localStorage.getItem('ws-my-tasks-open') } catch { /* not remembered */ }
    return saved ? saved === '1' : !!window.matchMedia?.('(min-width: 1101px)').matches
  })
  const fold = v => { setOpen(v); try { localStorage.setItem('ws-my-tasks-open', v ? '1' : '0') } catch { /* not remembered */ } }
  const [form, setForm] = useState(null)        // null | { ...fields, id? }
  const [now, setNow] = useState(() => new Date())
  const todayStr = localDateStr()

  async function load() {
    const from = new Date(Date.now() - 30 * 3600000).toISOString()
    const to = new Date(Date.now() + 30 * 3600000).toISOString()
    const [{ data: cfg }, { data: t }, { data: b }] = await Promise.all([
      supabase.from('coach_call_settings').select('timezone').eq('id', 1).maybeSingle(),
      supabase.from('coach_tasks').select('*').order('created_at'),
      supabase.from('bookings').select('*, profiles(full_name), call_types(name)')
        .neq('status', 'cancelled').gte('starts_at', from).lte('starts_at', to).order('starts_at'),
    ])
    const zone = cfg?.timezone || 'America/New_York'
    setTz(zone)
    setTasks(t || [])
    setDoneIds(await loadDone(supabase, t || [], todayStr))
    const today = localDateIn(zone)
    setBookings((b || []).filter(x => localDateIn(zone, new Date(x.starts_at)) === today))
  }

  useEffect(() => { load() }, [])
  // Keep "Join now" and "starts in" current without a reload.
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(i) }, [])

  async function save() {
    if (!form.title.trim()) return
    const row = {
      title: form.title.trim(), recurring: form.recurring,
      due_date: form.recurring ? null : (form.due_date || null),
      due_time: form.due_time || null,
      link: cleanLink(form.link),
      remind_minutes: form.due_time && form.remind_minutes !== '' ? Number(form.remind_minutes) : null,
    }
    const { error } = form.id
      ? await supabase.from('coach_tasks').update(row).eq('id', form.id)
      : await supabase.from('coach_tasks').insert(row)
    if (error) { alert('Could not save that task: ' + error.message); return }
    setForm(null)
    load()
  }

  async function toggle(task) {
    if (doneIds.has(task.id)) await supabase.from('coach_task_completions').delete().eq('task_id', task.id).eq('completed_date', doneIds.get(task.id))
    else await supabase.from('coach_task_completions').insert({ task_id: task.id, completed_date: todayStr })
    load()
  }

  async function remove(id) {
    await supabase.from('coach_tasks').delete().eq('id', id)
    if (form?.id === id) setForm(null)
    load()
  }

  function edit(t) {
    setForm({
      id: t.id, title: t.title, recurring: t.recurring, due_date: t.due_date || '',
      due_time: t.due_time ? t.due_time.slice(0, 5) : '', link: t.link || '',
      remind_minutes: t.remind_minutes ?? '',
    })
  }

  const { timed, untimed } = buildAgenda({ bookings, tasks, doneIds, today: todayStr, tz })
  // Show the zone on call times only when this device is somewhere else
  // (e.g. on the road for a show) so 1:00 PM isn't misread.
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone
  const showZone = browserTz && browserTz !== tz
  const nextId = timed.find(i => !i.done && (i.kind === 'call' ? callPhase(i.booking, now) !== 'over' : i.at > now))?.id
  const isOver = i => i.done || (i.kind === 'call' && callPhase(i.booking, now) === 'over')
  // finished one-time tasks drop off the Completed tab after a week
  const weekAgo = localDateStr(new Date(now.getTime() - 7 * 86400000))
  const all = [...timed, ...untimed].filter(i => !(i.kind === 'task' && i.done && doneIds.get(i.id) < weekAgo))
  const todo = all.filter(i => !isOver(i)), done = all.filter(isOver)
  const list = tab === 'done' ? done : todo
  const folded = tab === 'open' ? todo.filter(i => i.kind === 'call').slice(0, 1) : []
  const rows = open ? list : folded

  return (
    <section className="rx-tasks" aria-label="My Tasks">
      <div className="rx-tasks-head">
        <h2>My Tasks</h2>
        <div className="rx-seg" role="tablist" aria-label="Tasks">
          <button role="tab" aria-selected={tab === 'open'} onClick={() => { setTab('open'); fold(true) }}>In Progress <b>{todo.length}</b></button>
          <button role="tab" aria-selected={tab === 'done'} onClick={() => { setTab('done'); fold(true) }}>Completed</button>
        </div>
        <button className="rx-fold" aria-expanded={open} aria-label={open ? 'Hide tasks' : 'Show tasks'} onClick={() => fold(!open)}><ChevronDown size={20} /></button>
        <button className="btn rx-add" onClick={() => setForm(f => f ? null : { ...BLANK })}><Plus size={15} /> Add task</button>
      </div>

      {form && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12, background: 'var(--steel)', borderRadius: 8, padding: 10 }}>
          <input autoFocus placeholder="e.g. Sales call with Mike, or Review Jake's check-in" value={form.title}
            onChange={e => setForm({ ...form, title: e.target.value })} onKeyDown={e => e.key === 'Enter' && save()} />
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={form.recurring} onChange={e => setForm({ ...form, recurring: e.target.checked })} style={{ width: 'auto' }} />
              Repeats every day
            </label>
            {!form.recurring && (
              <input type="date" aria-label="Date" value={form.due_date} onChange={e => setForm({ ...form, due_date: e.target.value })} style={{ width: 'auto' }} />
            )}
            <input type="time" aria-label="Time" value={form.due_time} onChange={e => setForm({ ...form, due_time: e.target.value })} style={{ width: 'auto' }} />
          </div>
          <input placeholder="Link (optional): Zoom, Meet, a doc…" value={form.link} onChange={e => setForm({ ...form, link: e.target.value })} inputMode="url" />
          {form.due_time ? (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <Bell size={14} /> Remind me
              <select value={form.remind_minutes} onChange={e => setForm({ ...form, remind_minutes: e.target.value })} style={{ width: 'auto' }}>
                {TASK_REMIND_OPTIONS.map(m => <option key={m} value={m}>{remindLabel(m)}</option>)}
                <option value="">No reminder</option>
              </select>
            </label>
          ) : (
            <span className="muted" style={{ fontSize: 12 }}>Add a time to get a phone reminder.</span>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" style={{ padding: '8px 16px', fontSize: 12 }} onClick={save}>{form.id ? 'Save' : 'Add task'}</button>
            <button className="btn-ghost" style={{ padding: '8px 16px', fontSize: 12 }} onClick={() => setForm(null)}>Cancel</button>
          </div>
        </div>
      )}

      {(rows.length > 0 || open) && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '12px 16px' }}>
          {rows.length === 0 && <p className="muted" style={{ fontSize: 14 }}>{tab === 'done' ? 'Nothing finished yet.' : 'All clear. Add a task and it shows up here.'}</p>}
          {rows.map(i => i.kind === 'call'
            ? <CallRow key={'c' + i.id} item={i} now={now} tz={tz} showZone={showZone} next={i.id === nextId} />
            : <TaskRow key={'t' + i.id} item={i} now={now} next={i.id === nextId} onToggle={toggle} onEdit={edit} onDelete={remove} />)}
        </div>
      )}
    </section>
  )
}

const timeCol = { width: 66, flexShrink: 0, fontSize: 13, fontWeight: 700 }

function CallRow({ item, now, tz, showZone, next }) {
  const phase = callPhase(item.booking, now)
  const over = phase === 'over' || phase === 'done'
  const hot = phase === 'soon' || phase === 'live'
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', margin: '0 -8px', borderRadius: 8,
      opacity: over ? 0.5 : 1, background: hot ? 'rgba(255,85,0,.12)' : next ? 'var(--steel)' : 'transparent' }}>
      <span style={timeCol}>{fmtTime(item.at, tz, showZone)}</span>
      <Video size={16} color="var(--orange)" style={{ flexShrink: 0 }} />
      <span style={{ flex: 1, minWidth: 0, fontSize: 14 }}>
        <strong>{item.title}</strong> <span className="muted">· {item.who}</span>
        {(hot || next) && !over && (
          <span style={{ display: 'block', fontSize: 12, color: phase === 'live' ? 'var(--green)' : 'var(--orange)' }}>
            {phase === 'live' ? 'Happening now' : startsInText(item.at, now)}
          </span>
        )}
      </span>
      {item.link && !over && (
        <a className={hot ? 'btn' : 'btn-ghost'} href={item.link} target="_blank" rel="noreferrer"
          style={{ padding: '6px 12px', fontSize: 12, textDecoration: 'none', whiteSpace: 'nowrap' }}>
          {phase === 'live' ? 'Join now' : 'Join'}
        </a>
      )}
      {over && <span className="muted" style={{ fontSize: 11 }}>{phase === 'done' ? 'Done' : 'Ended'}</span>}
    </div>
  )
}

function TaskRow({ item, now, next, onToggle, onEdit, onDelete }) {
  const t = item.task
  const soon = item.at && !item.done && item.at > now && item.at - now <= 15 * 60000
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: item.at ? '6px 8px' : 0, margin: item.at ? '0 -8px' : 0, borderRadius: 8,
      opacity: item.done ? 0.5 : 1, background: soon ? 'rgba(255,85,0,.12)' : next ? 'var(--steel)' : 'transparent' }}>
      {item.at && <span style={timeCol}>{fmtTaskTime(t.due_time)}</span>}
      <button onClick={() => onToggle(t)} aria-label={item.done ? 'Mark not done' : 'Mark done'}
        style={{ background: 'none', display: 'flex', color: item.done ? 'var(--green)' : 'var(--muted)', flexShrink: 0 }}>
        {item.done ? <CheckSquare size={17} /> : <Square size={17} />}
      </button>
      <span style={{ fontSize: 14, flex: 1, minWidth: 0, textDecoration: item.done ? 'line-through' : 'none' }}>
        {t.title}
        {item.overdue && !item.done && <span style={{ marginLeft: 6, fontSize: 10.5, fontWeight: 700, color: 'var(--red)' }}>OVERDUE</span>}
        {soon && <span style={{ display: 'block', fontSize: 12, color: 'var(--orange)' }}>{startsInText(item.at, now)}</span>}
      </span>
      {item.link && !item.done && (
        <a className={soon ? 'btn' : 'btn-ghost'} href={item.link} target="_blank" rel="noreferrer" title={item.link}
          style={{ padding: '5px 10px', fontSize: 12, textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 4 }}>
          <ExternalLink size={12} /> Open
        </a>
      )}
      {t.due_time && t.remind_minutes !== null && t.remind_minutes !== undefined && <Bell size={13} className="muted" title={`Reminder ${remindLabel(t.remind_minutes)}`} />}
      {t.recurring && <Repeat size={13} className="muted" title="Repeats daily" />}
      <button onClick={() => onEdit(t)} aria-label="Edit" style={{ background: 'none', color: 'var(--muted)' }}><Pencil size={13} /></button>
      <button onClick={() => onDelete(t.id)} aria-label="Delete" style={{ background: 'none', color: 'var(--muted)' }}><Trash2 size={14} /></button>
    </div>
  )
}
