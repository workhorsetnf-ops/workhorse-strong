// Form checks right on the exercise (Update 215): film or pick a clip, say
// which set it was, keep logging. The coach's last feedback on this lift sits
// here too, so it's in front of the client the next time they do it.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Video, ChevronDown, ChevronUp } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { videoSeconds } from '../../lib/media'
import { MAX_CLIP_SECONDS, clipProblem, tagText, checkDay, checksForExercise, latestFeedback, hasUnread, filmedToday, loadSetNumbers } from '../../lib/formChecks'
import { subscribeClips, getClips, addClip, removeClip, retryClips } from '../../lib/formCheckQueue'
import FormCheckClip from './FormCheckClip'

export const useClips = () => useSyncExternalStore(subscribeClips, getClips, getClips)

// This client's form checks with their comments and set numbers, newest first.
export function useFormChecks(clientId) {
  const [items, setItems] = useState(null)
  const live = useRef(true)
  async function reload() {
    if (!clientId) return
    const { data } = await supabase.from('form_checks').select('*').eq('client_id', clientId).order('created_at', { ascending: false }).limit(200)
    const rows = data || []
    const comments = []
    for (let i = 0; i < rows.length; i += 100) {
      const { data: c } = await supabase.from('form_check_comments').select('*').in('form_check_id', rows.slice(i, i + 100).map(r => r.id)).order('created_at')
      comments.push(...(c || []))
    }
    const full = await loadSetNumbers(supabase, rows.map(r => ({ ...r, comments: comments.filter(c => c.form_check_id === r.id) })))
    if (live.current) setItems(full)
  }
  useEffect(() => {
    live.current = true
    reload()
    window.addEventListener('ws-form-check-sent', reload)
    return () => { live.current = false; window.removeEventListener('ws-form-check-sent', reload) }
  }, [clientId])
  return [items, reload]
}

// A clip that's still on the phone
export function QueuedClip({ clip, showName }) {
  const what = [showName && clip.exercise_name, tagText(clip) || 'Clip'].filter(Boolean).join(' · ')
  const link = { background: 'none', border: 'none', padding: '6px 4px', fontSize: 13, fontWeight: 800, cursor: 'pointer' }
  return (
    <div role="status" style={{ background: 'var(--steel)', borderRadius: 8, padding: '8px 10px', fontSize: 13 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ flex: '1 1 140px' }}>
          <strong>{what}</strong><br />
          <span style={{ color: clip.fatal ? 'var(--red)' : 'var(--muted)' }}>
            {clip.fatal ? clip.error : clip.state === 'sending' ? 'Sending… keep logging' : 'Not sent yet. Sends when you have signal.'}
          </span>
        </span>
        {clip.state !== 'sending' && !clip.fatal && <button type="button" onClick={retryClips} style={{ ...link, color: 'var(--orange-hot)' }}>Retry</button>}
        {clip.state !== 'sending' && <button type="button" onClick={() => { if (clip.fatal || window.confirm('Delete this clip without sending it?')) removeClip(clip.id) }} style={{ ...link, color: 'var(--muted)' }}>Remove</button>}
      </div>
      {clip.memoryOnly && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>Keep the app open until this sends.</div>}
    </div>
  )
}

// sets: this exercise's logged rows [{ weight, reps, rir }], or [] when it has no sets
export default function ExerciseFormCheck({ profile, ex, sets = [], lastDone = 0, date, checks, onChanged }) {
  const queue = useClips()
  const input = useRef(null)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState('')
  const [setNo, setSetNo] = useState(1)
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(false)
  const [openId, setOpenId] = useState(null)

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  const mine = checksForExercise(checks, ex.name)
  const waiting = queue.filter(c => c.client_id === profile.id && c.exercise_id === ex.id)
  const feedback = latestFeedback(mine, profile.id)
  const unread = mine.some(c => hasUnread(c, profile.id))
  const asked = !!ex.film_request && checks !== null && !filmedToday([...(checks || []), ...waiting], ex.id, date)

  async function pick(e) {
    const f = e.target.files?.[0]
    e.target.value = ''                       // so the same clip can be picked again after trimming
    if (!f) return
    setErr('')
    const problem = clipProblem({ type: f.type, size: f.size, name: f.name, seconds: await Promise.race([videoSeconds(f), new Promise(r => setTimeout(() => r(0), 4000))]) })
    if (problem) { setErr(problem); return }
    setFile(f); setPreview(URL.createObjectURL(f)); setSetNo(lastDone || 1); setNote('')
  }
  function clear() { setFile(null); setPreview(''); setNote('') }
  function sendClip() {
    const s = sets.length ? sets[setNo - 1] || {} : {}
    addClip(supabase, file, {
      client_id: profile.id, exercise_id: ex.id, exercise_name: ex.name, logged_date: date, notes: note.trim(),
      set_number: sets.length ? setNo : null, weight: s.weight ?? '', reps: s.reps ?? '', rir: s.rir ?? '',
    })
    clear()
  }

  return (
    // a sideways swipe on the video shouldn't flip to the next exercise
    <div data-form-check={ex.id} onTouchStart={e => { if (file || open) e.stopPropagation() }} style={{ display: 'flex', flexDirection: 'column', gap: 8, margin: '4px 0' }}>
      <input ref={input} type="file" accept="video/*" aria-label={`Form check video for ${ex.name}`} onChange={pick} style={{ display: 'none' }} />

      {feedback && !open && (
        <button type="button" onClick={() => { setOpen(true); setOpenId(feedback.check.id) }}
          style={{ textAlign: 'left', background: 'rgb(var(--accent-rgb) / 0.08)', border: '1px solid rgb(var(--accent-rgb) / 0.3)', borderRadius: 10, padding: '9px 12px', cursor: 'pointer', color: 'inherit', font: 'inherit' }}>
          <span style={{ display: 'block', fontSize: 12, fontWeight: 800, color: 'var(--orange-hot)' }}>Coach on your {checkDay(feedback.check)} form check{unread ? ' · NEW' : ''}</span>
          <span style={{ fontSize: 14.5, lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{feedback.comment.body}</span>
        </button>
      )}

      {!file && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" className={asked ? 'btn' : 'btn-ghost'} onClick={() => input.current?.click()}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, padding: '8px 14px', fontSize: 14, flex: asked ? '1 1 100%' : undefined }}>
            <Video size={18} /> {asked ? 'Film a set for your coach' : 'Form check'}
          </button>
          <span className="muted" style={{ fontSize: 12.5 }}>{MAX_CLIP_SECONDS} sec max</span>
          {mine.length > 0 && (
            <button type="button" aria-expanded={open} onClick={() => { setOpen(o => !o); setOpenId(null) }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', color: 'var(--muted)', fontSize: 13, fontWeight: 700, cursor: 'pointer', minHeight: 44 }}>
              {mine.length} past clip{mine.length === 1 ? '' : 's'} {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
          )}
        </div>
      )}
      {err && <p role="alert" style={{ fontSize: 13, color: 'var(--red)' }}>{err}</p>}

      {file && (
        <div className="card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <video src={preview} controls playsInline muted style={{ width: '100%', maxHeight: 240, borderRadius: 8, background: '#000' }} />
          {sets.length > 0 && (
            <div role="radiogroup" aria-label="Which set is this?" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 13, fontWeight: 700, width: '100%' }}>Which set is this?</span>
              {sets.map((_, i) => (
                <button key={i} type="button" role="radio" aria-checked={setNo === i + 1} onClick={() => setSetNo(i + 1)}
                  className={setNo === i + 1 ? 'btn' : 'btn-ghost'} style={{ minWidth: 44, minHeight: 44, padding: 0, fontSize: 15 }}>{i + 1}</button>
              ))}
              <span className="muted" style={{ fontSize: 12.5, width: '100%' }}>{tagText({ set_number: setNo, ...sets[setNo - 1] })}{!sets[setNo - 1]?.weight && !sets[setNo - 1]?.reps ? ' · your numbers get added once you log it' : ''}</span>
            </div>
          )}
          <input aria-label="Note for your coach" placeholder="Anything to look at? (optional)" value={note} onChange={e => setNote(e.target.value)} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn-ghost" onClick={clear} style={{ minHeight: 48 }}>Cancel</button>
            <button type="button" className="btn" onClick={sendClip} style={{ flex: 1, minHeight: 48 }}>Send to coach</button>
          </div>
        </div>
      )}

      {waiting.map(c => <QueuedClip key={c.id} clip={c} />)}

      {open && mine.slice(0, 10).map(c => (
        <div key={c.id} style={{ background: 'var(--steel)', borderRadius: 10, padding: '8px 12px' }}>
          <button type="button" aria-expanded={openId === c.id} onClick={() => setOpenId(openId === c.id ? null : c.id)}
            style={{ width: '100%', minHeight: 36, textAlign: 'left', background: 'none', border: 'none', padding: 0, color: 'inherit', font: 'inherit', fontSize: 13.5, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
            <span><strong>{checkDay(c)}</strong>{tagText(c) && <span className="muted"> · {tagText(c)}</span>}</span>
            <span style={{ fontSize: 12, fontWeight: 800, color: hasUnread(c, profile.id) ? 'var(--orange-hot)' : c.reviewed ? 'var(--green)' : 'var(--muted)' }}>{hasUnread(c, profile.id) ? 'New reply' : c.reviewed ? 'Reviewed' : 'Sent'}</span>
          </button>
          {openId === c.id && <FormCheckClip item={c} me={profile.id} onChanged={onChanged} />}
        </div>
      ))}
    </div>
  )
}
