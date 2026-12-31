// Update 201: comments the coach left on the client's workouts, daily logs and
// insights in the last 2 weeks, each with its own reply box. Hidden when
// there's nothing (or before migration 201). Viewing marks them read.
import { useEffect, useState } from 'react'
import { MessageSquare } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { groupThreads, threadLabel } from '../../lib/sessionComments'
import SessionThread from '../SessionThread'

const SHOW = 3

export default function CoachCommentsCard({ profile }) {
  const [threads, setThreads] = useState(null)
  const [coachId, setCoachId] = useState(null)
  const [all, setAll] = useState(false)

  useEffect(() => {
    if (!profile?.id) return
    let live = true
    const since = new Date(Date.now() - 14 * 864e5).toISOString()
    supabase.from('session_comments').select('*').eq('client_id', profile.id).gte('created_at', since)
      .order('created_at', { ascending: true })
      .then(({ data, error }) => {
        if (!live || error) return
        // only threads the coach has started or written in
        const t = groupThreads(data || [], profile.id).filter(x => x.comments.some(c => c.author_id !== profile.id))
        setThreads(t)
        if (t.some(x => x.unread)) supabase.rpc('mark_session_comments_read').then(() => {}, () => {})
      })
    supabase.from('profiles').select('id').eq('role', 'coach').limit(1).maybeSingle()
      .then(({ data }) => { if (live) setCoachId(data?.id || null) })
    return () => { live = false }
  }, [profile?.id])

  if (!threads || !threads.length) return null
  const unread = threads.filter(t => t.unread).length
  return (
    <div className="card" data-coach-comments style={{ display: 'flex', flexDirection: 'column', gap: 14, borderLeft: '3px solid var(--orange)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <MessageSquare size={18} color="var(--orange-hot)" />
        <strong style={{ fontSize: 17, flex: 1 }}>Coach comments</strong>
        {unread > 0 && <span style={{ background: 'var(--orange)', color: '#140A02', borderRadius: 999, padding: '1px 9px', fontSize: 12, fontWeight: 800 }}>{unread} new</span>}
      </div>
      {(all ? threads : threads.slice(0, SHOW)).map(t => (
        <div key={t.key} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="eyebrow" style={{ fontSize: 11 }}>{threadLabel(t.kind, t.ref_date)}{t.unread ? ' · new' : ''}</span>
          <SessionThread side="client" me={profile.id} clientId={profile.id} recipientId={coachId} kind={t.kind} refDate={t.ref_date} initial={t.comments} />
        </div>
      ))}
      {threads.length > SHOW && (
        <button type="button" className="btn-ghost" style={{ alignSelf: 'flex-start', padding: '5px 12px', fontSize: 13 }} onClick={() => setAll(a => !a)}>
          {all ? 'Show less' : `Show ${threads.length - SHOW} more`}
        </button>
      )}
    </div>
  )
}
