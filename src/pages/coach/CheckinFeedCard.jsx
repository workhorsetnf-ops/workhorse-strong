// Coach Home → Activity Feed → Weekly Check-Ins, CoachRx-style (Update 198).
// One card per check-in: who, when it was due / sent, a Needs reply / Replied
// pill, ratings as bars, then each of Anthony's own questions with the answer.
// The reply box saves straight onto the check-in (so it's reviewed, the client
// sees it under their check-in and gets a push), with a voice or video reply
// recorded right here (Update 202, also saved on the check-in), a file / photo
// for their Messages, or the AI draft if one's been made in Weekly review.
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Paperclip, Sparkles, CheckCircle2, Camera } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { notifyEvent } from '../../lib/push'
import { localDateStr } from '../../lib/weeks'
import { checkinCard } from '../../lib/coachRoster'
import { coachBadgesChanged } from '../../lib/coachBadges'
import ReplyRecorder from '../../lib/ReplyRecorder'
import ReplyMedia from '../../lib/ReplyMedia'
import { sendReplyMedia, asList, isMediaLabel } from '../../lib/checkinMedia'
import Avatar from '../Avatar'

const md = ymd => new Date(ymd + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

// The check-in day closest to when they sent it (checkin_day: 0 = Monday).
// null when the client has no fixed day.
export function dueDateFor(submittedYmd, checkinDay) {
  if (checkinDay === null || checkinDay === undefined || checkinDay === '' || !submittedYmd) return null
  const [y, m, d] = submittedYmd.split('-').map(Number)
  for (const off of [0, -1, 1, -2, 2, -3, 3]) {
    const dt = new Date(y, m - 1, d + off)
    if ((dt.getDay() + 6) % 7 === Number(checkinDay)) return localDateStr(dt)
  }
  return null
}
export const needsReply = c => !String(c?.coach_feedback || '').trim()
// lower is better for stress, so its bar goes green when it's low
export const barGood = b => { const r = b.value / b.max; return /stress/i.test(b.label) ? 1 - r + 0.1 : r }

export default function CheckinFeedCard({ c, client, me, onChanged, touch = null }) {
  const card = checkinCard(c)
  const [text, setText] = useState('')
  // recordings sent from this card show straight away, before the feed reloads
  const [sentNow, setSentNow] = useState(null)   // { coach_feedback, status, feedback_media }
  c = sentNow ? { ...c, ...sentNow } : c
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState(null)
  const fileRef = useRef(null)
  const sent = localDateStr(new Date(c.submitted_at))
  const due = dueDateFor(sent, client?.checkin_day)
  const first = (client?.full_name || 'them').split(' ')[0]
  const photos = Array.isArray(c.photos) && c.photos.length ? c.photos.length : Array.isArray(c.photo_urls) ? c.photo_urls.length : 0
  const replied = !needsReply(c)
  const aiDraft = c.ai_summary?.reply || ''

  async function send() {
    const body = text.trim()
    if (!body) return
    setBusy('send'); setNote(null)
    // first reply = their check-in feedback; anything after that goes to Messages
    if (!replied) {
      const { error } = await supabase.from('checkins').update({ coach_feedback: body, status: 'done' }).eq('id', c.id)
      if (error) { setBusy(''); return setNote({ ok: false, text: 'Couldn’t save: ' + error.message }) }
      notifyEvent('checkin_reply', { to: c.client_id, checkin: c.id })
      if (aiDraft) supabase.from('ai_replies').insert({ checkin_id: c.id, client_id: c.client_id, draft: aiDraft, sent: body, channel: 'feedback' }).then(() => {}, () => {})
      coachBadgesChanged()
    } else {
      const { error } = await supabase.from('messages').insert({ sender_id: me, recipient_id: c.client_id, body: `Re: your check-in (${md(sent)}) — ${body}` })
      if (error) { setBusy(''); return setNote({ ok: false, text: 'Couldn’t send: ' + error.message }) }
      notifyEvent('message', { to: c.client_id })
    }
    setBusy(''); setText('')
    setNote({ ok: true, text: replied ? 'Sent to their Messages.' : `Replied. ${first} sees it under their check-in.` })
    onChanged?.()
  }

  // a voice or video reply goes on the check-in itself (Update 202)
  async function sendMedia(rec) {
    setNote(null)
    const res = await sendReplyMedia(supabase, c, rec)
    if (res.error) return res
    setSentNow(s => ({ ...(s || {}), ...res.patch }))
    notifyEvent('checkin_reply', { to: c.client_id, checkin: c.id })
    coachBadgesChanged()
    setNote({ ok: true, text: `${rec.source === 'screen' ? 'Screen recording' : rec.kind === 'video' ? 'Video' : 'Voice note'} sent. ${first} sees it under their check-in.` })
    onChanged?.()
    return res
  }
  async function attach(file) {
    if (!file) return
    setBusy('file'); setNote(null)
    const path = `${me}/${Date.now()}-${file.name}`
    const { error: upErr } = await supabase.storage.from('message-files').upload(path, file)
    if (upErr) { setBusy(''); return setNote({ ok: false, text: 'Upload failed: ' + upErr.message }) }
    const { error } = await supabase.from('messages').insert({ sender_id: me, recipient_id: c.client_id, body: `📎 ${file.name}`, msg_type: 'file', file_path: path, file_name: file.name })
    setBusy('')
    if (error) return setNote({ ok: false, text: 'Couldn’t send: ' + error.message })
    notifyEvent('message', { to: c.client_id })
    setNote({ ok: true, text: `${file.name} sent to their Messages.` })
  }

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden', borderLeft: `3px solid ${replied ? 'var(--green)' : 'var(--orange)'}` }} data-checkin-card={client?.full_name || ''} data-state={replied ? 'replied' : 'needs'}>
      <div style={{ padding: '18px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Avatar url={client?.avatar_url} name={client?.full_name} size={46} ring={`2px solid ${replied ? 'var(--green)' : 'var(--blue)'}`} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <Link to={`/coach/client/${c.client_id}?panel=checkins`} style={{ fontSize: 18, fontWeight: 800, color: 'inherit', textDecoration: 'none' }}>{client?.full_name || 'Client'}</Link>
            <div className="muted" style={{ fontSize: 14 }}>
              {due ? <>Due {md(due)}{due !== sent ? ` · sent ${md(sent)}` : ''}</> : <>Sent {md(sent)}</>}
              {c.form_name ? ` · ${c.form_name}` : ''}
              {c.edited_at && <span data-edited title={`They changed it after sending, ${new Date(c.edited_at).toLocaleString()}`} style={{ color: 'var(--gold)', fontWeight: 700 }}> · edited</span>}
            </div>
          </div>
          <span className="cw-pill" style={replied ? { background: 'rgba(76,175,109,0.16)', color: 'var(--green)' } : { background: 'rgba(255,85,0,0.14)', color: 'var(--orange-hot)' }}>
            {replied ? <><CheckCircle2 size={13} /> Replied</> : 'Needs reply'}
          </span>

        </div>

        {touch && <div style={{ fontSize: 13.5, marginTop: 8 }}><b>Last message to them:</b> {touch}</div>}
        <div style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {(card.facts.length > 0 || photos > 0) && (
            <div className="muted" style={{ fontSize: 13.5, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              {card.facts.join(' · ')}
              {photos > 0 && <Link to={`/coach/review/${c.client_id}`} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', color: 'var(--blue)' }}><Camera size={13} /> {photos} photo{photos === 1 ? '' : 's'}</Link>}
            </div>
          )}
          {card.bars.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: '16px 28px' }}>
              {card.bars.map(b => {
                const g = barGood(b)
                return (
                  <div key={b.label} data-bar={b.label}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, fontWeight: 700, marginBottom: 6 }}>
                      <span>{b.label}</span><span>{b.value}{b.max === 100 ? '%' : '/' + b.max}</span>
                    </div>
                    <div style={{ height: 9, borderRadius: 5, background: 'var(--steel)', overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: `${Math.min(100, (b.value / b.max) * 100)}%`, background: g >= 0.6 ? 'var(--green)' : g >= 0.4 ? 'var(--gold)' : 'var(--red)', borderRadius: 4 }} />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          {card.qa.map((q, i) => (
            <div key={i}>
              <strong style={{ display: 'block', fontSize: 15.5 }}>{q.label}</strong>
              <p className="muted" style={{ fontSize: 14.5, marginTop: 4, whiteSpace: 'pre-wrap' }}>{q.value}</p>
            </div>
          ))}
          {!card.bars.length && !card.qa.length && <p className="muted" style={{ fontSize: 14 }}>No answers on this one.</p>}
        </div>
      </div>

      <div style={{ borderTop: '1px solid var(--line)', background: 'rgba(255,255,255,.02)', padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontSize: 14, fontWeight: 600, borderBottom: '2px solid var(--blue)', alignSelf: 'flex-start', paddingBottom: 4 }}>Comments</div>
        {replied && (
          <div data-reply style={{ background: 'var(--steel)', borderRadius: 10, padding: '10px 12px', fontSize: 14, whiteSpace: 'pre-wrap' }}>
            <div className="muted" style={{ fontSize: 11.5, marginBottom: 3 }}>Your reply</div>
            {!(isMediaLabel(c.coach_feedback) && asList(c.feedback_media).length) && c.coach_feedback}
            <ReplyMedia items={c.feedback_media} />
          </div>
        )}
        <textarea rows={3} placeholder={replied ? `Add a follow-up (goes to ${first}’s Messages)…` : `Reply to ${first}’s check-in…`} value={text} onChange={e => setText(e.target.value)} aria-label="Check-in reply" />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <ReplyRecorder kind="audio" onSend={sendMedia} disabled={!!busy} />
          <ReplyRecorder kind="video" onSend={sendMedia} disabled={!!busy} />
          <ReplyRecorder kind="screen" onSend={sendMedia} disabled={!!busy} />
          <button type="button" className="btn-ghost" title="Send a photo, video or file" aria-label="Attach a file" onClick={() => fileRef.current?.click()} disabled={!!busy} style={{ padding: 7, display: 'flex' }}><Paperclip size={17} /></button>
          <input ref={fileRef} type="file" hidden onChange={e => { attach(e.target.files?.[0]); e.target.value = '' }} />
          {!replied && (aiDraft
            ? <button type="button" className="btn-ghost" onClick={() => setText(aiDraft)} style={{ padding: '6px 10px', fontSize: 13, display: 'flex', gap: 5, alignItems: 'center' }}><Sparkles size={14} color="var(--purple)" /> Use AI draft</button>
            : <Link to={`/coach/review/${c.client_id}`} className="btn-ghost" style={{ padding: '6px 10px', fontSize: 13, display: 'flex', gap: 5, alignItems: 'center', textDecoration: 'none' }}><Sparkles size={14} color="var(--purple)" /> Draft with AI</Link>)}
          <span style={{ flex: 1 }} />
          <button className="btn" disabled={!text.trim() || !!busy} onClick={send} style={{ padding: '8px 20px', fontSize: 14, background: 'var(--blue)', color: '#04121c', fontWeight: 800 }}>{busy === 'send' ? 'Sending…' : 'Send'}</button>
        </div>
        {note && <p role="status" style={{ fontSize: 13, color: note.ok ? 'var(--green)' : 'var(--red)' }}>{note.text}</p>}
      </div>
    </div>
  )
}
