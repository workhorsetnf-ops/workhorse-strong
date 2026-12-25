// Consultations, shared by the client page's panel and the Check-ins page
// (Update 226), so both work the same way.
// The form shows the template as headings with an answer box under each
// question. Whatever's typed is kept on this device until it's saved.
import { useEffect, useMemo, useState } from 'react'
import { Trash2, Pencil, Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { localDateStr } from '../../lib/weeks'
import { parseTemplate, composeNotes, readNotes } from '../../lib/workspace'

const box = { background: 'var(--coal)', border: '1px solid var(--line)', borderRadius: 10, padding: 12 }
const fmtD = d => new Date(d + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
const noTable = e => /does not exist|schema cache/i.test(e?.message || '')

// the day a consultation or check-in belongs to
export const itemDate = i => i.consult_date || localDateStr(new Date(i.submitted_at))

// ---------- unsaved drafts, on this device only ----------
const draftKey = (client, id) => `ws-consult:${client}:${id || 'new'}`
const readDraft = (client, id) => { try { return JSON.parse(localStorage.getItem(draftKey(client, id))) } catch { return null } }
const writeDraft = (client, id, d) => { try { d ? localStorage.setItem(draftKey(client, id), JSON.stringify(d)) : localStorage.removeItem(draftKey(client, id)) } catch { /* storage off */ } }
export const hasDraft = client => !!readDraft(client)

// clientId = just theirs; none = everyone's
export function useConsults(clientId) {
  const [templates, setTemplates] = useState([])
  const [list, setList] = useState(null)
  const [msg, setMsg] = useState('')
  async function reload() {
    let q = supabase.from('consultations').select('*')
    if (clientId) q = q.eq('client_id', clientId)
    const [t, c] = await Promise.all([
      supabase.from('consultation_templates').select('*').order('position').order('created_at'),
      q.order('consult_date', { ascending: false }).order('created_at', { ascending: false }),
    ])
    setMsg(!c.error ? '' : noTable(c.error) ? 'Run migration_update195_client_workspace.sql in Supabase to switch consultations on.' : 'Couldn’t load consultations: ' + c.error.message)
    setTemplates(t.data || []); setList(c.data || [])
  }
  useEffect(() => { reload() }, [clientId])
  return { templates, list, msg, reload }
}

function startForm(templates, initial, first) {
  if (initial) {
    const answers = readNotes(parseTemplate(templates.find(t => t.name === initial.template_name)?.body), initial.notes)
    const ok = answers && Object.keys(answers).length
    return { date: initial.consult_date, template: initial.template_name || '', shared: initial.shared, answers: ok ? answers : {}, text: ok ? null : initial.notes }
  }
  // their first one starts on Initial, later ones on the next template
  const t = first ? templates[0] : templates.find(x => !/initial/i.test(x.name)) || templates[0]
  return { date: localDateStr(), template: t?.name || '', shared: true, answers: {}, text: null }
}

export function ConsultForm({ client, templates, initial, first, onDone }) {
  const { profile } = useAuth() || {}
  const id = initial?.id
  const [saved0] = useState(() => readDraft(client.id, id))
  const [f, setF] = useState(() => saved0 || startForm(templates, initial, first))
  const [dirty, setDirty] = useState(!!saved0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const sections = useMemo(() => parseTemplate(templates.find(t => t.name === f.template)?.body), [templates, f.template])
  const plain = f.text !== null || !sections.length
  const notes = plain ? f.text || '' : composeNotes(sections, f.answers)
  const change = patch => {
    const next = { ...f, ...patch }
    setF(next); setDirty(true); writeDraft(client.id, id, next)
  }
  function pickTemplate(name) {
    const has = parseTemplate(templates.find(t => t.name === name)?.body)
    const kept = new Set(has.flatMap(s => s.items.map(i => i.q)))
    const lost = plain ? !!notes.trim() : Object.entries(f.answers).some(([q, a]) => a.trim() && !kept.has(q))
    if (lost && !confirm('Switch templates? Answers that don’t fit the new one will be cleared.')) return
    change({ template: name, text: has.length ? null : '', answers: Object.fromEntries(Object.entries(plain ? {} : f.answers).filter(([q]) => kept.has(q))) })
  }
  async function save() {
    setBusy(true); setErr('')
    const row = { client_id: client.id, consult_date: f.date || localDateStr(), template_name: f.template, notes: notes.trim(), shared: f.shared, updated_at: new Date().toISOString() }
    const { error } = id
      ? await supabase.from('consultations').update(row).eq('id', id)
      : await supabase.from('consultations').insert({ ...row, created_by: profile?.id || null })
    setBusy(false)
    if (error) return setErr('Couldn’t save: ' + error.message + ' Your answers are still here.')
    writeDraft(client.id, id, null)
    onDone(true)
  }
  function discard() {
    if (!confirm('Throw away what you’ve typed?')) return
    writeDraft(client.id, id, null); onDone(false)
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-consult-form>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        <label style={{ fontSize: 13 }}>Date<input type="date" value={f.date} onChange={e => change({ date: e.target.value })} /></label>
        <label style={{ fontSize: 13 }}>Template
          <select value={f.template} onChange={e => pickTemplate(e.target.value)}>
            <option value="">Blank</option>
            {templates.map(t => <option key={t.id} value={t.name}>{t.name}</option>)}
          </select>
        </label>
      </div>
      {plain ? (
        <textarea rows={16} value={f.text || ''} onChange={e => change({ text: e.target.value })} aria-label="Consultation notes" style={{ fontSize: 15, lineHeight: 1.5 }} />
      ) : sections.map((s, si) => (
        <fieldset key={si} style={{ border: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {s.h && <legend style={{ fontSize: 17, fontWeight: 800, color: 'var(--orange-hot)', padding: 0, marginBottom: 8 }}>{s.h}</legend>}
          {s.items.map(it => (
            <label key={it.q} style={{ fontSize: 14.5, fontWeight: 600, lineHeight: 1.4 }}>{it.q}
              {it.cue && <span data-cue style={{ display: 'block', fontSize: 12.5, fontWeight: 500, color: 'var(--gold)' }}>For you: {it.cue}</span>}
              <textarea rows={2} value={f.answers[it.q] || ''} onChange={e => change({ answers: { ...f.answers, [it.q]: e.target.value } })}
                style={{ fontSize: 16, lineHeight: 1.45, marginTop: 5, fontWeight: 400, fieldSizing: 'content', minHeight: 58 }} />
            </label>
          ))}
        </fieldset>
      ))}
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5 }}>
        <input type="checkbox" checked={f.shared} onChange={e => change({ shared: e.target.checked })} style={{ width: 'auto' }} />
        Client can see these notes (in their app)
      </label>
      {err && <p role="alert" style={{ color: 'var(--red)', fontSize: 13 }}>{err}</p>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn" onClick={save} disabled={busy || !notes.trim()} style={{ flex: '1 1 180px' }}>{busy ? 'Saving…' : 'Save consultation'}</button>
        <button type="button" className="btn-ghost" onClick={() => onDone(false)}>{dirty ? 'Finish later' : 'Close'}</button>
        {dirty && <button type="button" className="btn-ghost" style={{ color: 'var(--red)' }} onClick={discard}>Discard</button>}
      </div>
      {dirty && <p className="muted" style={{ fontSize: 12 }}>What you type is kept on this device until you save.</p>}
    </div>
  )
}

export function ConsultCard({ c, onEdit, onDeleted }) {
  async function remove() {
    if (!confirm(`Delete the ${fmtD(c.consult_date)} consultation?`)) return
    const { error } = await supabase.from('consultations').delete().eq('id', c.id)
    if (error) return alert('Couldn’t delete: ' + error.message)
    onDeleted()
  }
  const small = { padding: '4px 10px', fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 5 }
  return (
    <details style={{ ...box, borderLeft: '3px solid var(--purple)' }} data-item="consult">
      <summary style={{ cursor: 'pointer', display: 'flex', gap: 8, alignItems: 'center' }}>
        <strong style={{ flex: 1 }}>{fmtD(c.consult_date)} <span className="muted" style={{ fontWeight: 500, fontSize: 12.5 }}>{c.template_name || 'Consultation'}</span></strong>
        <span className="cw-pill" style={{ fontSize: 11, background: c.shared ? 'rgba(63,169,232,0.15)' : 'var(--steel)', color: c.shared ? 'var(--blue)' : 'var(--muted)' }}>{c.shared ? 'Client sees' : 'Private'}</span>
      </summary>
      <p style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.5, marginTop: 8 }}>{c.notes}</p>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button type="button" className="btn-ghost" style={small} onClick={onEdit}><Pencil size={12} /> Edit</button>
        <button type="button" className="btn-ghost" style={{ ...small, color: 'var(--red)' }} onClick={remove}><Trash2 size={12} /> Delete</button>
      </div>
    </details>
  )
}

export function ConsultTemplates({ templates, onChange }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(v => !v)} style={{ background: 'none', border: 'none', color: 'var(--blue)', fontSize: 13, cursor: 'pointer', textAlign: 'left', padding: 0 }}>{open ? 'Done editing templates' : 'Edit templates'}</button>
      {open && <TemplateEditor templates={templates} onChange={onChange} />}
    </>
  )
}

function TemplateEditor({ templates, onChange }) {
  const [drafts, setDrafts] = useState({})
  const [msg, setMsg] = useState('')
  const val = (t, k) => (drafts[t.id]?.[k] ?? t[k])
  async function save(t) {
    const patch = { name: val(t, 'name').trim() || 'Untitled', body: val(t, 'body') }
    const { error } = await supabase.from('consultation_templates').update(patch).eq('id', t.id)
    setMsg(error ? 'Couldn’t save: ' + error.message : 'Saved'); if (!error) { setDrafts(d => { const n = { ...d }; delete n[t.id]; return n }); onChange() }
  }
  async function add() {
    const { error } = await supabase.from('consultation_templates').insert({ name: 'New template', body: 'Heading\n- First question?', position: templates.length })
    setMsg(error ? 'Couldn’t add: ' + error.message : 'Added'); onChange()
  }
  async function del(t) {
    if (!confirm(`Delete the "${t.name}" template? Past consultations keep their notes.`)) return
    await supabase.from('consultation_templates').delete().eq('id', t.id); onChange()
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <p className="muted" style={{ fontSize: 12.5 }}>Start a line with “-” for a question, or “&gt;” for a reminder only you see. Other lines are headings.</p>
      {templates.map(t => (
        <div key={t.id} style={{ ...box, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <input value={val(t, 'name')} onChange={e => setDrafts(d => ({ ...d, [t.id]: { ...d[t.id], name: e.target.value } }))} aria-label="Template name" />
          <textarea rows={8} value={val(t, 'body')} onChange={e => setDrafts(d => ({ ...d, [t.id]: { ...d[t.id], body: e.target.value } }))} aria-label="Template questions" style={{ fontSize: 13 }} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" style={{ padding: '5px 12px', fontSize: 12.5 }} disabled={!drafts[t.id]} onClick={() => save(t)}>Save</button>
            <button type="button" className="btn-ghost" style={{ padding: '5px 12px', fontSize: 12.5, color: 'var(--red)' }} onClick={() => del(t)}>Delete</button>
          </div>
        </div>
      ))}
      <button type="button" className="btn-ghost" onClick={add} style={{ fontSize: 13 }}><Plus size={13} /> New template</button>
      {msg && <p role="status" style={{ fontSize: 12.5, color: /^(Saved|Added)/.test(msg) ? 'var(--green)' : 'var(--red)' }}>{msg}</p>}
    </div>
  )
}
