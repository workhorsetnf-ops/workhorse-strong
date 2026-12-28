import { useEffect, useState, useMemo } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { ChevronDown, Pencil, Plus, Search, Video } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import ViewOnlyBanner from '../../components/ViewOnlyBanner'
import { supabase } from '../../lib/supabase'
import FoodLibrary from './FoodLibrary'
import RoutineLibrary from './RoutineLibrary'
import MetricTests from '../MetricTests'
import RowMenu from '../../components/RowMenu'
import SwapEditor from './SwapEditor'
import AutoSwaps from './AutoSwaps'
import { callApi } from '../../lib/push'
import VideoFinder from './VideoFinder'
import LibraryDuplicates from './LibraryDuplicates'
import LibraryUnused from './LibraryUnused'
import LibraryIcons from './LibraryIcons'
import { findLibraryDuplicates } from '../../lib/exmatch'
import { matchProgramExercises, findUnmatched, confidence } from '../../lib/exmatch'

const EMPTY_EX = { name: '', category: '', metric: 'reps', video_url: '', notes: '', icon_url: '' }
const EMPTY_COND = { name: '', format: '', instructions: '', video_url: '' }
const EMPTY_LIFE = { name: '', category: '', instructions: '', video_url: '', tracking_type: 'yesno', reminder_time: '' }
const TRACK_LABEL = { count: 'Count', time: 'Time', yesno: 'Yes / No', scale: 'Quality 1–10' }

// Update 235: each library is its own page in the Index menu, like CoachRx
const PAGES = {
  exercises: ['Exercises', 'Use the exercise index to add demo videos for your clients.', 'Add exercise'],
  warmups: ['Warm-ups', 'Saved warm-ups you can load into any workout.', 'Add warm-up'],
  cooldowns: ['Cool-downs', 'Saved cool-downs you can load into any workout.', 'Add cool-down'],
  conditioning: ['Conditioning', 'Conditioning sessions ready to drop into a program.', 'Add conditioning'],
  metrics: ['Metric groups', 'The tests every client can log, grouped. Results live on each client’s page.'],
  lifestyle: ['Lifestyle Rx', 'Habits and daily targets you can prescribe.', 'Add lifestyle Rx'],
  foods: ['Foods', 'Foods you and your clients can pick when logging or building meal plans.'],
}

export default function CoachLibrary() {
  const { tab = 'exercises' } = useParams()
  return PAGES[tab] ? <LibraryPage key={tab} tab={tab} /> : <Navigate to="/coach/library" replace />
}

function LibraryPage({ tab }) {
  const { programsLocked: locked } = useAuth()   // assistants: view only, except Foods (Update 179)
  const [adding, setAdding] = useState(false)   // the add/edit form is open
  const [desc, setDesc] = useState(false)       // Exercise name sorted Z to A
  const [items, setItems] = useState([])
  const [uploadingIcon, setUploadingIcon] = useState(false)
  const [pushingId, setPushingId] = useState(null)
  const [alts, setAlts] = useState([])
  const [swapItem, setSwapItem] = useState(null)
  const [matchPanel, setMatchPanel] = useState(null) // { rows:[unmatched + pick/ticked], fields, busy }
  const [scanning, setScanning] = useState(false)
  const [finder, setFinder] = useState(null) // exercises to find videos for, one at a time (Update 163)
  const [finderNote, setFinderNote] = useState('')
  const [dupesOpen, setDupesOpen] = useState(false) // Update 171
  const [unusedOpen, setUnusedOpen] = useState(false) // Update 172
  const [iconsOpen, setIconsOpen] = useState(false) // Update 176: bulk icons
  const dupeCount = useMemo(() => findLibraryDuplicates(items).length, [items])
  const [pushPanel, setPushPanel] = useState(null)   // { item, groups, picked:Set(name), fields:{icon_url,video_url}, rename }
  const [cond, setCond] = useState([])
  const [life, setLife] = useState([])
  const [q, setQ] = useState('')
  const [form, setForm] = useState(EMPTY_EX)
  const [condForm, setCondForm] = useState(EMPTY_COND)
  const [lifeForm, setLifeForm] = useState(EMPTY_LIFE)
  const [editingId, setEditingId] = useState(null)

  async function load() {
    const [{ data: e }, { data: c }, { data: l }] = await Promise.all([
      supabase.from('exercise_library').select('*').order('name'),
      supabase.from('conditioning_library').select('*').order('name'),
      supabase.from('lifestyle_library').select('*').order('name'),
    ])
    setItems(e || []); setCond(c || []); setLife(l || [])
    const { data: al, error: alErr } = await supabase.from('exercise_alternatives').select('*')
    setAlts(alErr ? [] : al || [])
  }
  useEffect(() => { load() }, [])

  // ---- exercises ----
  async function uploadIcon(file) {
    if (!file) return
    setUploadingIcon(true)
    const path = `${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from('exercise-icons').upload(path, file)
    if (error) { alert('Upload failed: ' + error.message); setUploadingIcon(false); return }
    const { data } = supabase.storage.from('exercise-icons').getPublicUrl(path)
    setForm(f => ({ ...f, icon_url: data.publicUrl }))
    setUploadingIcon(false)
  }

  async function saveEx() {
    if (!form.name.trim()) return
    const row = { name: form.name.trim(), category: form.category.trim(), metric: form.metric, video_url: form.video_url.trim(), notes: form.notes.trim(), icon_url: form.icon_url || null }
    if (editingId) await supabase.from('exercise_library').update(row).eq('id', editingId)
    else {
      const { data: made } = await supabase.from('exercise_library').insert(row).select('id').maybeSingle()
      if (made?.id) fillSwapsFor([made.id])
    }
    setForm(EMPTY_EX); setEditingId(null); setAdding(false); load()
  }
  // New exercise: Claude picks its swaps in the background (Update 187).
  function fillSwapsFor(ids) {
    callApi('/api/swaps-ai', { ids }).then(r => { if (r.added) load() }).catch(() => {})
  }
  async function removeEx(id) {
    if (!confirm('Remove from library? (Programs already using it are unaffected.)')) return
    await supabase.from('exercise_library').delete().eq('id', id)
    if (editingId === id) { setEditingId(null); setForm(EMPTY_EX) }
    load()
  }
  // Copy a library exercise's icon/video onto program exercises. Program
  // exercises keep their own copy, so this is how media added to the library
  // reaches programs built before it. Names are matched ignoring capitals,
  // spacing and punctuation; if a program spells it differently, close
  // matches are offered to pick from instead of silently updating nothing.
  async function pushEverywhere(item, field) {
    setPushingId(`${item.id}:${field}`)
    const rows = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('program_exercises').select('id, name').range(from, from + 999)
      if (error) { setPushingId(null); alert('Could not load program exercises: ' + error.message); return }
      rows.push(...(data || []))
      if (!data || data.length < 1000) break
    }
    setPushingId(null)
    const { exact, similar } = matchProgramExercises(item.name, rows)
    setPushPanel({
      item, exact, similar,
      picked: new Set(exact.map(g => g.name)),
      fields: { icon_url: false, video_url: false, [field]: true },
      rename: false, busy: false,
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function applyPush() {
    const p = pushPanel
    const groups = [...p.exact, ...p.similar].filter(g => p.picked.has(g.name))
    const ids = groups.flatMap(g => g.ids)
    const patch = {}
    if (p.fields.icon_url && p.item.icon_url) patch.icon_url = p.item.icon_url
    if (p.fields.video_url && p.item.video_url) patch.video_url = p.item.video_url
    if (p.rename) patch.name = p.item.name
    if (!ids.length || !Object.keys(patch).length) return
    setPushPanel({ ...p, busy: true })
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase.from('program_exercises').update(patch).in('id', ids.slice(i, i + 200))
      if (error) { setPushPanel({ ...p, busy: false }); alert('Could not apply: ' + error.message); return }
    }
    setPushPanel(null)
    alert(`Done. Updated ${ids.length} exercise${ids.length === 1 ? '' : 's'} across your programs.`)
  }

  // Bulk clean-up: every program exercise name that isn't in the library,
  // each paired with its most likely library exercise. Applying renames them
  // to the library name and copies the library icon/video, so typed-in
  // exercises become "library" exercises without editing them one by one.
  async function scanUnmatched() {
    setScanning(true)
    const rows = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('program_exercises').select('id, name, kind').range(from, from + 999)
      if (error) { setScanning(false); alert('Could not load program exercises: ' + error.message); return }
      rows.push(...(data || []))
      if (!data || data.length < 1000) break
    }
    setScanning(false)
    const list = findUnmatched(rows.filter(r => r.kind !== 'conditioning'), items).map(u => ({
      ...u, pick: u.best ? u.best.id : '', ticked: !!u.best && confidence(u.score) === 'high',
    }))
    setMatchPanel({ rows: list, fields: { icon_url: true, video_url: true }, busy: false, done: null })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function applyMatches() {
    const m = matchPanel
    const chosen = m.rows.filter(r => r.ticked && r.pick)
    if (!chosen.length) return
    setMatchPanel({ ...m, busy: true })
    const byLib = new Map()
    for (const r of chosen) {
      if (!byLib.has(r.pick)) byLib.set(r.pick, [])
      byLib.get(r.pick).push(...r.ids)
    }
    let n = 0
    for (const [libId, ids] of byLib) {
      const lib = items.find(i => i.id === libId)
      if (!lib) continue
      const patch = { name: lib.name }
      if (m.fields.icon_url && lib.icon_url) patch.icon_url = lib.icon_url
      if (m.fields.video_url && lib.video_url) patch.video_url = lib.video_url
      for (let i = 0; i < ids.length; i += 200) {
        const { error } = await supabase.from('program_exercises').update(patch).in('id', ids.slice(i, i + 200))
        if (error) { setMatchPanel({ ...m, busy: false }); alert(`Stopped after ${n} updates: ${error.message}`); return }
        n += Math.min(200, ids.length - i)
      }
    }
    const done = new Set(chosen.map(r => r.name))
    setMatchPanel({ ...m, rows: m.rows.filter(r => !done.has(r.name)), busy: false, done: { exercises: n, names: chosen.length } })
  }

  // No library match at all: add the program's spelling to the library as-is.
  async function addUnmatchedToLibrary(row) {
    const { data: made, error } = await supabase.from('exercise_library').insert({ name: row.name.trim() }).select('id').maybeSingle()
    if (error) { alert('Could not add: ' + error.message); return }
    if (made?.id) fillSwapsFor([made.id])
    setMatchPanel(m => ({ ...m, rows: m.rows.filter(r => r.name !== row.name) }))
    load()
  }

  function editEx(i) {
    setEditingId(i.id)
    setAdding(true)
    setForm({ name: i.name, category: i.category || '', metric: i.metric || 'reps', video_url: i.video_url || '', notes: i.notes || '', icon_url: i.icon_url || '' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // ---- conditioning ----
  async function saveCond() {
    if (!condForm.name.trim()) return
    const row = { name: condForm.name.trim(), format: condForm.format.trim(), instructions: condForm.instructions.trim(), video_url: condForm.video_url.trim() }
    if (editingId) await supabase.from('conditioning_library').update(row).eq('id', editingId)
    else await supabase.from('conditioning_library').insert(row)
    setCondForm(EMPTY_COND); setEditingId(null); setAdding(false); load()
  }
  async function removeCond(id) {
    if (!confirm('Remove from conditioning library?')) return
    await supabase.from('conditioning_library').delete().eq('id', id)
    if (editingId === id) { setEditingId(null); setCondForm(EMPTY_COND) }
    load()
  }
  function editCond(i) {
    setEditingId(i.id)
    setAdding(true)
    setCondForm({ name: i.name, format: i.format || '', instructions: i.instructions || '', video_url: i.video_url || '' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // ---- lifestyle ----
  async function saveLife() {
    if (!lifeForm.name.trim()) return
    const row = { name: lifeForm.name.trim(), category: lifeForm.category.trim(), instructions: lifeForm.instructions.trim(), video_url: lifeForm.video_url.trim(), tracking_type: lifeForm.tracking_type, reminder_time: lifeForm.reminder_time.trim() }
    if (editingId) await supabase.from('lifestyle_library').update(row).eq('id', editingId)
    else await supabase.from('lifestyle_library').insert(row)
    setLifeForm(EMPTY_LIFE); setEditingId(null); setAdding(false); load()
  }
  async function removeLife(id) {
    if (!confirm('Remove from lifestyle library?')) return
    await supabase.from('lifestyle_library').delete().eq('id', id)
    if (editingId === id) { setEditingId(null); setLifeForm(EMPTY_LIFE) }
    load()
  }
  function editLife(i) {
    setEditingId(i.id)
    setAdding(true)
    setLifeForm({ name: i.name, category: i.category || '', instructions: i.instructions || '', video_url: i.video_url || '', tracking_type: i.tracking_type || 'yesno', reminder_time: i.reminder_time || '' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const filteredLife = life.filter(i => (i.name + ' ' + i.category + ' ' + i.instructions).toLowerCase().includes(q.toLowerCase()))
  const filteredEx = items.filter(i => (i.name + ' ' + i.category).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }) * (desc ? -1 : 1))
  const filteredCond = cond.filter(i => (i.name + ' ' + i.format + ' ' + i.instructions).toLowerCase().includes(q.toLowerCase()))
  const categories = [...new Set(items.map(i => i.category).filter(Boolean))].sort()
  const metricLabel = { reps: 'Reps', time: 'Time', distance: 'Distance' }

  const [title, sub, addLabel] = PAGES[tab]
  const readOnly = locked && !['foods', 'metrics'].includes(tab)
  const top = () => window.scrollTo({ top: 0, behavior: 'smooth' })
  const swapsOf = i => alts.filter(a => a.library_id === i.id).length
  const noVideo = items.filter(i => !i.video_url)

  return (
    <div className="rx-panel rx-index">
      <div className="rx-index-head">
        <div><h1>{title}</h1><p className="muted">{sub}</p></div>
        {addLabel && !locked && <button className="btn" onClick={() => { setEditingId(null); setForm(EMPTY_EX); setCondForm(EMPTY_COND); setLifeForm(EMPTY_LIFE); setAdding(v => !v || !!editingId) }}><Plus size={16} /> {addLabel}</button>}
      </div>
      {readOnly && <ViewOnlyBanner what="The exercise, conditioning, lifestyle and warm-up libraries" also="Foods is open to you." />}
      <div className={readOnly ? 'view-only' : undefined}>

      {matchPanel && tab === 'exercises' && <MatchPanel m={matchPanel} setM={setMatchPanel} library={items} apply={applyMatches} addToLib={addUnmatchedToLibrary} />}
      {pushPanel && <PushPanel p={pushPanel} setP={setPushPanel} apply={applyPush} />}
      {finder && tab === 'exercises' && (
        <VideoFinder key={finder.key} queue={finder.queue}
          onSaved={(id, url) => setItems(list => list.map(x => (x.id === id ? { ...x, video_url: url } : x)))}
          onClose={n => { setFinder(null); setFinderNote(n ? `Saved ${n} video${n === 1 ? '' : 's'}.` : ''); load() }} />
      )}
      {iconsOpen && tab === 'exercises' && (
        <LibraryIcons library={items} onClose={() => setIconsOpen(false)}
          onDone={({ done, placed }) => { setIconsOpen(false); setFinderNote(`Uploaded ${done} icon${done === 1 ? '' : 's'}${placed ? ` and added ${done === 1 ? 'it' : 'them'} to ${placed} program exercise${placed === 1 ? '' : 's'}` : ''}.`); load() }} />
      )}
      {unusedOpen && tab === 'exercises' && (
        <LibraryUnused library={items} onClose={() => setUnusedOpen(false)}
          onDone={n => { setUnusedOpen(false); setFinderNote(n ? `Deleted ${n} unused exercise${n === 1 ? '' : 's'}.` : ''); load() }} />
      )}
      {dupesOpen && tab === 'exercises' && (
        <LibraryDuplicates library={items} onClose={() => setDupesOpen(false)}
          onDone={n => { setDupesOpen(false); setFinderNote(n ? `Merged ${n} duplicate group${n === 1 ? '' : 's'}.` : ''); load() }} />
      )}
      {finderNote && tab === 'exercises' && !finder && <p style={{ fontSize: 13, color: 'var(--green)', margin: '0 0 12px' }}>{finderNote}</p>}
      {tab === 'exercises' && !locked && <AutoSwaps library={items} alts={alts} onChange={load} />}
      {swapItem && tab === 'exercises' && <SwapEditor item={swapItem} library={items} alts={alts} onChange={load} onClose={() => setSwapItem(null)} />}
      {tab === 'foods' && <FoodLibrary />}
      {(tab === 'warmups' || tab === 'cooldowns') && <RoutineLibrary kind={tab === 'warmups' ? 'warmup' : 'cooldown'} adding={adding} setAdding={setAdding} />}
      {tab === 'metrics' && <MetricTests coach />}

      {tab === 'exercises' && (
        <>
          {adding && <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
            <span className="eyebrow" style={{ fontSize: 10 }}>{editingId ? 'Edit exercise' : 'Add exercise'}</span>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              {form.icon_url && <img src={form.icon_url} alt="" style={{ width: 44, height: 44, borderRadius: 8, objectFit: 'cover', flexShrink: 0 }} />}
              <label className="btn-ghost" style={{ padding: '6px 12px', fontSize: 12, cursor: 'pointer' }}>
                {uploadingIcon ? 'Uploading…' : form.icon_url ? 'Replace icon' : '+ Icon'}
                <input type="file" accept="image/*" style={{ display: 'none' }} disabled={uploadingIcon} onChange={e => uploadIcon(e.target.files[0])} />
              </label>
              {form.icon_url && <button className="btn-ghost" style={{ padding: '6px 10px', fontSize: 12 }} onClick={() => setForm(f => ({ ...f, icon_url: '' }))}>Remove</button>}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 8 }}>
              <input placeholder="Exercise name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
              <input placeholder="Category (e.g. Chest)" list="lib-cats" value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} />
              <datalist id="lib-cats">{categories.map(c => <option key={c} value={c} />)}</datalist>
              <select value={form.metric} onChange={e => setForm({ ...form, metric: e.target.value })}>
                <option value="reps">Reps</option><option value="time">Time</option><option value="distance">Distance</option>
              </select>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input placeholder="Video URL (optional)" value={form.video_url} onChange={e => setForm({ ...form, video_url: e.target.value })} />
              <input placeholder="Coaching cue / note (optional)" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" style={{ padding: '10px 18px', fontSize: 13 }} onClick={saveEx}>{editingId ? 'Save changes' : 'Add to library'}</button>
              <button className="btn-ghost" onClick={() => { setEditingId(null); setForm(EMPTY_EX); setAdding(false) }}>Cancel</button>
            </div>
          </div>}

          <div className="rx-index-bar">
            <label className="rx-search"><Search size={18} /><input className="keep-live" aria-label="Search exercises" placeholder="Search exercises and categories…" value={q} onChange={e => setQ(e.target.value)} /></label>
            {!locked && <RowMenu label="Library tools" className="btn-ghost rx-tools" width={290} button={<>{scanning ? 'Scanning programs…' : 'Library tools'} <ChevronDown size={15} /></>} items={[
              noVideo.length > 0 && { label: `Find videos (${noVideo.length} missing)`, onClick: () => { setFinderNote(''); setFinder({ key: Date.now(), queue: noVideo }); top() } },
              { label: 'Bulk icons', onClick: () => { setFinderNote(''); setIconsOpen(true); top() } },
              { label: 'Exercises not in a program', onClick: () => { setFinderNote(''); setDupesOpen(false); setUnusedOpen(true); top() } },
              dupeCount > 0 && { label: `Duplicates (${dupeCount})`, onClick: () => { setFinderNote(''); setDupesOpen(true); top() } },
              { label: 'Match program exercises', onClick: scanUnmatched, disabled: scanning },
            ]} />}
          </div>

          <div className="rx-table-wrap">
          <table className="rx-table rx-striped">
            <thead><tr>
              <th aria-sort={desc ? 'descending' : 'ascending'}><button type="button" className="rx-sort" onClick={() => setDesc(d => !d)}>Exercise name {desc ? '▼' : '▲'}</button></th>
              <th>Category</th><th>Tracks</th><th>Video</th><th />
            </tr></thead>
            <tbody>
              {filteredEx.map(i => (
                <tr key={i.id} data-exercise={i.name}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      {i.icon_url && <img src={i.icon_url} alt="" loading="lazy" style={{ width: 32, height: 32, borderRadius: 7, objectFit: 'cover', flexShrink: 0 }} />}
                      <div><strong>{i.name}</strong>{i.notes && <div className="muted rx-clip" title={i.notes}>{i.notes}</div>}</div>
                    </div>
                  </td>
                  <td>{i.category || <span className="muted">–</span>}</td>
                  <td className="muted">{metricLabel[i.metric] || 'Reps'}</td>
                  <td>{i.video_url ? <a href={i.video_url} target="_blank" rel="noreferrer" className="rx-video"><Video size={15} /> Watch</a> : <span className="muted">None</span>}</td>
                  <td>
                    {!locked && <div className="rx-acts">
                      <button type="button" className="rx-edit" onClick={() => editEx(i)}><Pencil size={13} /> Edit</button>
                      <RowMenu label={`More for ${i.name}`} items={[
                        { label: swapsOf(i) ? `Swaps (${swapsOf(i)})` : 'Swaps', onClick: () => { setSwapItem(i); top() } },
                        { label: i.video_url ? 'Find a different video' : 'Find a video', onClick: () => { setFinderNote(''); setFinder({ key: Date.now(), queue: [i] }); top() } },
                        i.video_url && { label: 'Push video to programs', onClick: () => pushEverywhere(i, 'video_url'), disabled: !!pushingId },
                        i.icon_url && { label: 'Push icon to programs', onClick: () => pushEverywhere(i, 'icon_url'), disabled: !!pushingId },
                        { label: 'Remove from library', danger: true, onClick: () => removeEx(i.id) },
                      ]} />
                    </div>}
                  </td>
                </tr>
              ))}
              {filteredEx.length === 0 && <tr><td colSpan="5" className="muted">{items.length ? 'No matches.' : 'Nothing here yet.'}</td></tr>}
            </tbody>
          </table>
          </div>
        </>
      )}

      {tab === 'lifestyle' && (
        <>
          {adding && <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
            <span className="eyebrow" style={{ fontSize: 10 }}>{editingId ? 'Edit lifestyle Rx' : 'Add lifestyle Rx'}</span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input placeholder="Name (e.g. Steps, Bed Time, Units of Water)" value={lifeForm.name} onChange={e => setLifeForm({ ...lifeForm, name: e.target.value })} />
              <input placeholder="Category (e.g. Movement, Energy, Hydration)" value={lifeForm.category} onChange={e => setLifeForm({ ...lifeForm, category: e.target.value })} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <select value={lifeForm.tracking_type} onChange={e => setLifeForm({ ...lifeForm, tracking_type: e.target.value })} title="How the client logs it">
                <option value="count">Tracks: Count (a number)</option>
                <option value="time">Tracks: Time (clock time)</option>
                <option value="yesno">Tracks: Yes / No</option>
                <option value="scale">Tracks: Quality (1–10)</option>
              </select>
              <input placeholder="Reminder time shown to client (e.g. 8:00pm)" value={lifeForm.reminder_time} onChange={e => setLifeForm({ ...lifeForm, reminder_time: e.target.value })} />
            </div>
            <textarea rows="2" placeholder="Instructions" value={lifeForm.instructions} onChange={e => setLifeForm({ ...lifeForm, instructions: e.target.value })} />
            <input placeholder="Video URL (optional)" value={lifeForm.video_url} onChange={e => setLifeForm({ ...lifeForm, video_url: e.target.value })} />
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" style={{ padding: '10px 18px', fontSize: 13 }} onClick={saveLife}>{editingId ? 'Save changes' : 'Add to library'}</button>
              <button className="btn-ghost" onClick={() => { setEditingId(null); setLifeForm(EMPTY_LIFE); setAdding(false) }}>Cancel</button>
            </div>
          </div>}

          <input className="keep-live" placeholder="Search lifestyle…" value={q} onChange={e => setQ(e.target.value)} style={{ marginBottom: 14 }} />

          <div className="rx-table-wrap"><table className="rx-table rx-striped">
            <thead><tr><th>Name &amp; Type</th><th>Tracking</th><th>Reminder</th><th>Instructions</th><th>Video</th><th></th></tr></thead>
            <tbody>
              {filteredLife.map(i => (
                <tr key={i.id}>
                  <td>
                    {i.category && <div className="muted" style={{ fontSize: 11 }}>{i.category}</div>}
                    <div style={{ fontWeight: 700 }}>{i.name}</div>
                  </td>
                  <td className="muted">{TRACK_LABEL[i.tracking_type] || '—'}</td>
                  <td className="muted">{i.reminder_time ? `⏰ ${i.reminder_time}` : '—'}</td>
                  <td className="muted" style={{ maxWidth: 280 }}>{i.instructions || '—'}</td>
                  <td>{i.video_url ? <a href={i.video_url} target="_blank" rel="noreferrer">▶ Link</a> : <span className="muted">—</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn-ghost" style={{ padding: '4px 10px', fontSize: 12, marginRight: 6 }} onClick={() => editLife(i)}>Edit</button>
                    <button className="btn-ghost" style={{ padding: '4px 10px', fontSize: 12, color: 'var(--red)' }} onClick={() => removeLife(i.id)}>✕</button>
                  </td>
                </tr>
              ))}
              {filteredLife.length === 0 && <tr><td colSpan="5" className="muted">Nothing here yet — add habits, recovery work, sleep targets…</td></tr>}
            </tbody>
          </table></div>
        </>
      )}

      {tab === 'conditioning' && (
        <>
          {adding && <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
            <span className="eyebrow" style={{ fontSize: 10 }}>{editingId ? 'Edit conditioning' : 'Add conditioning'}</span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input placeholder="Name (e.g. 2k Row Time Trial)" value={condForm.name} onChange={e => setCondForm({ ...condForm, name: e.target.value })} />
              <input placeholder="Format (e.g. 2k row time trial)" value={condForm.format} onChange={e => setCondForm({ ...condForm, format: e.target.value })} />
            </div>
            <textarea rows="2" placeholder="Instructions (what the client does, pacing, what to record)" value={condForm.instructions} onChange={e => setCondForm({ ...condForm, instructions: e.target.value })} />
            <input placeholder="Video URL (optional)" value={condForm.video_url} onChange={e => setCondForm({ ...condForm, video_url: e.target.value })} />
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" style={{ padding: '10px 18px', fontSize: 13 }} onClick={saveCond}>{editingId ? 'Save changes' : 'Add to library'}</button>
              <button className="btn-ghost" onClick={() => { setEditingId(null); setCondForm(EMPTY_COND); setAdding(false) }}>Cancel</button>
            </div>
          </div>}

          <input className="keep-live" placeholder="Search conditioning…" value={q} onChange={e => setQ(e.target.value)} style={{ marginBottom: 14 }} />

          <div className="rx-table-wrap"><table className="rx-table rx-striped">
            <thead><tr><th>Name</th><th>Format</th><th>Instructions</th><th>Video</th><th></th></tr></thead>
            <tbody>
              {filteredCond.map(i => (
                <tr key={i.id}>
                  <td style={{ fontWeight: 700 }}>{i.name}</td>
                  <td className="muted">{i.format || '—'}</td>
                  <td className="muted" style={{ maxWidth: 340 }}>{i.instructions || '—'}</td>
                  <td>{i.video_url ? <a href={i.video_url} target="_blank" rel="noreferrer">▶ Link</a> : <span className="muted">—</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {i.video_url && <button className="btn-ghost" style={{ padding: '4px 10px', fontSize: 12, marginRight: 6 }} disabled={pushingId === `${i.id}:video_url`} onClick={() => pushEverywhere(i, 'video_url')}>{pushingId === `${i.id}:video_url` ? 'Applying…' : 'Push video'}</button>}
                    <button className="btn-ghost" style={{ padding: '4px 10px', fontSize: 12, marginRight: 6 }} onClick={() => editCond(i)}>Edit</button>
                    <button className="btn-ghost" style={{ padding: '4px 10px', fontSize: 12, color: 'var(--red)' }} onClick={() => removeCond(i.id)}>✕</button>
                  </td>
                </tr>
              ))}
              {filteredCond.length === 0 && <tr><td colSpan="5" className="muted">Nothing here yet.</td></tr>}
            </tbody>
          </table></div>
        </>
      )}
      </div>
    </div>
  )
}

function PushPanel({ p, setP, apply }) {
  const toggle = name => { const n = new Set(p.picked); n.has(name) ? n.delete(name) : n.add(name); setP({ ...p, picked: n }) }
  const count = [...p.exact, ...p.similar].filter(g => p.picked.has(g.name)).reduce((s, g) => s + g.count, 0)
  const row = g => (
    <label key={g.name} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderTop: '1px solid var(--line)', cursor: 'pointer', fontSize: 14 }}>
      <input type="checkbox" checked={p.picked.has(g.name)} onChange={() => toggle(g.name)} style={{ width: 18, height: 18, accentColor: 'var(--orange)' }} />
      <span style={{ flex: 1 }}>{g.name}</span>
      <span className="muted" style={{ fontSize: 12 }}>in {g.count} program spot{g.count === 1 ? '' : 's'}</span>
    </label>
  )
  const nothing = !p.exact.length && !p.similar.length
  return (
    <div className="card" style={{ marginBottom: 14, borderColor: 'var(--orange)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <strong style={{ fontSize: 15 }}>Push “{p.item.name}” to programs</strong>
        <button className="btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setP(null)}>Close</button>
      </div>
      <div style={{ display: 'flex', gap: 16, fontSize: 13, marginBottom: 8 }}>
        {p.item.icon_url && <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" style={{ width: 'auto' }} checked={!!p.fields.icon_url} onChange={e => setP({ ...p, fields: { ...p.fields, icon_url: e.target.checked } })} /> Icon</label>}
        {p.item.video_url && <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" style={{ width: 'auto' }} checked={!!p.fields.video_url} onChange={e => setP({ ...p, fields: { ...p.fields, video_url: e.target.checked } })} /> Video</label>}
      </div>
      {nothing && <p className="muted" style={{ fontSize: 13 }}>No program exercise has this name or anything close to it. Add it to a program from the library search and it carries the icon and video automatically.</p>}
      {p.exact.length > 0 && <div className="eyebrow" style={{ marginTop: 6 }}>Same name</div>}
      {p.exact.map(row)}
      {p.similar.length > 0 && <div className="eyebrow" style={{ marginTop: 10 }}>{p.exact.length ? 'Similar names (tick any that are the same exercise)' : 'No exact name match. Similar names, tick any that are the same exercise'}</div>}
      {p.similar.map(row)}
      {!nothing && (
        <>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginTop: 10 }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={p.rename} onChange={e => setP({ ...p, rename: e.target.checked })} />
            Also rename the ticked ones to “{p.item.name}” so future pushes match
          </label>
          <button className="btn" style={{ marginTop: 10, padding: '9px 16px', fontSize: 13 }} disabled={p.busy || !count || (!p.fields.icon_url && !p.fields.video_url && !p.rename)} onClick={apply}>
            {p.busy ? 'Applying…' : `Apply to ${count} exercise${count === 1 ? '' : 's'}`}
          </button>
        </>
      )}
    </div>
  )
}

const CONF_STYLE = {
  high: { label: 'Strong match', color: 'var(--green, #3fb950)' },
  medium: { label: 'Check this', color: 'var(--orange)' },
  low: { label: 'Weak match', color: 'var(--red)' },
  none: { label: 'No match found', color: 'var(--muted, #888)' },
}

function MatchPanel({ m, setM, library, apply, addToLib }) {
  const sorted = [...library].sort((a, b) => a.name.localeCompare(b.name))
  const setRow = (name, patch) => setM({ ...m, rows: m.rows.map(r => r.name === name ? { ...r, ...patch } : r) })
  const chosen = m.rows.filter(r => r.ticked && r.pick)
  const spots = chosen.reduce((s, r) => s + r.count, 0)
  const tickAll = on => setM({ ...m, rows: m.rows.map(r => ({ ...r, ticked: on && !!r.pick })) })
  return (
    <div className="card" style={{ marginBottom: 14, borderColor: 'var(--orange)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <strong style={{ fontSize: 16 }}>Match program exercises to the library</strong>
        <button className="btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setM(null)}>Close</button>
      </div>
      {m.done && <p style={{ fontSize: 14, margin: '4px 0 8px', color: 'var(--green, #3fb950)' }}>Done — {m.done.exercises} exercise{m.done.exercises === 1 ? '' : 's'} across your programs now use the library name{m.done.names === 1 ? '' : 's'}.</p>}
      {!m.rows.length ? (
        <p className="muted" style={{ fontSize: 14 }}>Every exercise in your programs matches a library exercise. Nothing to fix.</p>
      ) : (
        <>
          <p className="muted" style={{ fontSize: 13, margin: '0 0 8px' }}>
            {m.rows.length} name{m.rows.length === 1 ? '' : 's'} in your programs {m.rows.length === 1 ? "isn't" : "aren't"} in the library. Strong matches are ticked; check the rest and pick from the dropdown where needed. Ticked ones get renamed to the library name{m.fields.icon_url || m.fields.video_url ? ' and pick up its' : ''}{m.fields.icon_url ? ' icon' : ''}{m.fields.icon_url && m.fields.video_url ? ' and' : ''}{m.fields.video_url ? ' video' : ''}. Clients' logged history is kept.
          </p>
          <div style={{ display: 'flex', gap: 16, fontSize: 13, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" style={{ width: 'auto' }} checked={m.fields.icon_url} onChange={e => setM({ ...m, fields: { ...m.fields, icon_url: e.target.checked } })} /> Copy icon</label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" style={{ width: 'auto' }} checked={m.fields.video_url} onChange={e => setM({ ...m, fields: { ...m.fields, video_url: e.target.checked } })} /> Copy video</label>
            <span style={{ flex: 1 }} />
            <button className="btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => tickAll(true)}>Tick all with a pick</button>
            <button className="btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => tickAll(false)}>Untick all</button>
          </div>
          <div style={{ maxHeight: 520, overflowY: 'auto' }}>
            {m.rows.map(r => {
              const opt = r.options.find(o => o.item.id === r.pick)
              const cs = !r.pick ? CONF_STYLE.none : opt ? CONF_STYLE[confidence(opt.score)] : { label: 'Your pick', color: 'var(--orange)' }
              const suggested = new Set(r.options.map(o => o.item.id))
              return (
                <div key={r.name} style={{ display: 'grid', gridTemplateColumns: '24px minmax(0,1fr) minmax(0,1.2fr)', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: '1px solid var(--line)' }}>
                  <input type="checkbox" disabled={!r.pick} checked={r.ticked && !!r.pick} onChange={e => setRow(r.name, { ticked: e.target.checked })} style={{ width: 18, height: 18, accentColor: 'var(--orange)' }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14, overflowWrap: 'anywhere' }}>{r.name}</div>
                    <div className="muted" style={{ fontSize: 12 }}>in {r.count} program spot{r.count === 1 ? '' : 's'} · <span style={{ color: cs.color }}>{r.pick ? cs.label : r.options.length ? 'Several possible — pick one' : cs.label}</span></div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', minWidth: 0 }}>
                    <select value={r.pick} onChange={e => setRow(r.name, { pick: e.target.value, ticked: !!e.target.value })} style={{ flex: 1, minWidth: 0 }}>
                      <option value="">— leave as is —</option>
                      {r.options.length > 0 && <optgroup label="Suggested">{r.options.map(o => <option key={o.item.id} value={o.item.id}>{o.item.name}</option>)}</optgroup>}
                      <optgroup label="All library exercises">{sorted.filter(x => !suggested.has(x.id)).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
                    </select>
                    {!r.pick && <button className="btn-ghost" style={{ padding: '4px 8px', fontSize: 12, whiteSpace: 'nowrap' }} title="Add this name to the library as a new exercise" onClick={() => addToLib(r)}>+ Library</button>}
                  </div>
                </div>
              )
            })}
          </div>
          <button className="btn" style={{ marginTop: 12, padding: '10px 18px', fontSize: 13 }} disabled={m.busy || !chosen.length} onClick={apply}>
            {m.busy ? 'Applying…' : `Apply ${chosen.length} match${chosen.length === 1 ? '' : 'es'} (${spots} exercise${spots === 1 ? '' : 's'})`}
          </button>
        </>
      )}
    </div>
  )
}
