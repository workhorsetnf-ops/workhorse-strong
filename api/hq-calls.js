// Calls booked in Workhorse HQ, copied here so clients get the Join button on Home, reminders, and
// the coach sees them on Calls and Today. HQ sends each change right away, then re-sends everything
// upcoming every few minutes, so a missed one fixes itself. Sending the same call twice changes nothing.
//   POST { calls: [{ id, emails, title, start, end, status, join_url, manage_url, note }] }
//   with header  x-hq-secret: <HQ_SHARED_SECRET>   (same secret as /api/hq-onboard)
// People without a client account here (leads) are skipped.
import { admin } from './_push.js'
import { secretOk } from './hq-onboard.js'

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const https = v => (/^https:\/\//i.test(String(v || '')) ? String(v).slice(0, 500) : null)
const same = (a, b) => new Date(a).getTime() === new Date(b).getTime()
const check = r => { if (r.error) throw new Error(r.error.message); return r.data }

export async function syncCalls(sb, calls) {
  const out = { saved: 0, cancelled: 0, unchanged: 0, skipped: 0 }
  const list = (Array.isArray(calls) ? calls : []).slice(0, 300)
    .filter(c => UUID.test(c?.id || '') && new Date(c.end) > new Date(c.start))
    .map(c => ({ ...c, emails: (c.emails || []).map(e => String(e || '').trim().toLowerCase()).filter(Boolean) }))
  if (!list.length) return out

  const emails = [...new Set(list.flatMap(c => c.emails))]
  const people = emails.length ? check(await sb.from('profiles').select('id, email').eq('role', 'client').in('email', emails)) : []
  const byEmail = new Map((people || []).map(p => [p.email, p.id]))
  const have = new Map((check(await sb.from('bookings').select('*').in('hq_booking_id', list.map(c => c.id))) || []).map(b => [b.hq_booking_id, b]))

  for (const c of list) {
    const old = have.get(c.id)
    const client = c.emails.map(e => byEmail.get(e)).find(Boolean)      // the email they booked with wins
    if (c.status !== 'booked' || !client) {
      if (old?.status === 'booked') {
        check(await sb.from('bookings').update({ status: 'cancelled', cancelled_at: new Date().toISOString() }).eq('id', old.id))
        out.cancelled++
      } else out.skipped++
      continue
    }
    const row = {
      client_id: client, starts_at: new Date(c.start).toISOString(), ends_at: new Date(c.end).toISOString(),
      video_url: https(c.join_url) || '', client_note: String(c.note || '').slice(0, 2000),
      hq_title: String(c.title || 'Coaching call').slice(0, 120), hq_manage_url: https(c.manage_url),
    }
    if (!old) {
      check(await sb.from('bookings').upsert({ ...row, status: 'booked', hq_booking_id: c.id }, { onConflict: 'hq_booking_id' }))
      out.saved++
      continue
    }
    const moved = !same(old.starts_at, row.starts_at) || !same(old.ends_at, row.ends_at)
    const status = old.status === 'completed' && !moved ? 'completed' : 'booked'   // marked Done here stays Done
    const changed = moved || old.status !== status
      || ['client_id', 'video_url', 'client_note', 'hq_title', 'hq_manage_url'].some(k => (old[k] ?? '') !== (row[k] ?? ''))
    if (!changed) { out.unchanged++; continue }
    check(await sb.from('bookings').update({ ...row, status, cancelled_at: null, cancelled_by: null }).eq('id', old.id))
    out.saved++
  }
  return out
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  if (!secretOk(req.headers['x-hq-secret'], String(process.env.HQ_SHARED_SECRET || '').trim())) return res.status(401).json({ error: 'Not allowed' })
  try { res.status(200).json({ ok: true, ...(await syncCalls(admin(), req.body?.calls)) }) }
  catch (e) { res.status(500).json({ error: e.message }) }
}
