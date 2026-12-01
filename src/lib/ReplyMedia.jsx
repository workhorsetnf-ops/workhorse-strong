// Plays the voice/video replies saved on a check-in (Update 202). Links are
// signed for an hour, fetched when the list shows, so the files stay private.
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { REPLY_BUCKET, asList, fmtSeconds } from './checkinMedia'

export default function ReplyMedia({ items }) {
  const list = asList(items)
  const [urls, setUrls] = useState({})
  const key = list.map(i => i.path).join('|')
  useEffect(() => {
    let live = true
    for (const it of list) {
      if (!it?.path || urls[it.path]) continue
      Promise.resolve(supabase.storage.from(REPLY_BUCKET).createSignedUrl(it.path, 3600))
        .then(r => { if (live && r?.data?.signedUrl) setUrls(u => ({ ...u, [it.path]: r.data.signedUrl })) })
        .catch(() => {})
    }
    return () => { live = false }
  }, [key])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
      {list.map(it => (
        <div key={it.path} data-reply-media={it.kind}>
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 3 }}>
            {it.source === 'screen' ? '🖥 Screen recording' : it.kind === 'video' ? '🎥 Video' : '🎙 Voice note'}{it.seconds ? ` · ${fmtSeconds(it.seconds)}` : ''}
          </div>
          {!urls[it.path]
            ? <div className="muted" style={{ fontSize: 12.5 }}>Loading…</div>
            : it.kind === 'video'
              ? <video src={urls[it.path]} controls playsInline preload="metadata" style={{ width: '100%', maxWidth: it.source === 'screen' ? 720 : 420, borderRadius: 8, background: '#000' }} />
              : <audio src={urls[it.path]} controls preload="metadata" style={{ width: '100%', maxWidth: 420 }} />}
        </div>
      ))}
    </div>
  )
}
