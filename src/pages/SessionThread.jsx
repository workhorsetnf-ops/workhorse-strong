// Update 201: a comment thread attached to one workout / daily log / insights.
// Used on the coach's Activity Feed + Client insights, and on the client's
// Home and Train screens.
import { useEffect, useState } from 'react'
import { loadThread, postComment } from '../lib/sessionComments'

export default function SessionThread({ me, clientId, recipientId, kind, refDate, title, side = 'coach', clientName = '', hideIfEmpty = false, accent = 'var(--orange)', initial, onPosted }) {
  const [rows, setRows] = useState(initial)   // undefined = loading, null = migration not run
  const [text, setText] = useState('')
  const [alsoChat, setAlsoChat] = useState(true)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)
  const first = (clientName || '').split(' ')[0] || 'them'

  useEffect(() => {
    if (initial !== undefined || !clientId) return
    let live = true
    loadThread(clientId, kind, refDate).then(r => { if (live) setRows(r) })
    return () => { live = false }
  }, [clientId, kind, refDate])

  if (rows === undefined) return null
  if (hideIfEmpty && !(rows && rows.length)) return null

  async function send() {
    setBusy(true); setNote(null)
    const r = await postComment({ me, clientId, recipientId, kind, refDate, title, body: text, alsoChat: side === 'client' || alsoChat })
    setBusy(false)
    if (r.error && !r.fallback) return setNote({ ok: false, text: 'Could not send: ' + r.error.message })
    if (r.fallback) {
      if (r.error) return setNote({ ok: false, text: 'Could not send: ' + r.error.message })
      setNote({ ok: true, text: `Sent to ${first}'s Messages (run migration 201 to keep comments on the session).` })
    } else setRows(x => [...(x || []), r.row])
    setText('')
    onPosted?.(r)
  }

  const who = c => c.author_id === me ? 'You' : side === 'coach' ? first : 'Coach'
  return (
    <div data-thread={kind} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {(rows || []).map(c => (
        <div key={c.id || c.created_at} data-comment style={{ background: c.author_id === me ? 'var(--steel)' : 'rgba(255,255,255,.05)', borderLeft: c.author_id === me ? 'none' : `3px solid ${accent}`, borderRadius: 10, padding: '9px 12px', fontSize: 14, whiteSpace: 'pre-wrap' }}>
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 3 }}>
            {who(c)} · {new Date(c.created_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
          </div>
          {c.body}
        </div>
      ))}
      <textarea rows={2} aria-label="Write a comment" placeholder={side === 'coach' ? 'Write a comment…' : 'Reply to your coach…'} value={text} maxLength={2000} onChange={e => setText(e.target.value)} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        {side === 'coach' && rows !== null
          ? <label className="muted" style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={alsoChat} onChange={e => setAlsoChat(e.target.checked)} style={{ width: 'auto', margin: 0 }} /> Also send to {first}'s chat
            </label>
          : <span className="muted" style={{ fontSize: 12 }}>{side === 'coach' ? `Sends to ${first} as a message` : 'Your coach gets this in Messages too'}</span>}
        <button className="btn" disabled={busy || !text.trim()} style={{ padding: '8px 18px', fontSize: 14 }} onClick={send}>{busy ? 'Sending…' : 'Send'}</button>
      </div>
      {note && <p role="status" style={{ fontSize: 12.5, color: note.ok ? 'var(--green)' : 'var(--red)' }}>{note.text}</p>}
    </div>
  )
}
