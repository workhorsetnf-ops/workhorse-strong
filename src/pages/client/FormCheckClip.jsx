// One form check, opened: the video, the client's note and the back-and-forth
// with the coach. Used on the exercise itself and in Past form checks (Update 215).
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { badgesChanged } from '../../lib/push'
import { FORM_BUCKET } from '../../lib/formChecks'
import CommentBody from '../CommentBody'
import { loomIds } from '../../lib/loom'

export default function FormCheckClip({ item, me, onChanged }) {
  const [url, setUrl] = useState('')
  const [urlErr, setUrlErr] = useState(false)
  const [comments, setComments] = useState(item.comments || [])
  const [reply, setReply] = useState('')
  const [err, setErr] = useState('')

  async function loadComments() {
    const { data } = await supabase.from('form_check_comments').select('*').eq('form_check_id', item.id).order('created_at')
    if (data) setComments(data)
    return data || []
  }
  useEffect(() => {
    let live = true
    supabase.storage.from(FORM_BUCKET).createSignedUrl(item.video_path, 3600).then(({ data }) => {
      if (!live) return
      if (data?.signedUrl) setUrl(data.signedUrl); else setUrlErr(true)
    }).catch(() => { if (live) setUrlErr(true) })
    loadComments().then(async rows => {
      if (!rows.some(c => c.sender_id !== me && !c.read_at)) return
      await supabase.from('form_check_comments').update({ read_at: new Date().toISOString() })
        .eq('form_check_id', item.id).neq('sender_id', me).is('read_at', null)
      badgesChanged()
      if (live) onChanged?.()
    })
    return () => { live = false }
  }, [item.id])

  async function send() {
    const body = reply.trim()
    if (!body) return
    setErr('')
    const { error } = await supabase.from('form_check_comments').insert({ form_check_id: item.id, sender_id: me, body })
    if (error) return setErr('That didn’t send. Try again.')
    setReply('')
    loadComments()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
      {url ? <video src={url} controls playsInline preload="metadata" style={{ width: '100%', borderRadius: 8, maxHeight: 360, background: '#000' }} />
        : <p className="muted" style={{ fontSize: 13 }}>{urlErr ? 'Couldn’t load the video. Check your signal and reopen it.' : 'Loading video…'}</p>}
      {item.notes && <p style={{ fontSize: 13.5 }}><span className="muted">Your note: </span>{item.notes}</p>}
      {comments.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: comments.some(c => c.media?.length || loomIds(c.body).length) ? 460 : 240, overflowY: 'auto' }}>
          {comments.map(c => <div key={c.id} className={`bubble ${c.sender_id === me ? 'me' : 'them'}`}><CommentBody text={c.body} media={c.media} /></div>)}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <input aria-label="Reply to your coach" placeholder="Reply to your coach…" value={reply} onChange={e => setReply(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} />
        <button type="button" className="btn" onClick={send}>Send</button>
      </div>
      {err && <p style={{ fontSize: 12.5, color: 'var(--red)' }}>{err}</p>}
    </div>
  )
}
