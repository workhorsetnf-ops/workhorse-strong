// The slide-out panels on the coach's client workspace (Update 195).
// Each one works on a single client and saves as it goes.
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { MessageCircle, LineChart, ClipboardCheck, StickyNote, ListChecks, Gauge, Target, CalendarClock, Dumbbell, UserCog, Check, Trash2, Pencil, ExternalLink, Plus, ChevronDown, CheckCircle2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { answerText } from '../../lib/checkinForms'
import ReplyMedia from '../../lib/ReplyMedia'
import ReplyRecorder from '../../lib/ReplyRecorder'
import { asList, isMediaLabel, sendReplyMedia } from '../../lib/checkinMedia'
import { notifyEvent } from '../../lib/push'
import { coachBadgesChanged } from '../../lib/coachBadges'
import { useAuth } from '../../context/AuthContext'
import { localDateStr } from '../../lib/weeks'
import { EQUIPMENT, toggleEquipment } from '../../lib/clientRx'
import { GOAL_OPTIONS, toggleGoal } from '../../lib/workspace'
import { CHECKIN_FREQS, checkinSlots, freqLabel } from '../../lib/dashboard'
import { complianceStart, onPause } from '../../lib/compliance'
import { toNum } from '../../lib/num'
import ClientTrends from '../client/ClientTrends'
import { TrainingSchedule } from './CoachClientDay'
import { useConsults, ConsultForm, ConsultCard, ConsultTemplates, hasDraft } from './Consultations'
import MetricTests from '../MetricTests'

export const PANELS = [
  { id: 'chat', label: 'Chat', Icon: MessageCircle, color: 'var(--blue)', key: 'C' },
  { id: 'trends', label: 'Trends', Icon: LineChart, color: 'var(--purple)', key: 'T' },
  { id: 'checkins', label: 'Check-ins & Consultations', short: 'Check-ins', Icon: ClipboardCheck, color: 'var(--teal)', key: 'K' },
  { id: 'notes', label: 'Notes & Documents', short: 'Notes', Icon: StickyNote, color: 'var(--gold)', key: 'N' },
  { id: 'assess', label: 'Assessments', Icon: ListChecks, color: 'var(--pink)', key: 'A' },
  { id: 'metrics', label: 'Metrics', Icon: Gauge, color: 'var(--blue)', key: 'M' },
  { id: 'goals', label: 'Goals', Icon: Target, color: 'var(--green)', key: 'G' },
  { id: 'schedule', label: 'Training Schedule', short: 'Schedule', Icon: CalendarClock, color: 'var(--orange-hot)', key: 'S' },
  { id: 'equipment', label: 'Equipment', Icon: Dumbbell, color: 'var(--purple)', key: 'E' },
  { id: 'profile', label: 'Profile', Icon: UserCog, color: 'var(--teal)', key: 'P' },
]

export function Panel({ id, client, onClientChange }) {
  const P = { chat: ChatPanel, trends: TrendsPanel, checkins: CheckinsPanel, notes: NotesPanel, assess: AssessPanel, metrics: MetricsPanel,
    goals: GoalsPanel, schedule: SchedulePanel, equipment: EquipmentPanel, profile: ProfilePanel }[id]
  return P ? <P client={client} onClientChange={onClientChange} /> : null
}

// ---------------------------------------------------------------- shared bits
const fmtD = (v, o = { month: 'short', day: 'numeric', year: 'numeric' }) => (v ? new Date(String(v).length <= 10 ? v + 'T00:00:00' : v).toLocaleDateString(undefined, o) : '')
const box = { background: 'var(--coal)', border: '1px solid var(--line)', borderRadius: 10, padding: 12 }
const Btn = ({ children, ...p }) => <button type="button" className="btn" style={{ background: 'var(--blue)', color: '#04121c', width: '100%', padding: '10px 12px', fontWeight: 800 }} {...p}>{children}</button>
const Tabs = ({ tabs, value, onChange }) => (
  <div className="cw-tabs" role="tablist">
    {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => onChange(k)}>{l}</button>)}
  </div>
)
const Status = ({ msg }) => (msg ? <p role="status" style={{ fontSize: 12.5, marginTop: 6, color: /^(Saved|Sent|Added|Deleted)/.test(msg) ? 'var(--green)' : msg === 'Saving…' ? 'var(--muted)' : 'var(--red)' }}>{msg}</p> : null)
const needsMigration = e => /does not exist|schema cache|column .* of relation|relation .* does not exist/i.test(e?.message || '')
const migrationMsg = 'Run migration_update195_client_workspace.sql in Supabase to switch this on.'

// ---------------------------------------------------------------- chat
function ChatPanel({ client }) {
  const { inboxId } = useAuth() || {}
  const [msgs, setMsgs] = useState(null)
  const [text, setText] = useState('')
  const end = useRef(null)
  const me = inboxId
  async function load() {
    if (!me) return
    const { data } = await supabase.from('messages').select('*')
      .or(`and(sender_id.eq.${me},recipient_id.eq.${client.id}),and(sender_id.eq.${client.id},recipient_id.eq.${me})`)
      .order('created_at', { ascending: false }).limit(80)
    setMsgs((data || []).reverse())
    await supabase.from('messages').update({ read_at: new Date().toISOString() }).eq('sender_id', client.id).eq('recipient_id', me).is('read_at', null)
  }
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t) }, [client.id, me])
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }) }, [msgs?.length])
  async function send() {
    const body = text.trim()
    if (!body) return
    setText('')
    const { error } = await supabase.from('messages').insert({ sender_id: me, recipient_id: client.id, body })
    if (error) { setText(body); return alert('Could not send: ' + error.message) }
    notifyEvent('message', { to: client.id })
    load()
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <Link to={`/coach/messages?client=${client.id}`} className="muted" style={{ fontSize: 12.5, display: 'inline-flex', gap: 4, alignItems: 'center' }}>Voice notes, files & groups in Messages <ExternalLink size={12} /></Link>
      <div style={{ ...box, display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '62vh', overflowY: 'auto' }}>
        {msgs === null ? <span className="muted">Loading…</span> : !msgs.length ? <span className="muted">No messages yet.</span> : msgs.map(m => {
          const mine = m.sender_id === me
          return (
            <div key={m.id} data-msg style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '85%', background: mine ? 'var(--blue)' : 'var(--steel)', color: mine ? '#04121c' : 'inherit', borderRadius: 12, padding: '7px 11px', fontSize: 14 }}>
              <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
              <div style={{ fontSize: 10.5, opacity: 0.7, marginTop: 2 }}>{new Date(m.created_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
            </div>
          )
        })}
        <span ref={end} />
      </div>
      <textarea rows={3} placeholder={`Message ${client.full_name?.split(' ')[0] || 'client'}…`} value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} />
      <Btn onClick={send} disabled={!text.trim()}>Send</Btn>
    </div>
  )
}

// ---------------------------------------------------------------- trends
function TrendsPanel({ client }) { return <ClientTrends client={client} asCoach /> }

// ---------------------------------------------------------------- check-ins & consultations
// Two tabs (Update 226). Check-ins: what's being sent and when, then every
// due date with a tick if it came in. Consultations: your notes from calls.
function CheckinsPanel({ client, onClientChange }) {
  const [tab, setTab] = useState('checkins')
  return (
    <div>
      <Tabs tabs={[['checkins', 'Check-ins'], ['consults', 'Consultations']]} value={tab} onChange={setTab} />
      {tab === 'checkins' ? <Checkins client={client} onClientChange={onClientChange} /> : <Consults client={client} />}
    </div>
  )
}

function Consults({ client }) {
  const [form, setForm] = useState(null)      // null | {} new | a saved consultation being edited
  const cs = useConsults(client.id)
  if (!cs.list) return <span className="muted">Loading…</span>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {form
        ? <ConsultForm key={form.id || 'new'} client={client} templates={cs.templates} initial={form.id ? form : null} first={!cs.list.length} onDone={saved => { setForm(null); if (saved) cs.reload() }} />
        : <Btn onClick={() => setForm({})}>{hasDraft(client.id) ? 'Continue unsaved consultation' : 'Add consultation'}</Btn>}
      <Status msg={cs.msg} />
      {cs.list.filter(c => c.id !== form?.id).map(c => <ConsultCard key={c.id} c={c} onEdit={() => setForm(c)} onDeleted={cs.reload} />)}
      {!cs.list.length && !form && !cs.msg && <p className="muted" style={{ fontSize: 13.5 }}>No consultations yet.</p>}
      <ConsultTemplates templates={cs.templates} onChange={cs.reload} />
    </div>
  )
}

function Checkins({ client, onClientChange }) {
  const [rows, setRows] = useState(null)
  const [paused, setPaused] = useState(false)
  const [open, setOpen] = useState(null)
  useEffect(() => {
    Promise.all([
      supabase.from('checkins').select('*').eq('client_id', client.id).order('submitted_at', { ascending: false }).limit(30),
      supabase.from('program_assignments').select('client_id, week_mode').eq('client_id', client.id),
    ]).then(([c, a]) => { setPaused(onPause(client, a.data || [])); setRows(c.data || []) })
  }, [client.id, client.status])
  const today = localDateStr()
  const slots = rows && checkinSlots(rows.map(row => ({ ymd: localDateStr(new Date(row.submitted_at)), row })), {
    checkinDay: client.checkin_day, frequency: client.checkin_frequency, startDate: client.start_date, from: complianceStart(client), today, paused }).slice(0, 30)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <CheckinSchedule client={client} paused={paused} onSaved={onClientChange} />
      {slots === null ? <span className="muted">Loading…</span> : !slots.length ? <p className="muted">No check-ins yet.</p> : slots.map(s => (s.row
        ? <CheckinRow key={s.row.id} c={s.row} due={s.due} open={open === s.row.id} onOpen={() => setOpen(o => (o === s.row.id ? null : s.row.id))}
            onChange={patch => setRows(l => l.map(x => (x.id === s.row.id ? { ...x, ...patch } : x)))} />
        : <div key={s.due} data-item="missed" style={{ ...box, display: 'flex', gap: 10, alignItems: 'center' }}>
            <span style={{ width: 20 }} /><strong style={{ flex: 1, fontWeight: 600 }}>{fmtD(s.due)}</strong>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: s.due === today ? 'var(--gold)' : 'var(--red)' }}>{s.due === today ? 'Due today' : 'Not sent'}</span>
          </div>))}
      <Link to="/coach/checkins" className="muted" style={{ fontSize: 12.5 }}>Everyone's check-ins →</Link>
    </div>
  )
}

// Which day, which questions, how often
const Q_CHIP = { scale: '1-10', number: '123', text: 'Text', choice: 'Pick', body_prev: 'Auto', body_now: 'Auto' }
function CheckinSchedule({ client, paused, onSaved }) {
  const [forms, setForms] = useState(null)
  const [saved, setSaved] = useState(null)      // what's in the database now
  const [f, setF] = useState(null)
  const [show, setShow] = useState(false)
  const [qs, setQs] = useState(null)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    Promise.all([
      supabase.from('checkin_forms').select('*').order('created_at', { ascending: false }),
      supabase.from('checkin_form_assignments').select('form_id').eq('client_id', client.id).maybeSingle(),
    ]).then(([a, b]) => {
      const now = { day: client.checkin_day ?? '', freq: client.checkin_frequency || 'weekly', form: b.data?.form_id || '' }
      setForms(a.data || []); setSaved(now); setF(now)
    })
  }, [client.id])
  const def = forms?.find(x => x.is_default)
  const using = f && (forms.find(x => x.id === f.form) || def)
  useEffect(() => {
    if (!show || !using) return
    setQs(null)
    supabase.from('checkin_form_questions').select('*').eq('form_id', using.id).order('position').then(({ data }) => setQs(data || []))
  }, [show, using?.id])
  if (!f) return null
  const dirty = ['day', 'freq', 'form'].some(k => String(f[k]) !== String(saved[k]))
  const set = patch => { setF({ ...f, ...patch }); setMsg('') }
  async function save() {
    setMsg('Saving…')
    const a = await supabase.from('profiles').update({ checkin_day: f.day === '' ? null : Number(f.day), checkin_frequency: f.freq }).eq('id', client.id)
    const b = a.error || f.form === saved.form ? { error: null } : f.form
      ? await supabase.from('checkin_form_assignments').upsert({ client_id: client.id, form_id: f.form }, { onConflict: 'client_id' })
      : await supabase.from('checkin_form_assignments').delete().eq('client_id', client.id)
    onSaved?.()
    if (a.error || b.error) return setMsg('Couldn’t save: ' + (a.error || b.error).message)
    setSaved(f); setMsg('Saved')
  }
  const every = { weekly: 'every', biweekly: 'every other', monthly: 'every 4th' }[f.freq] || 'every'
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 10 }} data-schedule>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <select aria-label="Check-in day" value={f.day} onChange={e => set({ day: e.target.value })}>
          <option value="">No set day</option>
          {WD.map((d, i) => <option key={d} value={i}>{d}</option>)}
        </select>
        <select aria-label="Check-in form" value={f.form} onChange={e => set({ form: e.target.value })}>
          <option value="">{def ? `Default (${def.name})` : 'Standard'}</option>
          {forms.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
        <select aria-label="How often" value={f.freq} onChange={e => set({ freq: e.target.value })}>
          {CHECKIN_FREQS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <button type="button" className="btn" disabled={!dirty} onClick={save} style={{ background: 'var(--blue)', color: '#04121c', fontWeight: 800, padding: '0 22px', opacity: dirty ? 1 : 0.45 }}>Save</button>
      </div>
      <Status msg={msg} />
      <button type="button" aria-expanded={show} onClick={() => setShow(v => !v)} disabled={!using}
        style={{ all: 'unset', cursor: using ? 'pointer' : 'default', display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: 'var(--muted)' }}>
        <span style={{ flex: 1 }}>{paused ? 'Paused, so nothing is being asked for. ' : ''}Sending <b style={{ color: 'var(--white)' }}>{using?.name || 'the standard check-in'}</b>{' '}
          {f.day === '' ? freqLabel(f.freq).toLowerCase() : <>{every} <b style={{ color: 'var(--white)' }}>{WD[f.day]}</b></>}</span>
        {using && <ChevronDown size={18} style={{ transform: show ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />}
      </button>
      {show && using && (
        <div style={{ ...box, background: 'var(--steel)', display: 'flex', flexDirection: 'column', gap: 9 }} data-questions>
          <span className="muted" style={{ fontSize: 13 }}>{qs === null ? 'Loading…' : `${qs.length} question${qs.length === 1 ? '' : 's'}`}</span>
          {(qs || []).map(q => (
            <div key={q.id} style={{ display: 'flex', gap: 9, alignItems: 'flex-start', fontSize: 14, lineHeight: 1.4 }}>
              <span style={{ flexShrink: 0, minWidth: 42, textAlign: 'center', fontSize: 12, fontWeight: 700, borderRadius: 5, padding: '2px 6px', background: q.qtype === 'text' ? 'var(--line)' : 'rgba(63,169,232,.22)', color: q.qtype === 'text' ? 'var(--white)' : 'var(--blue)' }}>{Q_CHIP[q.qtype] || 'Text'}</span>
              <span>{q.label}</span>
            </div>
          ))}
          <Link to="/coach/forms" style={{ fontSize: 13, color: 'var(--blue)' }}>Edit these questions</Link>
        </div>
      )}
    </div>
  )
}

function CheckinRow({ c, due, open, onOpen, onChange }) {
  const waiting = !String(c.coach_feedback || '').trim()
  const sent = localDateStr(new Date(c.submitted_at))
  async function sendMedia(rec) {
    const res = await sendReplyMedia(supabase, c, rec)
    if (res.error) return res
    onChange(res.patch)
    notifyEvent('checkin_reply', { to: c.client_id, checkin: c.id })
    coachBadgesChanged()
    return res
  }
  return (
    <div style={box} data-item="checkin">
          <button type="button" aria-expanded={open} onClick={onOpen} style={{ all: 'unset', cursor: 'pointer', display: 'flex', width: '100%', gap: 10, alignItems: 'center' }}>
            <CheckCircle2 size={20} color="var(--green)" aria-label="Sent" style={{ flexShrink: 0 }} />
            <strong style={{ flex: 1, fontWeight: 600 }}>{fmtD(due)}{sent !== due && <span className="muted" style={{ fontWeight: 500, fontSize: 12.5 }}> · sent {fmtD(sent, { month: 'short', day: 'numeric' })}</span>}</strong>
            {waiting && <span className="cw-pill" style={{ background: 'rgba(255,85,0,0.14)', color: 'var(--orange-hot)', fontSize: 11 }}>Needs reply</span>}
          </button>
          {open && (
            <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13.5 }}>
              {(c.weight || c.waist) && <span className="muted">{[c.weight && `${c.weight} lb`, c.waist && `${c.waist} in`].filter(Boolean).join(' · ')}</span>}
              {(Array.isArray(c.form_responses) ? c.form_responses : []).map((r, i) => (
                <div key={i}><span className="muted">{r.label}</span><div style={{ whiteSpace: 'pre-wrap' }}>{answerText(r)}</div></div>
              ))}
              {c.notes && <div><span className="muted">Notes</span><div style={{ whiteSpace: 'pre-wrap' }}>{c.notes}</div></div>}
              {c.coach_feedback && <div><span className="muted">Your reply</span>
                {!(isMediaLabel(c.coach_feedback) && asList(c.feedback_media).length) && <div style={{ whiteSpace: 'pre-wrap' }}>{c.coach_feedback}</div>}
                <ReplyMedia items={c.feedback_media} /></div>}
              {/* reply with a recording right here (Update 202) */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start', marginTop: 4 }}>
                <ReplyRecorder kind="audio" onSend={sendMedia} />
                <ReplyRecorder kind="video" onSend={sendMedia} />
                <ReplyRecorder kind="screen" onSend={sendMedia} />
              </div>
            </div>
          )}
    </div>
  )
}

// ---------------------------------------------------------------- notes & documents
function NotesPanel({ client }) {
  const [tab, setTab] = useState('notes')
  return (
    <div>
      <Tabs tabs={[['notes', 'Notes'], ['docs', 'Documents']]} value={tab} onChange={setTab} />
      {tab === 'notes' ? <Notes client={client} /> : <Documents client={client} />}
    </div>
  )
}

function Notes({ client }) {
  const { profile } = useAuth() || {}
  const [list, setList] = useState(null)
  const [draft, setDraft] = useState(null)   // { id?, body }
  const [q, setQ] = useState('')
  const [msg, setMsg] = useState('')
  async function load() {
    const { data, error } = await supabase.from('coach_notes').select('*').eq('client_id', client.id).order('created_at', { ascending: false })
    if (needsMigration(error)) setMsg(migrationMsg)
    setList(data || [])
  }
  useEffect(() => { load() }, [client.id])
  async function save() {
    const body = draft.body.trim()
    if (!body) return
    const { error } = draft.id
      ? await supabase.from('coach_notes').update({ body, updated_at: new Date().toISOString() }).eq('id', draft.id)
      : await supabase.from('coach_notes').insert({ client_id: client.id, body, created_by: profile?.id || null })
    if (error) return setMsg(needsMigration(error) ? migrationMsg : 'Couldn’t save: ' + error.message)
    setDraft(null); setMsg('Saved'); load()
  }
  async function del(n) { if (confirm('Delete this note?')) { await supabase.from('coach_notes').delete().eq('id', n.id); load() } }
  const shown = (list || []).filter(n => !q.trim() || n.body.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {draft ? (
        <>
          <textarea rows={5} autoFocus value={draft.body} onChange={e => setDraft({ ...draft, body: e.target.value })} aria-label="Note" />
          <div style={{ display: 'flex', gap: 8 }}><button type="button" className="btn" onClick={save} style={{ flex: 1 }}>Save note</button><button type="button" className="btn-ghost" onClick={() => setDraft(null)}>Cancel</button></div>
        </>
      ) : (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <button type="button" className="btn" style={{ background: 'var(--blue)', color: '#04121c', fontWeight: 800 }} onClick={() => setDraft({ body: '' })}>Add note</button>
          <span className="muted" style={{ fontSize: 13 }}>Only visible to coaches.</span>
        </div>
      )}
      <input placeholder="Search notes" value={q} onChange={e => setQ(e.target.value)} />
      <Status msg={msg} />
      {list === null ? <span className="muted">Loading…</span> : shown.map(n => (
        <div key={n.id} style={box} data-note>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
            <span className="muted" style={{ fontSize: 12, flex: 1 }}>{fmtD(n.created_at)}{n.updated_at && n.updated_at.slice(0, 16) !== n.created_at?.slice(0, 16) ? ' · edited' : ''}</span>
            <button type="button" aria-label="Edit note" onClick={() => setDraft({ id: n.id, body: n.body })} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer' }}><Pencil size={13} /></button>
            <button type="button" aria-label="Delete note" onClick={() => del(n)} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer' }}><Trash2 size={13} /></button>
          </div>
          <p style={{ whiteSpace: 'pre-wrap', fontSize: 14 }}>{n.body}</p>
        </div>
      ))}
    </div>
  )
}

const DOC_CATS = ['Meal Plan', 'Training', 'Contract', 'Bloodwork', 'Other']
function Documents({ client }) {
  const [docs, setDocs] = useState(null)
  const [form, setForm] = useState({ title: '', category: 'Meal Plan', file: null })
  const [key, setKey] = useState(0)
  const [msg, setMsg] = useState('')
  const load = () => supabase.from('client_documents').select('*').eq('client_id', client.id).order('uploaded_at', { ascending: false }).then(({ data }) => setDocs(data || []))
  useEffect(() => { load() }, [client.id])
  async function upload() {
    if (!form.file || !form.title.trim()) return setMsg('Add a title and choose a file first.')
    setMsg('Saving…')
    const path = `${client.id}/${Date.now()}-${form.file.name}`
    const { error: upErr } = await supabase.storage.from('client-documents').upload(path, form.file)
    if (upErr) return setMsg('Upload failed: ' + upErr.message)
    const { error } = await supabase.from('client_documents').insert({ client_id: client.id, title: form.title.trim(), category: form.category, file_path: path, file_name: form.file.name })
    if (error) return setMsg('Couldn’t save: ' + error.message)
    setForm({ title: '', category: 'Meal Plan', file: null }); setKey(k => k + 1); setMsg('Saved'); load()
  }
  async function view(d) {
    const { data } = await supabase.storage.from('client-documents').createSignedUrl(d.file_path, 3600)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }
  async function del(d) {
    if (!confirm(`Delete "${d.title}"?`)) return
    await supabase.storage.from('client-documents').remove([d.file_path])
    await supabase.from('client_documents').delete().eq('id', d.id); load()
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ ...box, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <input placeholder="Title (e.g. Cut meal plan v2)" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />
        <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>{DOC_CATS.map(c => <option key={c}>{c}</option>)}</select>
        <input key={key} type="file" onChange={e => setForm({ ...form, file: e.target.files?.[0] || null })} />
        <button type="button" className="btn" onClick={upload}>Upload</button>
        <span className="muted" style={{ fontSize: 12 }}>The client sees these in their app.</span>
      </div>
      <Status msg={msg} />
      {docs === null ? <span className="muted">Loading…</span> : !docs.length ? <p className="muted">No documents yet.</p> : docs.map(d => (
        <div key={d.id} style={{ ...box, display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" onClick={() => view(d)} style={{ all: 'unset', cursor: 'pointer', flex: 1 }}>
            <strong style={{ display: 'block' }}>{d.title}</strong><span className="muted" style={{ fontSize: 12 }}>{d.category} · {fmtD(d.uploaded_at)}</span>
          </button>
          <button type="button" aria-label={`Delete ${d.title}`} onClick={() => del(d)} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer' }}><Trash2 size={14} /></button>
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- assessments
function AssessPanel({ client }) {
  const [forms, setForms] = useState(null)
  useEffect(() => {
    Promise.all([
      supabase.from('standalone_form_assignments').select('*, standalone_forms(name)').eq('client_id', client.id).order('assigned_at', { ascending: false }),
      supabase.from('standalone_form_responses').select('*').eq('client_id', client.id).order('submitted_at', { ascending: false }),
    ]).then(([a, r]) => setForms({ assigned: a.data || [], responses: r.data || [] }))
  }, [client.id])
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <Link to={`/coach/health/${client.id}`} className="btn-ghost" style={{ textAlign: 'center', textDecoration: 'none', fontSize: 13.5 }}>Bloodwork & health</Link>
        <Link to={`/coach/body/${client.id}`} className="btn-ghost" style={{ textAlign: 'center', textDecoration: 'none', fontSize: 13.5 }}>Body & photos</Link>
      </div>
      <strong style={{ fontSize: 14, marginTop: 4 }}>Forms (intake, PAR-Q, waivers)</strong>
      {forms === null ? <span className="muted">Loading…</span> : !forms.assigned.length ? (
        <p className="muted" style={{ fontSize: 13.5 }}>No forms sent yet. <Link to="/coach/intake-forms">Send one</Link></p>
      ) : forms.assigned.map(a => {
        const r = forms.responses.find(x => x.assignment_id === a.id)
        return (
          <details key={a.id} style={box}>
            <summary style={{ cursor: 'pointer', display: 'flex', gap: 8, alignItems: 'center' }}>
              <strong style={{ flex: 1 }}>{a.standalone_forms?.name || 'Form'}</strong>
              <span className="cw-pill" style={{ fontSize: 11, background: r ? 'rgba(76,175,109,0.16)' : 'rgba(224,179,65,0.16)', color: r ? 'var(--green)' : 'var(--gold)' }}>{r ? `Done ${fmtD(r.submitted_at, { month: 'short', day: 'numeric' })}` : 'Waiting'}</span>
            </summary>
            {r && (Array.isArray(r.answers) ? r.answers : []).map((x, i) => (
              <div key={i} style={{ marginTop: 8, fontSize: 13.5 }}><span className="muted">{x.label}</span><div style={{ whiteSpace: 'pre-wrap' }}>{String(x.value ?? '') || '—'}</div></div>
            ))}
          </details>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------- metrics
function MetricsPanel({ client }) {
  const [maxes, setMaxes] = useState(null)
  const [add, setAdd] = useState({ lift_name: '', max_weight: '' })
  const [latest, setLatest] = useState(null)
  const [msg, setMsg] = useState('')
  const load = () => supabase.from('client_maxes').select('*').eq('client_id', client.id).order('lift_name').then(({ data }) => setMaxes(data || []))
  useEffect(() => {
    load()
    supabase.from('daily_logs').select('log_date, weight').eq('client_id', client.id).not('weight', 'is', null).order('log_date', { ascending: false }).limit(14)
      .then(({ data }) => setLatest(data || []))
  }, [client.id])
  async function save(name, w) {
    const v = toNum(w)
    if (!name.trim() || !(v > 0)) return setMsg('Enter a lift and a weight.')
    const { error } = await supabase.from('client_maxes').upsert({ client_id: client.id, lift_name: name.trim(), max_weight: v, updated_at: new Date().toISOString() }, { onConflict: 'client_id,lift_name' })
    setMsg(error ? 'Couldn’t save: ' + error.message : 'Saved'); if (!error) { setAdd({ lift_name: '', max_weight: '' }); load() }
  }
  async function del(m) { if (confirm(`Remove ${m.lift_name}?`)) { await supabase.from('client_maxes').delete().eq('id', m.id); load() } }
  const avg = latest?.length ? Math.round((latest.reduce((s, r) => s + Number(r.weight), 0) / latest.length) * 10) / 10 : null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div style={{ ...box, borderTop: '3px solid var(--blue)' }}><div className="muted" style={{ fontSize: 12 }}>Latest weigh-in</div><strong style={{ fontSize: 22 }}>{latest?.[0] ? `${latest[0].weight} lb` : '–'}</strong><div className="muted" style={{ fontSize: 11.5 }}>{latest?.[0] ? fmtD(latest[0].log_date, { month: 'short', day: 'numeric' }) : ''}</div></div>
        <div style={{ ...box, borderTop: '3px solid var(--purple)' }}><div className="muted" style={{ fontSize: 12 }}>Average (last {latest?.length || 0})</div><strong style={{ fontSize: 22 }}>{avg ? `${avg} lb` : '–'}</strong></div>
      </div>
      <strong style={{ fontSize: 14, marginTop: 4 }}>Tests</strong>
      <MetricTests clientId={client.id} coach />
      <strong style={{ fontSize: 14, marginTop: 8 }}>Maxes for % loads</strong>
      <p className="muted" style={{ fontSize: 12 }}>Used for % based programming and load suggestions. 1RM tests above update these automatically.</p>
      {maxes === null ? <span className="muted">Loading…</span> : maxes.map(m => (
        <MaxRow key={m.id} m={m} onSave={save} onDelete={() => del(m)} />
      ))}
      <div style={{ display: 'flex', gap: 6 }}>
        <input placeholder="Lift (e.g. Back Squat)" value={add.lift_name} onChange={e => setAdd({ ...add, lift_name: e.target.value })} style={{ flex: 2 }} />
        <input inputMode="decimal" placeholder="lb" value={add.max_weight} onChange={e => setAdd({ ...add, max_weight: e.target.value })} style={{ flex: 1 }} />
        <button type="button" className="btn" onClick={() => save(add.lift_name, add.max_weight)} aria-label="Add max"><Plus size={16} /></button>
      </div>
      <Status msg={msg} />
      <Link to={`/coach/logs/${client.id}`} className="muted" style={{ fontSize: 12.5 }}>Every logged set and PR →</Link>
    </div>
  )
}
function MaxRow({ m, onSave, onDelete }) {
  const [w, setW] = useState(String(m.max_weight))
  return (
    <div style={{ ...box, display: 'flex', gap: 8, alignItems: 'center', padding: '8px 10px' }}>
      <strong style={{ flex: 1 }}>{m.lift_name}</strong>
      <input inputMode="decimal" value={w} onChange={e => setW(e.target.value)} onBlur={() => toNum(w) !== Number(m.max_weight) && onSave(m.lift_name, w)} aria-label={`${m.lift_name} max`} style={{ width: 80 }} />
      <span className="muted" style={{ fontSize: 12 }}>lb</span>
      <button type="button" aria-label={`Remove ${m.lift_name}`} onClick={onDelete} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer' }}><Trash2 size={14} /></button>
    </div>
  )
}

// ---------------------------------------------------------------- goals
function GoalsPanel({ client, onClientChange }) {
  const [goals, setGoals] = useState(client.goals || [])
  const [other, setOther] = useState(client.goal || '')
  const [target, setTarget] = useState(client.target_weight ?? '')
  const [event, setEvent] = useState({ name: client.event_name || '', date: client.event_date || '' })
  const [msg, setMsg] = useState('')
  const hasCol = 'goals' in client
  async function save() {
    setMsg('Saving…')
    const patch = { goal: other.trim(), target_weight: toNum(target), event_name: event.name.trim(), event_date: event.date || null, ...(hasCol ? { goals } : {}) }
    const { error } = await supabase.from('profiles').update(patch).eq('id', client.id)
    if (error) return setMsg('Couldn’t save: ' + error.message)
    setMsg(hasCol ? 'Saved' : 'Saved. ' + migrationMsg); onClientChange?.()
  }
  const custom = goals.filter(g => !GOAL_OPTIONS.includes(g))
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {[...GOAL_OPTIONS, ...custom].map(g => {
        const on = goals.includes(g)
        return (
          <button key={g} type="button" role="checkbox" aria-checked={on} onClick={() => setGoals(l => toggleGoal(l, g))} disabled={!hasCol}
            style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 12px', borderRadius: 8, cursor: 'pointer', textAlign: 'left', fontSize: 14.5, color: 'inherit', background: on ? 'rgba(76,175,109,0.12)' : 'var(--coal)', border: '1px solid ' + (on ? 'var(--green)' : 'var(--line)') }}>
            <span style={{ width: 20, height: 20, borderRadius: 5, display: 'grid', placeItems: 'center', border: '2px solid ' + (on ? 'var(--green)' : 'var(--muted)'), background: on ? 'var(--green)' : 'transparent' }}>{on && <Check size={13} color="#06140a" strokeWidth={3} />}</span>
            {g}
          </button>
        )
      })}
      {!hasCol && <p className="muted" style={{ fontSize: 12.5 }}>{migrationMsg}</p>}
      <label style={{ fontSize: 13, marginTop: 6 }}>Goal in their words / other information
        <textarea rows={3} value={other} onChange={e => setOther(e.target.value)} placeholder="e.g. Drop to 205 for TV in March" />
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <label style={{ fontSize: 13 }}>Goal weight (lb)<input inputMode="decimal" value={target} onChange={e => setTarget(e.target.value)} /></label>
        <label style={{ fontSize: 13 }}>Event date<input type="date" value={event.date} onChange={e => setEvent({ ...event, date: e.target.value })} /></label>
      </div>
      <label style={{ fontSize: 13 }}>Event (show, shoot, match)<input value={event.name} onChange={e => setEvent({ ...event, name: e.target.value })} /></label>
      <div style={{ display: 'flex', gap: 8 }}><button type="button" className="btn" onClick={save} style={{ background: 'var(--green)', color: '#06140a', fontWeight: 800 }}>Save</button></div>
      <Status msg={msg} />
    </div>
  )
}

// ---------------------------------------------------------------- training schedule
// When the client can train (AM / PM per day). No program needed: this is
// what the program gets built around.
function SchedulePanel({ client, onClientChange }) {
  const [a, setA] = useState(undefined)
  useEffect(() => { supabase.from('program_assignments').select('id, train_times').eq('client_id', client.id).then(({ data }) => setA(data?.[0] || null)) }, [client.id])
  if (a === undefined) return <span className="muted">Loading…</span>
  return <TrainingSchedule key={client.id} client={client} assignment={a} bare onSaved={() => onClientChange?.()} />
}

// ---------------------------------------------------------------- equipment
function EquipmentPanel({ client, onClientChange }) {
  const [list, setList] = useState(client.equipment || [])
  const [msg, setMsg] = useState('')
  async function flip(item) {
    const next = toggleEquipment(list, item)
    setList(next)
    const { error } = await supabase.from('profiles').update({ equipment: next }).eq('id', client.id)
    if (error) { setList(list); return setMsg('Couldn’t save: ' + error.message) }
    setMsg('Saved'); onClientChange?.()
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <p className="muted" style={{ fontSize: 13 }}>What they can train with. The client can tick these too, from their Profile.</p>
      {EQUIPMENT.map(([group, items]) => (
        <section key={group} style={{ ...box, padding: 0, overflow: 'hidden' }}>
          <div style={{ background: 'var(--steel)', padding: '8px 12px', fontWeight: 800, fontSize: 13.5 }}>{group}</div>
          <div style={{ display: 'flex', flexDirection: 'column', padding: '6px 4px' }}>
            {items.map(item => {
              const on = list.includes(item)
              return (
                <label key={item} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 8px', fontSize: 14, cursor: 'pointer' }}>
                  <input type="checkbox" checked={on} onChange={() => flip(item)} style={{ width: 'auto', accentColor: 'var(--purple)' }} /> {item}
                </label>
              )
            })}
          </div>
        </section>
      ))}
      <Status msg={msg} />
    </div>
  )
}

// ---------------------------------------------------------------- profile
const WD = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
function ProfilePanel({ client }) {
  const [prog, setProg] = useState(undefined)
  useEffect(() => {
    supabase.from('program_assignments').select('*, programs(name)').eq('client_id', client.id).maybeSingle().then(({ data }) => setProg(data || null))
  }, [client.id])
  const kcal = (client.protein_g || 0) * 4 + (client.carbs_g || 0) * 4 + (client.fat_g || 0) * 9
  const rows = [
    ['Email', client.email], ['Phone', client.phone], ['Status', client.status || 'active'],
    ['Phase', client.phase], ['Start date', fmtD(client.start_date)],
    ['Check-in day', client.checkin_day != null ? WD[client.checkin_day] : 'Rolling'],
    ['Program', prog === undefined ? '…' : prog?.programs?.name || 'None'],
    ['Calories', kcal ? kcal.toLocaleString() : ''], ['Macros', client.protein_g ? `${client.protein_g}P · ${client.carbs_g}C · ${client.fat_g}F` : ''],
    ['Steps goal', client.steps_target ? Number(client.steps_target).toLocaleString() : ''],
    ['Age', client.age], ['Height', client.height_in ? `${Math.floor(client.height_in / 12)}′${client.height_in % 12}″` : ''],
    ['Limitations', client.limitations], ['Tags', (client.tags || []).join(', ')],
  ]
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ ...box, padding: 0 }}>
        {rows.map(([k, v]) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '9px 12px', borderBottom: '1px solid var(--line)', fontSize: 14 }}>
            <span className="muted">{k}</span><span style={{ textAlign: 'right', wordBreak: 'break-word' }}>{v || '—'}</span>
          </div>
        ))}
      </div>
      <Link to={`/coach/clients?edit=${client.id}`} className="btn" style={{ textAlign: 'center', textDecoration: 'none' }}>Edit full profile</Link>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <Link to={`/coach/nutrition/${client.id}`} className="btn-ghost" style={{ textAlign: 'center', textDecoration: 'none', fontSize: 13 }}>Nutrition</Link>
        <Link to={`/coach/print/${client.id}`} className="btn-ghost" style={{ textAlign: 'center', textDecoration: 'none', fontSize: 13 }}>Print summary</Link>
      </div>
      <span className="muted" style={{ fontSize: 12 }}>Password, email, payment and status changes live in Edit full profile.</span>
    </div>
  )
}

