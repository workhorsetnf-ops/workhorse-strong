import { useEffect, useState } from 'react'
import ClientsTable from './ClientsTable'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { calcMacros } from '../../lib/macros'
import { CHECKIN_FREQS, checkinOutlook, shortDate, freqLabel, WEEKDAYS } from '../../lib/dashboard'
import { loadProgramLabels } from '../../lib/clientProgram'
import { PAYMENT_TYPES, nextPayment, paymentSummary, daysToPayment } from '../../lib/payments'
import { localDateStr } from '../../lib/weeks'
import { onPause } from '../../lib/compliance'
import Avatar, { AvatarPicker } from '../Avatar'
import InviteClients from './InviteClients'
import { callApi } from '../../lib/push'
import { groupAccess, memberState, paymentFailed } from '../../lib/groupAccess'
import { STATUS_STYLE } from './CoachGroup'

// Update 247: a group member who cancelled, never paid or ran out their 90 days
// counts as archived here, so they drop off the current list on their own.
const listStatus = c => (groupAccess(c) ? c.status || 'active' : 'exited')


export default function CoachClients() {
  const [clients, setClients] = useState([])
  const [mode, setMode] = useState('table')   // CoachRx-style table (Update 191) or the detailed edit cards
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({})
  const [maxes, setMaxes] = useState([])          // [{id?, lift_name, max_weight}]
  const [savedId, setSavedId] = useState(null)
  const [originalEmail, setOriginalEmail] = useState('')
  const [search, setSearch] = useState('')
  const [rm, setRm] = useState({ lift: '', weight: '', reps: '' })
  const [rating, setRating] = useState({ retention: null, mindset: null, notes: '' })
  const [photosFor, setPhotosFor] = useState(null)     // client id with timeline open
  const [timeline, setTimeline] = useState({})         // clientId -> rows
  const [docsFor, setDocsFor] = useState(null)          // client id with documents panel open
  const [docs, setDocs] = useState({})                  // clientId -> rows
  const [docForm, setDocForm] = useState({ title: '', category: 'Meal Plan', file: null })
  const [docUploading, setDocUploading] = useState(false)
  const [docFileKey, setDocFileKey] = useState(0)       // bumped to reset the file input after upload
  const [calc, setCalc] = useState({ weightLbs: '', age: '', sex: 'male', hft: '', hin: '', bf: '', activity: 'working-talent', goal: 'cut' })
  const [calcResult, setCalcResult] = useState(null)
  const [statusFilter, setStatusFilter] = useState('current')   // current = active + paused; 'exited' = archived
  const [planFilter, setPlanFilter] = useState('coaching')       // 1:1 clients by default; group members live on the Group page (Update 166)
  const [leadHistory, setLeadHistory] = useState({})   // profileId -> { lead, activity[] }
  const [programs, setPrograms] = useState({})   // clientId -> { label, ... }
  const [lastCheckins, setLastCheckins] = useState({})   // clientId -> 'YYYY-MM-DD' of their latest check-in
  const [assigns, setAssigns] = useState([])   // program_assignments (client_id, week_mode): a Paused program means nothing is due

  async function load() {
    const { data } = await supabase.from('profiles').select('*').eq('role', 'client').order('full_name')
    setClients(data || [])
    loadProgramLabels(supabase).then(setPrograms)
    supabase.from('program_assignments').select('client_id, week_mode').then(({ data: a }) => setAssigns(a || []))
    // Latest check-in per client, for the "Next check-in" line (newest first, first one wins).
    supabase.from('checkins').select('client_id, submitted_at')
      .gte('submitted_at', new Date(Date.now() - 365 * 864e5).toISOString())
      .order('submitted_at', { ascending: false }).limit(5000)
      .then(({ data: ck }) => {
        const last = {}
        for (const r of ck || []) if (!last[r.client_id]) last[r.client_id] = localDateStr(new Date(r.submitted_at))
        setLastCheckins(last)
      })
    // Which of these came in through the pipeline, so their pre-sale history shows on the client.
    // Ordered newest-first and first-write-wins, so a win-back lead doesn't hide the original.
    const { data: converted } = await supabase.from('leads').select('*')
      .not('converted_profile_id', 'is', null).order('created_at', { ascending: false })
    const map = {}
    for (const l of converted || []) {
      if (!map[l.converted_profile_id]) map[l.converted_profile_id] = { lead: l, activity: [] }
    }
    setLeadHistory(map)
  }
  useEffect(() => { load() }, [])
  // ?edit=<id> from the client workspace's Profile panel (Update 195): open that client's edit panel
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    const id = params.get('edit')
    const c = id && clients.find(x => x.id === id)
    if (!c) return
    setMode('cards'); startEdit(c)
    setParams({}, { replace: true })
    setTimeout(() => document.getElementById('client-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300)
  }, [clients, params.get('edit')])

  function runCalc() {
    const { weightLbs, age, hft } = calc
    if (!+weightLbs || !+age || !+hft) { setCalcResult({ error: 'Need at least weight, age, and height.' }) ; return }
    setCalcResult(calcMacros({ ...calc, weightLbs: +calc.weightLbs, age: +calc.age, hft: +calc.hft, hin: +calc.hin || 0, bf: calc.bf }))
  }

  function applyCalc() {
    if (!calcResult || calcResult.error) return
    setForm(f => ({
      ...f,
      phase: calc.goal,
      protein_g: calcResult.protein, carbs_g: calcResult.carbs, fat_g: calcResult.fat, calories: calcResult.protein * 4 + calcResult.carbs * 4 + calcResult.fat * 9,
    }))
  }

  // Archive = no longer a client: hidden from your lists, no reminders, and the
  // app shows them a "coaching has ended" screen. Nothing is deleted; Restore undoes it.
  async function setArchived(c, archive) {
    const who = c.full_name || c.email || 'this client'
    if (archive && !window.confirm(`Archive ${who}?\n\nThey'll be hidden from your lists and reminders, and can't use the app until you restore them. All their data is kept.`)) return
    const patch = { status: archive ? 'exited' : 'active', status_changed_at: new Date().toISOString() }
    const { error } = await supabase.from('profiles').update(patch).eq('id', c.id)
    if (error) { alert('Could not update: ' + error.message); return }
    setClients(cs => cs.map(x => (x.id === c.id ? { ...x, ...patch } : x)))
  }

  // Permanent. Typing their name is the safety catch; the server checks it too.
  async function deleteClient(c) {
    const who = c.full_name || c.email || ''
    const typed = window.prompt(
      `Permanently delete ${who || 'this client'}?\n\nThis removes their login and ALL their data: logs, check-ins, photos, messages and program history. It can't be undone.${c.plan === 'group' ? ' If they have a Stripe subscription, it is cancelled right away (no refund).' : ''}\n\nIf they're just finished, use Archive instead.\n\nType ${c.full_name ? 'their name' : 'their email'} to confirm:\n${who}`, '')
    if (typed === null) return
    if (typed.trim().toLowerCase().replace(/\s+/g, ' ') !== who.trim().toLowerCase().replace(/\s+/g, ' ')) { alert('That doesn’t match, so nothing was deleted.'); return }
    try {
      await callApi('/api/delete-client', { id: c.id, confirm: typed })
      setEditing(null)
      setClients(cs => cs.filter(x => x.id !== c.id))
      alert(`${who || 'Client'} has been deleted.`)
    } catch (e) { alert(e.message) }
  }

  async function resetPassword(c) {
    const pw = prompt(`New temporary password for ${c.full_name || c.email || 'this client'}:\n\nGive it to them directly — they can sign in with it right away.`, '')
    if (!pw) return
    if (pw.length < 6) { alert('Password must be at least 6 characters.'); return }
    const { error } = await supabase.rpc('admin_reset_password', { target_user_id: c.id, new_password: pw })
    if (error) { alert('Could not reset password: ' + error.message); return }
    alert(`Done — ${c.full_name || c.email || 'their'} password is now set. Give it to them along with your Vercel URL.`)
  }

  async function startEdit(c) {
    setEditing(c.id)
    const { data: r } = await supabase.from('client_ratings').select('*').eq('client_id', c.id).maybeSingle()
    setRating({ retention: r?.retention || null, mindset: r?.mindset || null, notes: r?.notes || '' })
    setCalcResult(null)
    setForm({ full_name: c.full_name, phase: c.phase, protein_g: c.protein_g, carbs_g: c.carbs_g, fat_g: c.fat_g, calories: c.calories, email: c.email || '', checkin_day: c.checkin_day ?? null, checkin_frequency: c.checkin_frequency || 'weekly', status: c.status || 'active', payment_plan: c.payment_plan || '', payment_type: c.payment_type || '', payment_amount: c.payment_amount ?? '', contract_ends: c.contract_ends || '', split_ends: c.split_ends || '', start_date: c.start_date || '', payment_date: c.payment_date || '', goal: c.goal || '', target_weight: c.target_weight ?? '', age: c.age ?? '', height_ft: c.height_in ? Math.floor(c.height_in / 12) : '', height_inch: c.height_in ? c.height_in % 12 : '', steps_target: c.steps_target ?? '', water_oz: c.water_oz ?? '', limitations: c.limitations || '', phone: c.phone || '', event_name: c.event_name || '', event_date: c.event_date || '', checkin_lock: !!c.checkin_lock, compliance_start: c.compliance_start || '' })
    setOriginalEmail(c.email || '')
    // Pull their pre-sale timeline in if they came through the pipeline.
    const hist = leadHistory[c.id]
    if (hist && hist.activity.length === 0) {
      const { data: acts } = await supabase.from('lead_activity').select('*')
        .eq('lead_id', hist.lead.id).order('occurred_at', { ascending: false })
      setLeadHistory(h => ({ ...h, [c.id]: { ...hist, activity: acts || [] } }))
    }
    const { data } = await supabase.from('client_maxes').select('*').eq('client_id', c.id).order('lift_name')
    setMaxes(data || [])
  }

  function setMax(i, field, value) {
    setMaxes(m => m.map((x, j) => j === i ? { ...x, [field]: value } : x))
  }

  async function save(id) {
    if (form.email.trim() && form.email.trim() !== originalEmail) {
      const { error: emailErr } = await supabase.rpc('admin_update_email', { target_user_id: id, new_email: form.email.trim() })
      if (emailErr) { alert('Could not update email: ' + emailErr.message); return }
    }
    const current = clients.find(c => c.id === id)
    const statusChanged = (current?.status || 'active') !== form.status
    await supabase.from('profiles').update({
      full_name: form.full_name, phase: form.phase,
      protein_g: +form.protein_g || 0, carbs_g: +form.carbs_g || 0,
      fat_g: +form.fat_g || 0, calories: +form.calories || 0,
      checkin_day: form.checkin_day,
      checkin_frequency: form.checkin_frequency || 'weekly',
      status: form.status,
      payment_plan: form.payment_plan?.trim() || null,
      payment_type: form.payment_type || null,
      payment_amount: form.payment_amount === '' || form.payment_amount === null ? null : Number(form.payment_amount) || null,
      contract_ends: form.contract_ends || null,
      split_ends: form.split_ends || null,
      start_date: form.start_date || null,
      payment_date: form.payment_date || null,
      goal: form.goal?.trim() || '',
      target_weight: form.target_weight === '' || form.target_weight == null ? null : +form.target_weight,
      age: form.age === '' || form.age == null ? null : +form.age,
      height_in: (+form.height_ft || 0) * 12 + (+form.height_inch || 0) || null,
      steps_target: form.steps_target === '' || form.steps_target == null ? null : +form.steps_target,
      water_oz: form.water_oz === '' || form.water_oz == null ? null : +form.water_oz,
      limitations: form.limitations?.trim() || '',
      phone: form.phone?.trim() || '',
      event_name: form.event_name?.trim() || '',
      event_date: form.event_date || null,
      // Update 159: only sent once the column exists, so saving still works before the migration
      ...(current && 'checkin_lock' in current ? { checkin_lock: !!form.checkin_lock } : {}),
      // Update 194: same pattern, so saving still works before that migration
      ...(current && 'compliance_start' in current ? { compliance_start: form.compliance_start || null } : {}),
      // Only restamp when the status genuinely moved, so "12d paused" stays honest.
      ...(statusChanged ? { status_changed_at: new Date().toISOString() } : {}),
    }).eq('id', id)
    for (const m of maxes) {
      if (!m.lift_name?.trim()) continue
      await supabase.from('client_maxes').upsert({
        client_id: id, lift_name: m.lift_name.trim(), max_weight: +m.max_weight || 0
      }, { onConflict: 'client_id,lift_name' })
    }
    if (rating.retention || rating.mindset || rating.notes) {
      await supabase.from('client_ratings').upsert({
        client_id: id, retention: rating.retention, mindset: rating.mindset, notes: rating.notes,
      }, { onConflict: 'client_id' })
    }
    setEditing(null); setSavedId(id); setTimeout(() => setSavedId(null), 2000)
    load()
  }

  async function togglePhotos(clientId) {
    if (photosFor === clientId) { setPhotosFor(null); return }
    setPhotosFor(clientId)
    if (timeline[clientId]) return
    const { data: checkins } = await supabase.from('checkins')
      .select('id, submitted_at, weight, photos, photo_urls')
      .eq('client_id', clientId).order('submitted_at', { ascending: false }).limit(30)
    const rows = []
    for (const c of checkins || []) {
      const entries = Array.isArray(c.photos) && c.photos.length
        ? c.photos
        : (c.photo_urls || []).map(pth => ({ label: '', path: pth }))
      if (!entries.length) continue
      const row = { date: c.submitted_at, weight: c.weight, Front: null, Side: null, Back: null, others: [] }
      for (const en of entries) {
        const { data } = await supabase.storage.from('checkin-photos').createSignedUrl(en.path, 3600)
        if (!data?.signedUrl) continue
        if (row[en.label] !== undefined && en.label) row[en.label] = data.signedUrl
        else row.others.push(data.signedUrl)
      }
      rows.push(row)
    }
    setTimeline(t => ({ ...t, [clientId]: rows }))
  }

  async function toggleDocs(clientId) {
    if (docsFor === clientId) { setDocsFor(null); return }
    setDocsFor(clientId)
    if (docs[clientId]) return
    const { data } = await supabase.from('client_documents').select('*').eq('client_id', clientId).order('uploaded_at', { ascending: false })
    setDocs(d => ({ ...d, [clientId]: data || [] }))
  }

  async function refreshDocs(clientId) {
    const { data } = await supabase.from('client_documents').select('*').eq('client_id', clientId).order('uploaded_at', { ascending: false })
    setDocs(d => ({ ...d, [clientId]: data || [] }))
  }

  async function uploadDoc(clientId) {
    if (!docForm.file || !docForm.title.trim()) { alert('Add a title and choose a PDF first.'); return }
    setDocUploading(true)
    const path = `${clientId}/${Date.now()}-${docForm.file.name}`
    const { error: upErr } = await supabase.storage.from('client-documents').upload(path, docForm.file)
    if (upErr) { alert('Upload failed: ' + upErr.message); setDocUploading(false); return }
    const { error } = await supabase.from('client_documents').insert({
      client_id: clientId, title: docForm.title.trim(), category: docForm.category, file_path: path, file_name: docForm.file.name,
    })
    if (error) { alert('Could not save: ' + error.message); setDocUploading(false); return }
    setDocForm({ title: '', category: 'Meal Plan', file: null })
    setDocFileKey(k => k + 1)
    setDocUploading(false)
    refreshDocs(clientId)
  }

  async function viewDoc(item) {
    const { data } = await supabase.storage.from('client-documents').createSignedUrl(item.file_path, 3600)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  async function deleteDoc(clientId, item) {
    if (!confirm(`Delete "${item.title}"?`)) return
    await supabase.storage.from('client-documents').remove([item.file_path])
    await supabase.from('client_documents').delete().eq('id', item.id)
    refreshDocs(clientId)
  }

  async function removeMax(i) {
    const m = maxes[i]
    if (m.id) await supabase.from('client_maxes').delete().eq('id', m.id)
    setMaxes(list => list.filter((_, j) => j !== i))
  }

  const filteredClients = clients
    .filter(c => planFilter === 'all' ? true : (c.plan || 'coaching') === planFilter)
    .filter(c => statusFilter === 'all' ? true : statusFilter === 'current' ? listStatus(c) !== 'exited' : listStatus(c) === statusFilter)
    .filter(c => ((c.full_name || '') + ' ' + (c.email || '')).toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (a.full_name ? 1 : 0) - (b.full_name ? 1 : 0))

  if (mode === 'table') return (
    <ClientsTable
      clients={clients.filter(c => (c.plan || 'coaching') !== 'group')}
      addPanel={<InviteClients onAdded={load} />}
      onTagsChanged={load}
      onEdit={c => { setMode('cards'); setSearch(c.full_name || c.email || ''); setStatusFilter('all'); setPlanFilter('all'); startEdit(c); window.scrollTo?.(0, 0) }}
    />
  )

  return (
    <div>
      <button className="btn-ghost" onClick={() => { setMode('table'); setEditing(null); setSearch('') }} style={{ marginBottom: 12 }}>← Back to client table</button>
      <div className="eyebrow">Roster</div>
      <h1 style={{ fontSize: 28, margin: '6px 0 6px' }}>Clients</h1>
      <p className="muted" style={{ fontSize: 14, marginBottom: 16 }}>
        Add clients with your sign-up link, or set them up yourself below.
      </p>
      <InviteClients onAdded={load} />

      {clients.some(c => !c.full_name) && (
        <div className="card" style={{ borderLeft: '3px solid var(--orange)', marginBottom: 16 }}>
          <strong style={{ fontSize: 13.5, color: 'var(--orange-hot)' }}>
            {clients.filter(c => !c.full_name).length} client(s) still need a name set
          </strong>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>Match the email under each one to who you invited, then hit Edit to fill in their name.</p>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {[
          { key: 'current', label: 'Current' },
          { key: 'active', label: 'Active' },
          { key: 'paused', label: 'Paused' },
          { key: 'exited', label: 'Archived' },
          { key: 'all', label: 'All' },
        ].map(f => {
          const n = f.key === 'all' ? clients.length : f.key === 'current' ? clients.filter(c => listStatus(c) !== 'exited').length : clients.filter(c => listStatus(c) === f.key).length
          return (
            <button key={f.key} className={statusFilter === f.key ? 'btn' : 'btn-ghost'}
              style={{ padding: '7px 14px', fontSize: 13 }} onClick={() => setStatusFilter(f.key)}>
              {f.label} ({n})
            </button>
          )
        })}
      </div>

      {clients.some(c => c.plan === 'group') && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          {[['coaching', '1:1 coaching'], ['group', 'Group members'], ['all', 'Everyone']].map(([k, l]) => (
            <button key={k} className={planFilter === k ? 'btn' : 'btn-ghost'} style={{ padding: '6px 12px', fontSize: 12.5 }} onClick={() => setPlanFilter(k)}>
              {l} ({(k === 'all' ? clients : clients.filter(c => (c.plan || 'coaching') === k)).filter(c => k !== 'group' || groupAccess(c)).length})
            </button>
          ))}
        </div>
      )}

      <input placeholder="Search by name or email…" value={search} onChange={e => setSearch(e.target.value)} style={{ marginBottom: 16 }} />

      {filteredClients.length === 0 && <div className="card muted">{clients.length === 0 ? 'No clients yet.' : 'No matches.'}</div>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {filteredClients.map(c => (
          <div className="card" key={c.id} id={`client-${c.id}`}>
            {editing === c.id ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <AvatarPicker userId={c.id} url={c.avatar_url} name={form.full_name || c.full_name} size={64}
                  onChange={u => setClients(cs => cs.map(x => (x.id === c.id ? { ...x, avatar_url: u } : x)))} />
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8 }}>
                  <input value={form.full_name} placeholder="Name" onChange={e => setForm({ ...form, full_name: e.target.value })} />
                  <select value={form.phase} onChange={e => setForm({ ...form, phase: e.target.value })}>
                    <option value="cut">Cut</option><option value="build">Build</option>
                    <option value="recomp">Recomp</option><option value="maintain">Maintain</option>
                  </select>
                </div>
                <div>
                  <label className="muted" style={{ fontSize: 11.5 }}>Email (also their login)</label>
                  <input type="email" value={form.email} placeholder="client@email.com" onChange={e => setForm({ ...form, email: e.target.value })} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div>
                    <label className="muted" style={{ fontSize: 11.5 }}>Status</label>
                    <select value={form.status} onChange={e => setForm({ ...form, status: e.target.value })}>
                      <option value="active">Active</option>
                      <option value="paused">Paused</option>
                      <option value="exited">Archived</option>
                    </select>
                  </div>
                  <div>
                    <label className="muted" style={{ fontSize: 11.5 }}>Check-in day (their reminder anchors to this)</label>
                    <select value={form.checkin_day === null ? '' : form.checkin_day} onChange={e => setForm({ ...form, checkin_day: e.target.value === '' ? null : +e.target.value })}>
                      <option value="">Not set — use rolling reminder</option>
                      {['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map((d, i) => (
                        <option key={i} value={i}>{d}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="muted" style={{ fontSize: 11.5 }}>Check-in frequency</label>
                    <select value={form.checkin_frequency || 'weekly'} onChange={e => setForm({ ...form, checkin_frequency: e.target.value })}>
                      {CHECKIN_FREQS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  </div>
                </div>
                <CheckinPreview form={form} last={lastCheckins[c.id]} />
                <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13.5, cursor: 'pointer' }}>
                  <input type="checkbox" checked={!!form.checkin_lock} onChange={e => setForm({ ...form, checkin_lock: e.target.checked })} style={{ width: 18, height: 18, marginTop: 2, flexShrink: 0 }} />
                  <span><strong>🔒 Lock logging when check-in is late</strong><span className="muted" style={{ display: 'block', fontSize: 12 }}>Once their check-in is a day late, Train, Eat and Log pause until it's submitted. For repeat offenders.</span></span>
                </label>
                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                  <span className="eyebrow" style={{ fontSize: 10 }}>Client details</span>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginTop: 6 }}>
                    <div>
                      <label className="muted" style={{ fontSize: 11.5 }}>Start date</label>
                      <input type="date" value={form.start_date} onChange={e => setForm({ ...form, start_date: e.target.value })} />
                    </div>
                    <div>
                      <label className="muted" style={{ fontSize: 11.5 }} title="Days before this don't count toward compliance">Compliance counts from</label>
                      <input type="date" value={form.compliance_start || ''} onChange={e => setForm({ ...form, compliance_start: e.target.value })} />
                      <button type="button" onClick={() => setForm({ ...form, compliance_start: localDateStr() })}
                        style={{ background: 'none', border: 'none', padding: 0, marginTop: 3, color: 'var(--orange-hot)', fontSize: 11.5, cursor: 'pointer', textDecoration: 'underline' }}>Restart from today</button>
                    </div>
                    <div>
                      <label className="muted" style={{ fontSize: 11.5 }}>Contract ends</label>
                      <input type="date" value={form.contract_ends} onChange={e => setForm({ ...form, contract_ends: e.target.value })} />
                    </div>
                    <div>
                      <label className="muted" style={{ fontSize: 11.5 }}>Split ends</label>
                      <input type="date" value={form.split_ends} onChange={e => setForm({ ...form, split_ends: e.target.value })} />
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr 1fr', gap: 8, marginTop: 8 }}>
                    <div>
                      <label className="muted" style={{ fontSize: 11.5 }}>Payment</label>
                      <select value={form.payment_type || ''} onChange={e => setForm({ ...form, payment_type: e.target.value })}>
                        <option value="">Not set</option>
                        {PAYMENT_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="muted" style={{ fontSize: 11.5 }}>{form.payment_type === 'pif' ? 'Amount paid ($)' : 'Amount ($)'}</label>
                      <input inputMode="decimal" placeholder="optional" value={form.payment_amount ?? ''} onChange={e => setForm({ ...form, payment_amount: e.target.value })} />
                    </div>
                    <div>
                      <label className="muted" style={{ fontSize: 11.5 }}>{form.payment_type === 'pif' ? 'Date paid' : form.payment_type ? 'A payment date' : 'Payment date'}</label>
                      <input type="date" value={form.payment_date} onChange={e => setForm({ ...form, payment_date: e.target.value })} />
                    </div>
                  </div>
                  {(form.payment_type === 'monthly' || form.payment_type === 'biweekly') && (
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                      {form.payment_date
                        ? <>Next payment: <strong style={{ color: 'var(--orange-hot)' }}>{new Date(nextPayment(form.payment_type, form.payment_date, localDateStr()) + 'T00:00:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</strong> · then every {form.payment_type === 'monthly' ? 'month on the same date' : '2 weeks'}, worked out automatically</>
                        : 'Pick any one of their payment dates (e.g. the first). Every next payment is worked out from it.'}
                    </div>
                  )}
                  <div style={{ marginTop: 8 }}>
                    <label className="muted" style={{ fontSize: 11.5 }}>Payment notes</label>
                    <input placeholder="e.g. autopay via Stripe, 6-month contract" value={form.payment_plan} onChange={e => setForm({ ...form, payment_plan: e.target.value })} />
                  </div>
                </div>

                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                  <span className="eyebrow" style={{ fontSize: 10 }}>Dashboard profile (shown on the client's Home)</span>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 8, marginTop: 6 }}>
                    <div><label className="muted" style={{ fontSize: 11.5 }}>Goal</label><input placeholder="e.g. Drop to 205 for TV" value={form.goal || ''} onChange={e => setForm({ ...form, goal: e.target.value })} /></div>
                    <div><label className="muted" style={{ fontSize: 11.5 }}>Goal weight (lb)</label><input inputMode="decimal" value={form.target_weight ?? ''} onChange={e => setForm({ ...form, target_weight: e.target.value })} /></div>
                    <div><label className="muted" style={{ fontSize: 11.5 }}>Age</label><input inputMode="numeric" value={form.age ?? ''} onChange={e => setForm({ ...form, age: e.target.value })} /></div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 8, marginTop: 8 }}>
                    <div><label className="muted" style={{ fontSize: 11.5 }}>Height (ft)</label><input inputMode="numeric" value={form.height_ft ?? ''} onChange={e => setForm({ ...form, height_ft: e.target.value })} /></div>
                    <div><label className="muted" style={{ fontSize: 11.5 }}>Height (in)</label><input inputMode="numeric" value={form.height_inch ?? ''} onChange={e => setForm({ ...form, height_inch: e.target.value })} /></div>
                    <div><label className="muted" style={{ fontSize: 11.5 }}>Steps target</label><input inputMode="numeric" value={form.steps_target ?? ''} onChange={e => setForm({ ...form, steps_target: e.target.value })} /></div>
                    <div><label className="muted" style={{ fontSize: 11.5 }}>Water (oz)</label><input inputMode="numeric" value={form.water_oz ?? ''} onChange={e => setForm({ ...form, water_oz: e.target.value })} /></div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, marginTop: 8 }}>
                    <div><label className="muted" style={{ fontSize: 11.5 }}>Injuries / limitations</label><input value={form.limitations || ''} onChange={e => setForm({ ...form, limitations: e.target.value })} /></div>
                    <div><label className="muted" style={{ fontSize: 11.5 }}>Phone</label><input type="tel" value={form.phone || ''} onChange={e => setForm({ ...form, phone: e.target.value })} /></div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, marginTop: 8 }}>
                    <div><label className="muted" style={{ fontSize: 11.5 }}>Event they're training for (countdown on their Home)</label><input placeholder="e.g. TV taping, show" value={form.event_name || ''} onChange={e => setForm({ ...form, event_name: e.target.value })} /></div>
                    <div><label className="muted" style={{ fontSize: 11.5 }}>Event date</label><input type="date" value={form.event_date || ''} onChange={e => setForm({ ...form, event_date: e.target.value })} /></div>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                  <input inputMode="numeric" value={form.protein_g} placeholder="Protein g" onChange={e => setForm({ ...form, protein_g: e.target.value })} />
                  <input inputMode="numeric" value={form.carbs_g} placeholder="Carbs g" onChange={e => setForm({ ...form, carbs_g: e.target.value })} />
                  <input inputMode="numeric" value={form.fat_g} placeholder="Fat g" onChange={e => setForm({ ...form, fat_g: e.target.value })} />
                  <input inputMode="numeric" value={form.calories} placeholder="Calories" onChange={e => setForm({ ...form, calories: e.target.value })} />
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span className="eyebrow" style={{ fontSize: 10 }}>Training maxes (for % work)</span>
                    <button className="btn-ghost" style={{ padding: '4px 10px', fontSize: 11 }}
                      onClick={() => setMaxes([...maxes, { lift_name: '', max_weight: '' }])}>+ Add lift</button>
                  </div>
                  {maxes.map((m, i) => (
                    <div key={i} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr auto', gap: 8, marginBottom: 6 }}>
                      <input placeholder="Lift (e.g. Squat)" value={m.lift_name} onChange={e => setMax(i, 'lift_name', e.target.value)} />
                      <input inputMode="decimal" placeholder="Max (lbs)" value={m.max_weight} onChange={e => setMax(i, 'max_weight', e.target.value)} />
                      <button className="btn-ghost" style={{ color: 'var(--red)' }} onClick={() => removeMax(i)}>✕</button>
                    </div>
                  ))}
                  {maxes.length === 0 && <p className="muted" style={{ fontSize: 13 }}>No maxes on file. Lift names must match the "Based on lift" field in programs.</p>}

                  <div style={{ background: 'var(--steel)', borderRadius: 8, padding: 10, marginTop: 10 }}>
                    <span className="eyebrow" style={{ fontSize: 10 }}>1RM estimator (Epley formula)</span>
                    <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr 1fr auto', gap: 6, marginTop: 6 }}>
                      <input placeholder="Lift name" value={rm.lift} onChange={e => setRm({ ...rm, lift: e.target.value })} style={{ padding: '6px 8px', fontSize: 12.5 }} />
                      <input inputMode="decimal" placeholder="Weight lifted" value={rm.weight} onChange={e => setRm({ ...rm, weight: e.target.value })} style={{ padding: '6px 8px', fontSize: 12.5 }} />
                      <input inputMode="numeric" placeholder="Reps (≤10)" value={rm.reps} onChange={e => setRm({ ...rm, reps: e.target.value })} style={{ padding: '6px 8px', fontSize: 12.5 }} />
                      <button className="btn-ghost" style={{ padding: '6px 10px', fontSize: 12 }}
                        onClick={() => {
                          const w = +rm.weight, r = +rm.reps
                          if (!w || !r) return
                          const est = Math.round(w * (1 + r / 30))
                          if (!rm.lift.trim()) { alert(`Estimated 1RM: ${est} lbs`); return }
                          setMaxes(m => {
                            const idx = m.findIndex(x => x.lift_name.toLowerCase() === rm.lift.trim().toLowerCase())
                            if (idx >= 0) return m.map((x,i) => i === idx ? { ...x, max_weight: est } : x)
                            return [...m, { lift_name: rm.lift.trim(), max_weight: est }]
                          })
                          setRm({ lift: '', weight: '', reps: '' })
                        }}>Estimate → fill above</button>
                    </div>
                    {(+rm.weight && +rm.reps) ? <p className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>≈ {Math.round(+rm.weight * (1 + (+rm.reps) / 30))} lbs — hit Save below to store it</p> : null}
                  </div>
                </div>

                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                  <span className="eyebrow" style={{ fontSize: 10 }}>Starting macros calculator</span>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 8, marginTop: 8 }}>
                    <input inputMode="decimal" placeholder="Weight lbs" value={calc.weightLbs} onChange={e => setCalc({ ...calc, weightLbs: e.target.value })} />
                    <input inputMode="numeric" placeholder="Age" value={calc.age} onChange={e => setCalc({ ...calc, age: e.target.value })} />
                    <select value={calc.sex} onChange={e => setCalc({ ...calc, sex: e.target.value })}>
                      <option value="male">Male</option><option value="female">Female</option>
                    </select>
                    <input inputMode="numeric" placeholder="Ht ft" value={calc.hft} onChange={e => setCalc({ ...calc, hft: e.target.value })} />
                    <input inputMode="numeric" placeholder="Ht in" value={calc.hin} onChange={e => setCalc({ ...calc, hin: e.target.value })} />
                    <input inputMode="numeric" placeholder="BF% (opt)" value={calc.bf} onChange={e => setCalc({ ...calc, bf: e.target.value })} />
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr auto', gap: 8, marginTop: 8 }}>
                    <select value={calc.activity} onChange={e => setCalc({ ...calc, activity: e.target.value })}>
                      <option value="lifting-only">Lifting only — 3–4x/wk, no matches</option>
                      <option value="light-schedule">Light schedule — lifting + 1 match/wk</option>
                      <option value="working-talent">Working talent — lifting + weekly TV/matches + travel</option>
                      <option value="heavy-schedule">Heavy schedule — multiple matches/wk + training</option>
                    </select>
                    <select value={calc.goal} onChange={e => setCalc({ ...calc, goal: e.target.value })}>
                      <option value="cut">Cut</option><option value="recomp">Recomp</option><option value="build">Build</option>
                    </select>
                    <button className="btn-ghost" onClick={runCalc}>Calculate</button>
                  </div>
                  {calcResult && !calcResult.error && (
                    <div style={{ background: 'var(--steel)', borderRadius: 8, padding: '10px 12px', marginTop: 8 }}>
                      <div style={{ fontSize: 14, fontWeight: 700 }}>
                        Maintenance {calcResult.tdee} kcal → Start <span style={{ color: 'var(--orange-hot)' }}>{calcResult.target} kcal</span> · P {calcResult.protein} / C {calcResult.carbs} / F {calcResult.fat}
                      </div>
                      {calcResult.notes.map((n, i) => <div key={i} className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>{n}</div>)}
                      <button className="btn" style={{ padding: '8px 16px', fontSize: 12, marginTop: 8 }} onClick={applyCalc}>Apply to targets ↑</button>
                    </div>
                  )}
                  {calcResult?.error && <div style={{ color: 'var(--red)', fontSize: 13, marginTop: 6 }}>{calcResult.error}</div>}
                </div>

                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                  <span className="eyebrow" style={{ fontSize: 10 }}>Health Points — your read (not auto-computed)</span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                    {[['retention', 'Retention — intent to continue'], ['mindset', 'Mindset — awareness of blocks']].map(([key, label]) => (
                      <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 12.5, minWidth: 190 }}>{label}</span>
                        {['red','yellow','green'].map(color => (
                          <button key={color} onClick={() => setRating(r => ({ ...r, [key]: r[key] === color ? null : color }))}
                            style={{
                              width: 20, height: 20, borderRadius: '50%',
                              background: color === 'red' ? '#D64545' : color === 'yellow' ? '#E0B23E' : '#4CAF6D',
                              border: rating[key] === color ? '2px solid #fff' : '2px solid transparent',
                              opacity: rating[key] && rating[key] !== color ? 0.35 : 1,
                            }} title={color} />
                        ))}
                      </div>
                    ))}
                  </div>
                  <textarea rows="2" placeholder="Notes on where they're at (optional)" value={rating.notes} onChange={e => setRating({ ...rating, notes: e.target.value })} style={{ marginTop: 8 }} />
                </div>

                {leadHistory[c.id] && (
                  <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                    <span className="eyebrow" style={{ fontSize: 10 }}>Before they signed up</span>
                    <div style={{ fontSize: 12.5, marginTop: 6 }}>
                      {leadHistory[c.id].lead.source && <div className="muted">Came from: {leadHistory[c.id].lead.source}</div>}
                      {leadHistory[c.id].lead.notes && <div style={{ marginTop: 4 }}>{leadHistory[c.id].lead.notes}</div>}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 8 }}>
                      {leadHistory[c.id].activity.map(a => (
                        <div key={a.id} style={{ fontSize: 12, display: 'flex', gap: 8 }}>
                          <span className="muted" style={{ minWidth: 62, flexShrink: 0 }}>
                            {new Date(a.occurred_at).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                          </span>
                          <span style={{ color: a.kind === 'stage_change' ? 'var(--muted)' : undefined }}>{a.body}</span>
                        </div>
                      ))}
                      {leadHistory[c.id].activity.length === 0 && (
                        <div className="muted" style={{ fontSize: 12 }}>Nothing was logged before they converted.</div>
                      )}
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button className="btn" style={{ padding: '10px 18px', fontSize: 13 }} onClick={() => save(c.id)}>Save</button>
                  <button className="btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
                  <button className="btn-ghost" onClick={() => deleteClient(c)}
                    style={{ marginLeft: 'auto', color: 'var(--red)', borderColor: 'rgba(214,69,69,0.5)', fontSize: 12.5 }}>Delete client…</button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Avatar url={c.avatar_url} name={c.full_name || c.email} size={44} />
                <div>
                  <strong style={{ fontSize: 16, color: c.full_name ? undefined : 'var(--orange-hot)' }}>{c.full_name || 'Needs a name'}</strong>
                  {c.status && c.status !== 'active' && (
                    <span style={{
                      fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: .5,
                      marginLeft: 8, padding: '2px 8px', borderRadius: 20,
                      background: 'var(--steel)', color: c.status === 'exited' ? 'var(--red)' : 'var(--orange-hot)',
                    }}>{c.status === 'exited' ? 'archived' : c.status}</span>
                  )}
                  {c.plan === 'group' && <span style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: .5, marginLeft: 8, padding: '2px 8px', borderRadius: 20, background: 'rgba(74,155,209,.18)', color: '#4A9BD1' }}>group</span>}
                  {c.plan === 'group' && (paymentFailed(c) || !groupAccess(c)) && <span style={{ fontSize: 12, fontWeight: 800, marginLeft: 8, color: STATUS_STYLE[memberState(c)][1] }}>{STATUS_STYLE[memberState(c)][0]}</span>}
                  {c.email && <div className="muted" style={{ fontSize: 12.5, marginTop: 1 }}>{c.email}</div>}
                  <div className="muted" style={{ fontSize: 13, marginTop: 3, textTransform: 'capitalize' }}>
                    {c.phase} · P {c.protein_g} / C {c.carbs_g} / F {c.fat_g} · {c.calories} kcal
                  </div>
                  <div style={{ fontSize: 12.5, marginTop: 3 }}>
                    <span className="muted">Program: </span>
                    {programs[c.id] ? <strong style={{ fontWeight: 700 }}>{programs[c.id].label}</strong> : <span className="muted">None assigned</span>}
                  </div>
                  <NextCheckinLine c={c} last={lastCheckins[c.id]} assigns={assigns} />
                  {(c.start_date || c.payment_plan || c.payment_date || c.payment_type || c.contract_ends || c.split_ends) && (
                    <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                      {(() => { const d = daysToPayment(c, localDateStr()); return d !== null && d <= 3 ? <span style={{ color: 'var(--orange-hot)', fontWeight: 800 }}>{d === 0 ? 'Payment due today · ' : d === 1 ? 'Payment due tomorrow · ' : `Payment in ${d} days · `}</span> : null })()}
                      {[
                        c.start_date && `Started ${new Date(c.start_date + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`,
                        paymentSummary(c, localDateStr()),
                        c.contract_ends && `Contract ends ${new Date(c.contract_ends + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`,
                        c.split_ends && `Split ends ${new Date(c.split_ends + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`,
                      ].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Link to={`/coach/day/${c.id}`} className="btn" style={{ textDecoration: 'none', display: 'inline-block' }}>Day view</Link>
                  <Link to={`/coach/logs/${c.id}`} className="btn-ghost" style={{ textDecoration: 'none', display: 'inline-block' }}>View Logs</Link>
                  <Link to={`/coach/review/${c.id}`} className="btn" style={{ textDecoration: 'none', display: 'inline-block' }}>Week review</Link>
                  <Link to={`/coach/nutrition/${c.id}`} className="btn-ghost" style={{ textDecoration: 'none', display: 'inline-block' }}>Nutrition</Link>
                  <Link to={`/coach/health/${c.id}`} className="btn-ghost" style={{ textDecoration: 'none', display: 'inline-block' }}>Supplements · Bloodwork · Cardio · Habits</Link>
                  <a href={`/coach/print/${c.id}`} target="_blank" rel="noreferrer" className="btn-ghost" style={{ textDecoration: 'none', display: 'inline-block' }}>Print summary</a>
                  <button className="btn-ghost" onClick={() => resetPassword(c)}>Reset password</button>
                  <Link to={`/coach/body/${c.id}`} className="btn-ghost" style={{ textDecoration: 'none', display: 'inline-block' }}>Measurements · Photos</Link>
                  <button className="btn-ghost" onClick={() => togglePhotos(c.id)}>
                    {photosFor === c.id ? 'Hide photos' : 'Photos'}
                  </button>
                  <button className="btn-ghost" onClick={() => toggleDocs(c.id)}>
                    {docsFor === c.id ? 'Hide documents' : 'Documents'}
                  </button>
                  {c.status === 'exited'
                    ? <button className="btn-ghost" onClick={() => setArchived(c, false)}>Restore</button>
                    : <button className="btn-ghost" onClick={() => setArchived(c, true)} style={{ color: 'var(--muted)' }}>Archive</button>}
                  <button className="btn-ghost" onClick={() => startEdit(c)}>
                    {savedId === c.id ? 'Saved ✓' : 'Edit'}
                  </button>
                </div>
              </div>
            )}

            {photosFor === c.id && (
              <div style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
                {!timeline[c.id] && <p className="muted" style={{ fontSize: 13 }}>Loading photos…</p>}
                {timeline[c.id]?.length === 0 && <p className="muted" style={{ fontSize: 13 }}>No progress photos yet.</p>}
                {timeline[c.id]?.length > 0 && (
                  <div style={{ overflowX: 'auto' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '110px repeat(3, minmax(170px, 1fr))', gap: 10, minWidth: 680 }}>
                      <div className="eyebrow" style={{ fontSize: 10, alignSelf: 'end' }}>Check-in</div>
                      {['Front', 'Side', 'Back'].map(l => <div key={l} className="eyebrow" style={{ fontSize: 10, alignSelf: 'end' }}>{l}</div>)}
                      {timeline[c.id].map((row, i) => (
                        <FragmentRow key={i} row={row} />
                      ))}
                    </div>
                  </div>
                )}
                {timeline[c.id]?.some(r => r.others.length > 0) && (
                  <div style={{ marginTop: 10 }}>
                    <div className="eyebrow" style={{ fontSize: 10, marginBottom: 6 }}>Unlabeled (older check-ins)</div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {timeline[c.id].flatMap(r => r.others).map((u, i) => (
                        <a key={i} href={u} target="_blank" rel="noreferrer"><img className="thumb" src={u} alt="progress" style={{ height: 150, borderRadius: 8 }} /></a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {docsFor === c.id && (
              <div style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
                <span className="eyebrow" style={{ fontSize: 10 }}>Upload a document (meal plan, program, etc.)</span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8, marginBottom: 16 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8 }}>
                    <input placeholder="Title (e.g. Meal Plan — Cut Phase)" value={docForm.title} onChange={e => setDocForm({ ...docForm, title: e.target.value })} />
                    <select value={docForm.category} onChange={e => setDocForm({ ...docForm, category: e.target.value })}>
                      <option value="Meal Plan">Meal Plan</option>
                      <option value="Training Program">Training Program</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <input key={docFileKey} type="file" accept="application/pdf" onChange={e => setDocForm({ ...docForm, file: e.target.files?.[0] || null })} />
                  <button className="btn" style={{ alignSelf: 'flex-start', padding: '9px 18px', fontSize: 12.5 }} disabled={docUploading} onClick={() => uploadDoc(c.id)}>
                    {docUploading ? 'Uploading…' : 'Upload'}
                  </button>
                </div>

                {!docs[c.id] && <p className="muted" style={{ fontSize: 13 }}>Loading…</p>}
                {docs[c.id]?.length === 0 && <p className="muted" style={{ fontSize: 13 }}>No documents yet.</p>}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {(docs[c.id] || []).map(d => (
                    <div key={d.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, background: 'var(--steel)', borderRadius: 8, padding: '10px 12px' }}>
                      <div style={{ cursor: 'pointer' }} onClick={() => viewDoc(d)}>
                        <strong style={{ fontSize: 13.5 }}>{d.title}</strong>
                        <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>{d.category} · {new Date(d.uploaded_at).toLocaleDateString()}</div>
                      </div>
                      <button className="btn-ghost" style={{ color: 'var(--red)', padding: '4px 10px', fontSize: 11, whiteSpace: 'nowrap' }} onClick={() => deleteDoc(c.id, d)}>Delete</button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}


function FragmentRow({ row }) {
  const d = new Date(row.date)
  return (
    <>
      <div style={{ fontSize: 12.5, alignSelf: 'start', paddingTop: 4 }}>
        <strong>{d.toLocaleDateString()}</strong>
        {row.weight && <div className="muted" style={{ fontSize: 11.5 }}>{row.weight} lbs</div>}
      </div>
      {['Front', 'Side', 'Back'].map(l => (
        <div key={l}>
          {row[l]
            ? <a href={row[l]} target="_blank" rel="noreferrer"><img className="thumb" src={row[l]} alt={l} style={{ width: '100%', borderRadius: 8, display: 'block' }} /></a>
            : <div style={{ background: 'var(--steel)', borderRadius: 6, height: 60, display: 'grid', placeItems: 'center', color: 'var(--muted)', fontSize: 11 }}>—</div>}
        </div>
      ))}
    </>
  )
}

// Update 177: the coach can see each client's next check-in date.
function outlookFor(p, last) {
  return checkinOutlook({ checkinDay: p.checkin_day, frequency: p.checkin_frequency, lastCheckin: last || null, today: localDateStr(), startDate: p.start_date || null })
}

function NextCheckinLine({ c, last, assigns }) {
  if (c.plan === 'group') return null
  if (onPause(c, assigns)) return <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>Next check-in: paused · nothing due until you set them back to Active or resume their program</div>
  const o = outlookFor(c, last)
  const rotation = [freqLabel(c.checkin_frequency).replace(/ \(.*\)/, ''), c.checkin_day != null ? WEEKDAYS[c.checkin_day] + 's' : null].filter(Boolean).join(' · ')
  if (!o) return <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>Next check-in: — <span style={{ fontSize: 12 }}>(set a check-in day or start date)</span></div>
  const color = o.status === 'late' ? 'var(--red)' : o.status === 'today' ? 'var(--orange-hot)' : undefined
  const when = o.status === 'late' ? `was due ${shortDate(o.due)} · ${o.late} day${o.late === 1 ? '' : 's'} late`
    : o.status === 'today' ? 'today' : o.status === 'tomorrow' ? `tomorrow, ${shortDate(o.due)}` : `${shortDate(o.due)} · in ${o.inDays} days`
  return (
    <div style={{ fontSize: 12.5, marginTop: 3 }}>
      <span className="muted">Next check-in: </span>
      <strong style={{ fontWeight: 700, color }}>{when}</strong>
      <span className="muted"> · {rotation}</span>
    </div>
  )
}

function CheckinPreview({ form, last }) {
  const o = outlookFor(form, last)
  return (
    <div style={{ fontSize: 13, background: 'var(--steel)', borderRadius: 8, padding: '8px 12px' }}>
      {o ? (
        <>
          <span className="muted">With this rotation, next check-in: </span>
          <strong style={{ color: o.status === 'late' ? 'var(--red)' : 'var(--orange-hot)' }}>
            {o.status === 'late' ? `${shortDate(o.due)} (${o.late} day${o.late === 1 ? '' : 's'} late)` : o.status === 'today' ? `today, ${shortDate(o.due)}` : shortDate(o.due)}
          </strong>
          <span className="muted"> · then {o.upcoming.map(shortDate).join(', ')}</span>
          {last && <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>Last check-in received {shortDate(last)}. Changes apply once you save.</div>}
        </>
      ) : <span className="muted">Pick a check-in day (or set a start date) to see their next check-in date.</span>}
    </div>
  )
}
