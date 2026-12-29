// Update 201: CoachRx-style comments that stay on the workout / daily log /
// insights they're about. Thread = (client, kind, ref_date); insights threads
// ignore the date and show the most recent comments.
import { supabase } from './supabase'
import { notifyEvent } from './push'
import { mediaLabel } from './checkinMedia'

export const KIND_LABEL = { workout: 'Workout', lifestyle: 'Daily log', insights: 'Your insights' }

export function prettyDate(ymd) {
  if (!ymd) return ''
  const d = new Date(String(ymd).slice(0, 10) + 'T00:00:00')
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
}

// "Workout · Mon, Nov 30" — used as the thread heading and the chat prefix
export function threadLabel(kind, refDate, title) {
  const base = title || KIND_LABEL[kind] || 'Comment'
  return kind === 'insights' ? base : `${base} · ${prettyDate(refDate)}`
}

// Rows → threads, newest activity first; a thread whose last word is the
// other person's (i.e. waiting on me) comes before the rest.
export function groupThreads(rows, me) {
  const by = {}
  for (const r of rows || []) {
    const key = r.kind === 'insights' ? 'insights' : `${r.kind}|${r.ref_date}`
    ;(by[key] ||= { key, kind: r.kind, ref_date: r.ref_date, comments: [] }).comments.push(r)
  }
  const threads = Object.values(by).map(t => {
    t.comments.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    const last = t.comments[t.comments.length - 1]
    t.last_at = last.created_at
    t.waiting = last.author_id !== me
    t.unread = t.comments.some(c => c.author_id !== me && !c.read_at)
    if (t.kind === 'insights') t.ref_date = last.ref_date
    return t
  })
  return threads.sort((a, b) => (b.waiting - a.waiting) || String(b.last_at).localeCompare(String(a.last_at)))
}

// null = table missing (migration not run yet) so callers can fall back
export async function loadThread(clientId, kind, refDate) {
  let q = supabase.from('session_comments').select('*').eq('client_id', clientId).eq('kind', kind)
  if (kind !== 'insights') q = q.eq('ref_date', refDate)
  const { data, error } = await q.order('created_at', { ascending: true }).limit(50)
  if (error) return null
  return kind === 'insights' ? (data || []).slice(-10) : data || []
}

// Save the comment on the session; optionally drop a copy in Messages
// (that's what pings the other side). Returns { row, error, fallback }.
export async function postComment({ me, clientId, recipientId, kind, refDate, title, body, alsoChat, media }) {
  const text = String(body || '').trim() || (media ? mediaLabel(media.kind) : '')
  if (!text) return { error: { message: 'Empty comment' } }
  const row = { client_id: clientId, author_id: me, kind, ref_date: refDate, body: text.slice(0, 2000), ...(media ? { media: [media] } : {}) }
  const { data, error } = await supabase.from('session_comments').insert(row).select().single()
  // a recording can't go to Messages in its place, so say so rather than lose it
  if (error && media) return { error }
  const fallback = !!error   // table missing: still get the words to them as a message
  if ((alsoChat || fallback) && recipientId) {
    const { error: mErr } = await supabase.from('messages').insert({ sender_id: me, recipient_id: recipientId, body: `Re: ${threadLabel(kind, refDate, title)} — ${text}${media ? ' (play it on your Home screen, under Coach comments)' : ''}` })
    if (!mErr) notifyEvent('message', { to: recipientId })
    if (fallback) return { row: null, error: mErr, fallback: true }
  }
  return { row: data || { ...row, created_at: new Date().toISOString() }, error, fallback }
}
