import { useEffect, useRef, useState } from 'react'
import { coachBadgesChanged } from '../../lib/coachBadges'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { notifyEvent } from '../../lib/push'
import ReplyRecorder from '../../lib/ReplyRecorder'
import CommentBody from '../CommentBody'
import { uploadRecording, dropRecording, mediaLabel } from '../../lib/checkinMedia'
import { loomIds } from '../../lib/loom'
import { checkName, checkDay, tagText, loadSetNumbers, formChecksWaiting } from '../../lib/formChecks'

export default function CoachFormChecks() {
  const { inboxId: me } = useAuth()   // the coach's account, also for an assistant
  const [items, setItems] = useState([])
  const [clientsById, setClientsById] = useState({})
  const [filter, setFilter] = useState('pending')
  const [open, setOpen] = useState(null)
  const [videoUrl, setVideoUrl] = useState({})
  const [cantPlay, setCantPlay] = useState({})
  const [comments, setComments] = useState({})
  const [reply, setReply] = useState('')
  const [replies, setReplies] = useState(new Set())   // videos with a client reply you haven't seen
  const bottomRef = useRef(null)

  const loadReplies = async () => { try { setReplies((await formChecksWaiting(supabase, me)).replies) } catch { /* keep what we had */ } }

  async function load() {
    loadReplies()
    const [{ data: items }, { data: clients }] = await Promise.all([
      supabase.from('form_checks').select('*').order('created_at', { ascending: false }),
      supabase.from('profiles').select('id, full_name').eq('role', 'client').neq('status', 'exited'),
    ])
    const ids = new Set((clients || []).map(c => c.id))
    const shown = (items || []).filter(i => ids.has(i.client_id))   // hide archived clients' videos
    setItems(shown)
    setClientsById(Object.fromEntries((clients || []).map(c => [c.id, c.full_name])))
    // weight, reps and RIR as logged for the filmed set (Update 215)
    setItems(await loadSetNumbers(supabase, shown))
  }
  useEffect(() => { load() }, [me])

  async function openItem(item) {
    if (open) loadReplies()          // the one just closed has been read
    if (open === item.id) { setOpen(null); return }
    setOpen(item.id)
    if (!videoUrl[item.id]) {
      const { data } = await supabase.storage.from('form-checks').createSignedUrl(item.video_path, 3600)
      if (data?.signedUrl) setVideoUrl(v => ({ ...v, [item.id]: data.signedUrl }))
    }
    const { data: c } = await supabase.from('form_check_comments').select('*').eq('form_check_id', item.id).order('created_at')
    setComments(cm => ({ ...cm, [item.id]: c || [] }))
    setTimeout(() => bottomRef.current?.scrollIntoView?.(), 100)
    // client replies on this one now count as seen (lights the Form Checks tab until then)
    if ((c || []).some(x => x.sender_id !== me && !x.read_at)) {
      await supabase.from('form_check_comments').update({ read_at: new Date().toISOString() })
        .eq('form_check_id', item.id).neq('sender_id', me).is('read_at', null)
      coachBadgesChanged()
    }
  }

  // voice, video or screen reply; anything already typed goes with it (Update 240)
  async function sendMedia(item, rec) {
    const up = await uploadRecording(supabase, item.client_id, `form-${item.id}`, rec)
    if (up.error) return up
    const { error } = await supabase.from('form_check_comments')
      .insert({ form_check_id: item.id, sender_id: me, body: reply.trim() || mediaLabel(up.item.kind), media: [up.item] })
    if (error) { dropRecording(supabase, up.item); return { error } }
    setReply('')
    await afterSend(item.id)
    return up
  }

  async function send(itemId) {
    if (!reply.trim()) return
    const body = reply.trim()
    setReply('')
    const { error } = await supabase.from('form_check_comments').insert({ form_check_id: itemId, sender_id: me, body })
    if (error) { setReply(body); alert('That didn’t send: ' + error.message); return }
    await afterSend(itemId)
  }

  async function afterSend(itemId) {
    notifyEvent('form_check_reply', { to: items.find(i => i.id === itemId)?.client_id, id: itemId })
    await supabase.from('form_checks').update({ reviewed: true }).eq('id', itemId)
    coachBadgesChanged()
    const { data: c } = await supabase.from('form_check_comments').select('*').eq('form_check_id', itemId).order('created_at')
    setComments(cm => ({ ...cm, [itemId]: c || [] }))
    load()
    setTimeout(() => bottomRef.current?.scrollIntoView?.(), 100)
  }

  async function markReviewed(itemId, val) {
    await supabase.from('form_checks').update({ reviewed: val }).eq('id', itemId)
    coachBadgesChanged()
    load()
  }

  const filtered = items.filter(i => filter === 'all' ? true : filter === 'pending' ? !i.reviewed || replies.has(i.id) : i.reviewed)

  return (
    <div>
      <div className="eyebrow">Review</div>
      <h1 style={{ fontSize: 28, margin: '6px 0 16px' }}>Form Checks</h1>

      <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
        {['pending', 'reviewed', 'all'].map(f => (
          <button key={f} className={filter === f ? 'btn' : 'btn-ghost'} style={{ textTransform: 'capitalize' }} onClick={() => setFilter(f)}>{f}</button>
        ))}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {filtered.map(item => (
          <div className="card" key={item.id}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', flexWrap: 'wrap', gap: 8 }} onClick={() => openItem(item)}>
              <div>
                <strong style={{ fontSize: 15 }}>{clientsById[item.client_id] || 'Client'}</strong>
                <span style={{ marginLeft: 8 }}>{checkName(item)}</span>
                <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{[tagText(item), checkDay(item)].filter(Boolean).join(' · ')}</div>
              </div>
              <span style={{ fontSize: 11, fontWeight: 800, textTransform: 'uppercase', color: item.reviewed && !replies.has(item.id) ? 'var(--green)' : 'var(--orange-hot)' }}>
                {!item.reviewed ? 'Needs review' : replies.has(item.id) ? 'New reply' : 'Reviewed'}
              </span>
            </div>

            {open === item.id && (
              <div style={{ marginTop: 12, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                {videoUrl[item.id]
                  ? <video src={videoUrl[item.id]} controls playsInline onError={() => setCantPlay(c => ({ ...c, [item.id]: true }))} style={{ width: '100%', borderRadius: 8, maxHeight: 420 }} />
                  : <p className="muted" style={{ fontSize: 13 }}>Loading video…</p>}
                {cantPlay[item.id] && <p style={{ fontSize: 13.5, marginTop: 8 }}>This browser can’t play the clip. <a href={videoUrl[item.id]} target="_blank" rel="noreferrer">Open the video file</a> or watch it on your phone.</p>}
                {item.notes && <p style={{ fontSize: 13.5, marginTop: 8 }}><span className="muted">Client note: </span>{item.notes}</p>}

                <div className="chat-scroll" style={{ marginTop: 10, maxHeight: (comments[item.id] || []).some(c => c.media?.length || loomIds(c.body).length) ? 460 : 220, overflowY: 'auto' }}>
                  {(comments[item.id] || []).map(c => (
                    <div key={c.id} className={`bubble ${c.sender_id === me ? 'me' : 'them'}`}><CommentBody text={c.body} media={c.media} />{c.sent_by_name && <div style={{ fontSize: 10.5, opacity: 0.7, marginTop: 3 }}>sent by {c.sent_by_name}</div>}</div>
                  ))}
                  <div ref={bottomRef} />
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <input placeholder="Leave feedback or paste a Loom link…" value={reply} onChange={e => setReply(e.target.value)} onKeyDown={e => e.key === 'Enter' && send(item.id)} />
                  <button className="btn" onClick={() => send(item.id)}>Send</button>
                  {item.reviewed
                    ? <button className="btn-ghost" onClick={() => markReviewed(item.id, false)}>Mark pending</button>
                    : <button className="btn-ghost" onClick={() => markReviewed(item.id, true)}>Mark reviewed</button>}
                </div>
                <div data-record-reply style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                  {['audio', 'video', 'screen'].map(k => <ReplyRecorder key={k} kind={k} onSend={rec => sendMedia(item, rec)} />)}
                </div>
              </div>
            )}
          </div>
        ))}
        {filtered.length === 0 && <div className="card muted">Nothing here.</div>}
      </div>
    </div>
  )
}
