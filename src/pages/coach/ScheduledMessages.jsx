// Coach: Scheduled messages (Update 219). Write it once, pick who and when,
// once or repeating. Sent by api/scheduled-messages.js, which uses the same
// rules (src/lib/scheduled.js) as the "next send" and "goes to" shown here.
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { CalendarClock, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { localDateIn } from '../../lib/agenda'
import { REPEATS, AUDIENCES, DAYS, STEP_MIN, audienceLabel, fillName, fmtWhen, nextRun, problemWith, recipientsFor } from '../../lib/scheduled'
import VoiceRecorder from '../../lib/VoiceRecorder'
import RecipientPicker from './RecipientPicker'

const label = { fontSize: 13, fontWeight: 800, display: 'block', marginBottom: 5 }
const pad = n => String(n).padStart(2, '0')
const TIMES = Array.from({ length: (24 * 60) / STEP_MIN }, (_, i) => `${pad(Math.floor(i * STEP_MIN / 60))}:${pad((i * STEP_MIN) % 60)}`)
const timeLabel = t => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}` }
const blank = (tz, from = {}) => ({
  body: from.body || '', msg_type: 'text', audio_path: null, file_path: null, file_name: null,
  audience: 'picked', client_ids: from.to || [], checkin_day: null, send_date: localDateIn(tz, new Date(Date.now() + 864e5)), send_time: '09:00',
  timezone: tz, repeat: 'none', end_date: null,
})

export default function ScheduledMessages() {
  const { inboxId } = useAuth()
  const location = useLocation(), navigate = useNavigate()
  const [rows, setRows] = useState(null)
  const [missing, setMissing] = useState(false)
  const [clients, setClients] = useState([])
  const [templates, setTemplates] = useState([])
  const [tz, setTz] = useState('America/New_York')
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  async function load() {
    const { data, error } = await supabase.from('scheduled_messages').select('*').order('next_at')
    if (error) { setMissing(true); setRows([]); return }
    setRows(data || [])
  }
  useEffect(() => {
    load()
    supabase.from('profiles').select('*').eq('role', 'client').order('full_name').then(({ data }) => setClients(data || []))
    supabase.from('message_templates').select('*').order('created_at').then(({ data }) => setTemplates(data || []))
    supabase.from('coach_call_settings').select('timezone').eq('id', 1).maybeSingle().then(({ data }) => {
      const zone = data?.timezone || 'America/New_York'
      setTz(zone)
      // arrived from a chat or a broadcast with the message already typed
      if (location.state?.schedule) { setForm(blank(zone, location.state.schedule)); navigate(location.pathname, { replace: true, state: null }) }
    })
  }, [])

  const set = patch => setForm(f => ({ ...f, ...patch }))
  const problem = form ? problemWith(form, clients) : null
  const people = form ? recipientsFor(form, clients) : []
  const next = form ? nextRun(form) : null

  async function attach(file) {
    if (!file) return
    setBusy(true)
    const path = `${inboxId}/${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from('message-files').upload(path, file)
    setBusy(false)
    if (error) return alert('Could not attach file: ' + error.message)
    set({ msg_type: 'file', file_path: path, file_name: file.name, audio_path: null })
  }

  async function save() {
    const p = problemWith(form, clients)
    if (p) { setNote(p); return }
    setBusy(true)
    const { id, last_at, last_count, last_note, created_at, ...f } = form
    const row = {
      ...f, body: f.msg_type === 'audio' ? '🎙 Voice note' : f.msg_type === 'file' ? `📎 ${f.file_name}` : f.body.trim(),
      client_ids: f.audience === 'picked' ? f.client_ids : [], checkin_day: f.audience === 'checkin_day' ? Number(f.checkin_day) : null,
      end_date: f.repeat === 'none' ? null : f.end_date || null,
      status: 'scheduled', next_at: nextRun(f).toISOString(), updated_at: new Date().toISOString(),
    }
    const { error } = id ? await supabase.from('scheduled_messages').update(row).eq('id', id) : await supabase.from('scheduled_messages').insert(row)
    setBusy(false)
    if (error) { setNote('Could not save: ' + error.message); return }
    setForm(null); setNote(`Scheduled for ${fmtWhen(row.next_at, row.timezone)}.`); load()
  }
  async function change(s, patch) {
    const { error } = await supabase.from('scheduled_messages').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', s.id)
    if (error) alert('Could not update it: ' + error.message)
    load()
  }
  function resume(s) {
    const at = nextRun(s)
    if (!at) { setNote('Its time has passed. Edit it to pick a new one.'); return }
    setNote(''); change(s, { status: 'scheduled', next_at: at.toISOString() })
  }
  async function remove(s) {
    if (!window.confirm(s.status === 'done' ? 'Remove this from the list? Messages already sent stay in your chats.' : 'Delete this scheduled message? It won’t be sent.')) return
    const { error } = await supabase.from('scheduled_messages').delete().eq('id', s.id)
    if (error) alert('Could not delete it: ' + error.message)
    load()
  }

  if (rows === null) return <div className="muted">Loading…</div>
  if (missing) return <div className="card">Run <code>migration_update219_scheduled_messages.sql</code> in the Supabase SQL Editor first, then reload.</div>

  // the job runs every 5 minutes: anything still waiting well past its time means it isn't running
  const stuck = rows.some(r => r.status === 'scheduled' && Date.now() - new Date(r.next_at) > 20 * 60000)
  const upcoming = rows.filter(r => r.status !== 'done')
  const done = rows.filter(r => r.status === 'done').sort((a, b) => String(b.last_at).localeCompare(String(a.last_at))).slice(0, 30)

  const card = s => (
    <div key={s.id} className="card" data-schedule={s.id} style={{ display: 'flex', flexDirection: 'column', gap: 6, borderLeft: `3px solid ${s.status === 'scheduled' ? 'var(--orange)' : 'var(--line)'}` }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 15 }}>{s.status === 'done' ? `Sent ${fmtWhen(s.last_at, s.timezone)}` : s.status === 'paused' ? 'Paused' : fmtWhen(s.next_at, s.timezone)}</strong>
        {s.repeat !== 'none' && <span className="muted" style={{ fontSize: 13 }}>· {REPEATS.find(([k]) => k === s.repeat)[1].toLowerCase()}{s.end_date ? ` until ${s.end_date}` : ''}</span>}
        <span className="muted" style={{ fontSize: 13 }}>· {audienceLabel(s, clients)}{s.status !== 'done' && s.audience !== 'picked' ? ` (${recipientsFor(s, clients).length} right now)` : ''}</span>
      </div>
      <div style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{s.body}</div>
      {s.last_at && <div className="muted" style={{ fontSize: 12.5 }}>{s.status === 'done' ? '' : `Last sent ${fmtWhen(s.last_at, s.timezone)}. `}{s.last_count > 0 && `Went to ${s.last_count} client${s.last_count === 1 ? '' : 's'}. `}{s.last_note && <span style={{ color: 'var(--orange-hot)' }}>{s.last_note}</span>}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        <button className="btn-ghost" style={{ padding: '6px 10px', fontSize: 12.5 }} onClick={() => { setNote(''); setForm({ ...s, send_time: String(s.send_time).slice(0, 5) }) }}><Pencil size={13} /> {s.status === 'done' ? 'Send again' : 'Edit'}</button>
        {s.status === 'scheduled' && <button className="btn-ghost" style={{ padding: '6px 10px', fontSize: 12.5 }} onClick={() => change(s, { status: 'paused' })}><Pause size={13} /> Pause</button>}
        {s.status === 'paused' && <button className="btn-ghost" style={{ padding: '6px 10px', fontSize: 12.5 }} onClick={() => resume(s)}><Play size={13} /> Resume</button>}
        <button className="btn-ghost" aria-label="Delete" style={{ padding: '6px 10px', fontSize: 12.5 }} onClick={() => remove(s)}><Trash2 size={13} /></button>
      </div>
    </div>
  )

  return (
    <div style={{ maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <h1 style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1 }}><CalendarClock size={26} /> Scheduled messages</h1>
        {!form && <button className="btn" onClick={() => { setNote(''); setForm(blank(tz)) }}><Plus size={15} /> New</button>}
      </div>
      {note && <div role="status" className="card" style={{ padding: '9px 13px', fontSize: 14 }}>{note}</div>}

      {stuck && <div role="alert" className="card" style={{ padding: '9px 13px', fontSize: 14, borderLeft: '3px solid var(--red)' }}>A message is past its time and hasn’t gone out. The sending job may not be running: check Cron Jobs in Vercel.</div>}

      {form && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <span style={label}>Message</span>
            {form.msg_type === 'text' ? <>
              <textarea aria-label="Message" rows={4} placeholder="Yo {name}, …" value={form.body} onChange={e => set({ body: e.target.value })} style={{ width: '100%' }} />
              <div className="muted" style={{ fontSize: 12.5, margin: '4px 0 8px' }}>{'{name}'} becomes each client’s first name.</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {templates.length > 0 && <select aria-label="Use a quick reply" value="" onChange={e => { const t = templates.find(x => String(x.id) === e.target.value); if (t) set({ body: form.body ? form.body + ' ' + t.body : t.body }) }} style={{ width: 'auto', fontSize: 13 }}>
                  <option value="">Use a quick reply…</option>
                  {templates.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>}
                {!form.body.trim() && <>
                  <label className="btn-ghost" style={{ padding: '8px 12px', cursor: 'pointer', fontSize: 13 }}>📎 Send a file instead<input type="file" style={{ display: 'none' }} disabled={busy} onChange={e => attach(e.target.files[0])} /></label>
                  <VoiceRecorder userId={inboxId} onSent={path => set({ msg_type: 'audio', audio_path: path, file_path: null, file_name: null })} />
                </>}
              </div>
            </> : (
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <strong>{form.msg_type === 'audio' ? '🎙 Voice note' : `📎 ${form.file_name}`}</strong>
                <button className="btn-ghost" style={{ padding: '5px 10px', fontSize: 12.5 }} onClick={() => set({ msg_type: 'text', audio_path: null, file_path: null, file_name: null, body: '' })}>Remove</button>
              </div>
            )}
          </div>

          <div>
            <span style={label}>Who gets it</span>
            <select aria-label="Who gets it" value={form.audience} onChange={e => set({ audience: e.target.value, checkin_day: e.target.value === 'checkin_day' ? form.checkin_day ?? 0 : form.checkin_day })}>
              {AUDIENCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            {form.audience === 'checkin_day' && <select aria-label="Check-in day" value={form.checkin_day ?? 0} onChange={e => set({ checkin_day: Number(e.target.value) })} style={{ marginTop: 8 }}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>}
            {form.audience === 'picked'
              ? <div style={{ marginTop: 8 }}><RecipientPicker clients={clients} selected={new Set(form.client_ids)} onChange={v => set({ client_ids: [...v] })} /></div>
              : <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>{people.length} right now{people.length ? `: ${people.slice(0, 8).map(c => c.full_name).join(', ')}${people.length > 8 ? '…' : ''}` : ''}. Checked again when it sends, so new clients are included and paused ones are skipped.</div>}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            <label><span style={label}>{form.repeat === 'none' ? 'Date' : 'First send'}</span><input type="date" value={form.send_date} onChange={e => set({ send_date: e.target.value })} /></label>
            <label><span style={label}>Time</span><select value={form.send_time} onChange={e => set({ send_time: e.target.value })}>{TIMES.map(t => <option key={t} value={t}>{timeLabel(t)}</option>)}</select></label>
            <label><span style={label}>Repeat</span><select value={form.repeat} onChange={e => set({ repeat: e.target.value })}>{REPEATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            {form.repeat !== 'none' && <label><span style={label}>Stop after (optional)</span><input type="date" value={form.end_date || ''} min={form.send_date} onChange={e => set({ end_date: e.target.value || null })} /></label>}
          </div>

          <div style={{ fontSize: 14, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
            {problem ? <span className="muted">{problem}</span> : <>
              <strong>{form.repeat === 'none' ? 'Sends' : 'Next send'} {fmtWhen(next, form.timezone)}</strong> to {people.length} client{people.length === 1 ? '' : 's'}.
              {form.msg_type === 'text' && people[0] && <div className="muted" style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{people[0].full_name} will see: “{fillName(form.body.trim(), people[0].full_name)}”</div>}
            </>}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" disabled={busy || !!problem} onClick={save}>{busy ? 'Saving…' : 'Schedule it'}</button>
            <button className="btn-ghost" onClick={() => { setForm(null); setNote('') }}>Cancel</button>
          </div>
        </div>
      )}

      {!form && upcoming.length === 0 && <div className="card muted">Nothing scheduled. Tap New to write one now and have it go out later.</div>}
      {!form && upcoming.map(card)}
      {!form && done.length > 0 && <><h2 style={{ fontSize: 18, marginTop: 8 }}>Sent</h2>{done.map(card)}</>}
    </div>
  )
}
