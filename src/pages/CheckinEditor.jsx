import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { toNum } from '../lib/num'
import { scaleMax } from '../lib/checkinForms'

// Merge the questions a form asks with the answers a check-in stored, so a
// check-in sent half-done shows its unanswered questions as blanks to fill in.
// Stored answers whose question has since been removed from the form are kept.
export function editorRows(questions, responses) {
  const stored = Array.isArray(responses) ? responses : []
  const byLabel = new Map(stored.map(r => [String(r.label).trim().toLowerCase(), r]))
  const rows = (questions || []).map(q => {
    const hit = byLabel.get(String(q.label).trim().toLowerCase())
    return { label: q.label, qtype: q.qtype || 'text', options: Array.isArray(q.options) ? q.options : [], value: hit ? String(hit.value ?? '') : '', ...(scaleMax(q) === 5 ? { max: 5 } : {}) }
  })
  const asked = new Set(rows.map(r => r.label.trim().toLowerCase()))
  for (const r of stored) {
    if (!asked.has(String(r.label).trim().toLowerCase())) rows.push({ label: r.label, qtype: r.max ? 'scale' : 'text', options: [], value: String(r.value ?? ''), ...(r.max ? { max: r.max } : {}) })
  }
  return rows
}

// Same shape the client form saves: label + value, blanks dropped.
export const toResponses = rows => rows
  .map(r => ({ label: r.label, value: String(r.value ?? '').trim(), ...(r.max ? { max: r.max } : {}) }))
  .filter(r => r.value !== '')

// The questions this check-in was sent with: the form it names, else the
// client's assigned form, else the default form.
async function loadQuestions(checkin) {
  let formId = null
  if (checkin.form_name) {
    const { data } = await supabase.from('checkin_forms').select('id').eq('name', checkin.form_name).limit(1)
    formId = data?.[0]?.id || null
  }
  if (!formId) {
    const { data: a } = await supabase.from('checkin_form_assignments').select('form_id').eq('client_id', checkin.client_id).maybeSingle()
    formId = a?.form_id || null
  }
  if (!formId) {
    const { data: d } = await supabase.from('checkin_forms').select('id').eq('is_default', true).maybeSingle()
    formId = d?.id || null
  }
  if (!formId) return []
  const { data: qs } = await supabase.from('checkin_form_questions').select('*').eq('form_id', formId).order('position')
  return qs || []
}

export const POSES = ['Front', 'Side', 'Back']

// The photos a check-in already has, as {label, path}. Old check-ins only stored
// photo_urls with no pose, so those come back with an empty label.
export function currentPhotos(checkin) {
  if (Array.isArray(checkin?.photos) && checkin.photos.length) return checkin.photos.filter(p => p && p.path)
  return (checkin?.photo_urls || []).filter(Boolean).map(path => ({ label: '', path }))
}

// The photo list to save after an edit: a newly uploaded pose replaces the old
// one, a removed pose is dropped, anything untouched (including old unlabelled
// photos) is kept. Poses come out in Front/Side/Back order.
export function nextPhotos(existing, uploaded, removed) {
  const gone = new Set([...(removed || []), ...(uploaded || []).map(u => u.label)])
  const kept = (existing || []).filter(p => !(p.label && gone.has(p.label)))
  const all = [...kept, ...(uploaded || [])]
  const rank = l => { const i = POSES.indexOf(l); return i === -1 ? POSES.length : i }
  const photos = all.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p.label) - rank(b.p.label) || a.i - b.i).map(x => x.p)
  return { photos, photo_urls: photos.map(p => p.path) }
}

// '' -> null; anything typed but unreadable -> NaN so save() still flags it
const num = v => (String(v ?? '').trim() === '' ? null : (toNum(v) ?? NaN))

// photosEditable: only the client who owns the check-in can upload into their
// photo folder (storage rules), so the coach-side editor leaves photos alone.
export default function CheckinEditor({ checkin, onSaved, onCancel, photosEditable = false }) {
  const [rows, setRows] = useState(null)
  const [notes, setNotes] = useState(checkin.notes || '')
  const [weight, setWeight] = useState(checkin.weight ?? '')
  const [waist, setWaist] = useState(checkin.waist ?? '')
  const [busy, setBusy] = useState(false)
  const existing = currentPhotos(checkin)
  const [picked, setPicked] = useState({})      // pose -> File chosen in this edit
  const [removed, setRemoved] = useState([])    // poses taken off in this edit
  const [thumbs, setThumbs] = useState({})      // path -> signed URL
  const [pickedUrls, setPickedUrls] = useState({})

  useEffect(() => {
    if (!photosEditable) return
    let live = true
    ;(async () => {
      const map = {}
      for (const p of existing) {
        const { data } = await supabase.storage.from('checkin-photos').createSignedUrl(p.path, 3600)
        if (data?.signedUrl) map[p.path] = data.signedUrl
      }
      if (live) setThumbs(map)
    })()
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkin, photosEditable])

  useEffect(() => {
    const urls = {}
    for (const [pose, f] of Object.entries(picked)) if (f) { try { urls[pose] = URL.createObjectURL(f) } catch { /* no preview */ } }
    setPickedUrls(urls)
    return () => { for (const u of Object.values(urls)) { try { URL.revokeObjectURL(u) } catch { /* ignore */ } } }
  }, [picked])

  const pick = (pose, file) => {
    setPicked(p => ({ ...p, [pose]: file || null }))
    if (file) setRemoved(r => r.filter(x => x !== pose))
  }
  const removePose = pose => {
    setPicked(p => ({ ...p, [pose]: null }))
    setRemoved(r => (r.includes(pose) ? r : [...r, pose]))
  }

  useEffect(() => {
    let live = true
    loadQuestions(checkin).then(qs => { if (live) setRows(editorRows(qs, checkin.form_responses)) })
    return () => { live = false }
  }, [checkin])

  const set = (i, value) => setRows(rs => rs.map((r, k) => (k === i ? { ...r, value } : r)))

  async function save() {
    const w = num(weight), wa = num(waist)
    if ((w !== null && !(w > 0)) || (wa !== null && !(wa > 0))) { alert('Weight and waist need to be numbers.'); return }
    setBusy(true)
    const patch = { form_responses: toResponses(rows || []), notes, weight: w, waist: wa }
    // filled in what they'd left blank: it's fully filled out now (Update 220)
    if (checkin.blank_count > 0 && rows) patch.blank_count = rows.filter(r => !String(r.value ?? '').trim()).length
    const fails = []
    if (photosEditable) {
      const uploaded = []
      for (const pose of POSES) {
        const file = picked[pose]
        if (!file) continue
        const path = `${checkin.client_id}/${Date.now()}-${pose.toLowerCase()}-${file.name}`
        const { error } = await supabase.storage.from('checkin-photos').upload(path, file)
        if (error) fails.push(pose)
        else uploaded.push({ label: pose, path })
      }
      if (uploaded.length || removed.length) Object.assign(patch, nextPhotos(existing, uploaded, removed))
    }
    const { data, error } = await supabase.from('checkins').update(patch).eq('id', checkin.id).select()
    setBusy(false)
    if (error) { alert('Could not save: ' + error.message); return }
    if (!data?.length) { alert("Couldn't save. This check-in may have been deleted, or you don't have permission to edit it."); return }
    if (fails.length) alert(`Your changes were saved, but these photos didn't upload: ${fails.join(', ')}. Try adding them again.`)
    onSaved && onSaved(data[0])
  }

  if (!rows) return <div className="muted" style={{ fontSize: 13, marginTop: 10 }}>Loading questions…</div>
  const lbl = { fontSize: 12.5, fontWeight: 700, marginBottom: 4 }
  return (
    <div style={{ marginTop: 10, background: 'var(--steel)', borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <span className="eyebrow" style={{ fontSize: 10 }}>Edit check-in</span>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div><div className="muted" style={{ fontSize: 11.5 }}>Weight (lbs)</div><input inputMode="decimal" value={weight} onChange={e => setWeight(e.target.value)} /></div>
        <div><div className="muted" style={{ fontSize: 11.5 }}>Waist (in)</div><input inputMode="decimal" value={waist} onChange={e => setWaist(e.target.value)} /></div>
      </div>
      {rows.map((r, i) => (
        <div key={i}>
          <div style={lbl}>{r.label}{!r.value && <span style={{ color: 'var(--orange-hot)', fontWeight: 600, marginLeft: 6, fontSize: 11 }}>not answered</span>}</div>
          {r.qtype === 'scale' ? (
            <select value={r.value} onChange={e => set(i, e.target.value)}>
              <option value="">—</option>
              {Array.from({ length: r.max || 10 }, (_, k) => String(k + 1)).map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          ) : r.qtype === 'choice' && r.options.length ? (
            <select value={r.value} onChange={e => set(i, e.target.value)}>
              <option value="">—</option>
              {[...new Set([...r.options, ...(r.value && !r.options.includes(r.value) ? [r.value] : [])])].map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : r.qtype === 'number' ? (
            <input inputMode="decimal" value={r.value} onChange={e => set(i, e.target.value)} />
          ) : (
            <textarea rows="2" value={r.value} onChange={e => set(i, e.target.value)} />
          )}
        </div>
      ))}
      <div>
        <div style={lbl}>Notes</div>
        <textarea rows="3" value={notes} onChange={e => setNotes(e.target.value)} />
      </div>
      {photosEditable && (
        <div>
          <div style={lbl}>Progress photos</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
            {POSES.map(pose => {
              const old = existing.find(p => p.label === pose)
              const isRemoved = removed.includes(pose)
              const src = pickedUrls[pose] || (!isRemoved && old ? thumbs[old.path] : null)
              const has = !!(picked[pose] || (old && !isRemoved))
              return (
                <div key={pose} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ aspectRatio: '3 / 4', borderRadius: 6, background: 'var(--black, #111)', border: '1px solid ' + (picked[pose] ? 'var(--orange)' : 'var(--line)'),
                    display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                    {src ? <img src={src} alt={pose} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      : <span className="muted" style={{ fontSize: 11.5 }}>{has ? 'Loading…' : 'No photo'}</span>}
                  </div>
                  <label className="btn-ghost" style={{ textAlign: 'center', padding: '6px 4px', fontSize: 12, cursor: 'pointer' }}>
                    {has ? `Replace ${pose}` : `Add ${pose}`}
                    <input type="file" accept="image/*" style={{ display: 'none' }} aria-label={`${pose} photo`}
                      onChange={e => pick(pose, e.target.files?.[0])} />
                  </label>
                  {has && (
                    <button type="button" className="btn-ghost" style={{ padding: '4px', fontSize: 11.5 }} onClick={() => removePose(pose)}>Remove</button>
                  )}
                </div>
              )
            })}
          </div>
          {existing.some(p => !p.label) && (
            <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>
              {existing.filter(p => !p.label).length} earlier photo(s) without a pose are kept as they are.
            </div>
          )}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
        <button className="btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </div>
  )
}
