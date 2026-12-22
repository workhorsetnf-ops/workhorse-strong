// Past form checks (Update 215). Filming moved onto each exercise in the
// workout; this is the record of everything sent, including older clips.
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { checkName, checkDay, tagText, hasUnread } from '../../lib/formChecks'
import { useFormChecks, useClips, QueuedClip } from './ExerciseFormCheck'
import FormCheckClip from './FormCheckClip'

export default function ClientFormChecks() {
  const { profile } = useAuth()
  const [params] = useSearchParams()
  const [items, reload] = useFormChecks(profile?.id)
  const waiting = useClips().filter(c => c.client_id === profile?.id)
  const wanted = params.get('open')            // a tapped notification opens that one
  const [open, setOpen] = useState(wanted)
  useEffect(() => { if (wanted) setOpen(wanted) }, [wanted])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <header>
        <div className="eyebrow">Coach review</div>
        <h1 style={{ fontSize: 24, marginTop: 4 }}>Past form checks</h1>
        <p className="muted" style={{ fontSize: 14, marginTop: 6 }}>To send a new one, open your <Link to="/app/training" style={{ color: 'var(--orange-hot)' }}>workout</Link> and tap Form check on the exercise.</p>
      </header>

      {waiting.map(c => <QueuedClip key={c.id} clip={c} showName />)}

      {(items || []).map(item => (
        <div className="card" key={item.id}>
          <button type="button" aria-expanded={open === item.id} onClick={() => setOpen(open === item.id ? null : item.id)}
            style={{ width: '100%', background: 'none', border: 'none', padding: 0, color: 'inherit', font: 'inherit', textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
            <span>
              <strong style={{ fontSize: 15 }}>{checkName(item)}</strong>
              <span className="muted" style={{ display: 'block', fontSize: 12.5, marginTop: 2 }}>{[checkDay(item), tagText(item)].filter(Boolean).join(' · ')}</span>
            </span>
            <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 800, color: hasUnread(item, profile.id) || !item.reviewed ? 'var(--orange-hot)' : 'var(--green)' }}>
              {hasUnread(item, profile.id) ? 'New reply' : item.reviewed ? 'Reviewed' : 'Pending'}
            </span>
          </button>
          {open === item.id && <FormCheckClip item={item} me={profile.id} onChanged={reload} />}
        </div>
      ))}
      {items && !items.length && !waiting.length && <p className="muted" style={{ fontSize: 14 }}>No form checks yet.</p>}
    </div>
  )
}
