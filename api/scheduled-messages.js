// Sends scheduled messages (Update 219). Vercel Cron, every 5 minutes.
// Each lands in the client's 1:1 thread from the coach's account with a phone
// push, exactly like one typed by hand.
//
// Safe to run twice or at the same time: a client is claimed (unique row per
// message, send time and client) before their message is written.
import { admin, sendToUsers, prefsFor } from './_push.js'
import { nextRun, recipientsFor, fillName, TOO_LATE_MS } from '../src/lib/scheduled.js'

export default async function handler(req, res) {
  // same rule as the other jobs. Without a secret set, a stranger could only make it
  // send what is already due.
  if (process.env.CRON_SECRET && (req.headers.authorization || '') !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ error: 'Unauthorized' })
  try { res.json(await runScheduled(admin(), new Date())) } catch (e) { res.status(500).json({ error: e.message }) }
}

export async function runScheduled(sb, now, push = sendToUsers) {
  const out = { due: 0, sent: 0, pushed: 0, late: 0, errors: [] }
  const { data: due, error } = await sb.from('scheduled_messages').select('*').eq('status', 'scheduled').lte('next_at', now.toISOString()).order('next_at').limit(50)
  if (error) throw new Error(error.message)
  if (!due?.length) return out
  out.due = due.length

  const [{ data: coach }, { data: clients, error: cErr }] = await Promise.all([
    sb.from('profiles').select('id, full_name').eq('role', 'coach').order('created_at').limit(1).maybeSingle(),
    sb.from('profiles').select('*').eq('role', 'client'),
  ])
  if (!coach || cErr) throw new Error(cErr?.message || 'No coach account')
  const first = String(coach.full_name || '').split(/\s+/)[0] || 'your coach'
  const toPush = []

  for (const s of due) {
    const runAt = s.next_at
    const tooLate = now - new Date(runAt) > TOO_LATE_MS
    let n = 0, failed = 0
    if (tooLate) out.late++
    else for (const c of recipientsFor(s, clients, now)) {
      const { data: claim, error: claimErr } = await sb.from('scheduled_message_sends')
        .upsert({ schedule_id: s.id, run_at: runAt, client_id: c.id }, { onConflict: 'schedule_id,run_at,client_id', ignoreDuplicates: true }).select('id')
      if (claimErr) { failed++; out.errors.push(claimErr.message); continue }
      if (!claim?.length) { n++; continue }     // already handled by an earlier or parallel run
      const body = fillName(s.body, c.full_name)
      const { data: msg, error: msgErr } = await sb.from('messages').insert({
        sender_id: coach.id, recipient_id: c.id, body, msg_type: s.msg_type || 'text',
        audio_path: s.audio_path || null, file_path: s.file_path || null, file_name: s.file_name || null,
      }).select('id').single()
      if (msgErr) {
        failed++; out.errors.push(msgErr.message)
        await sb.from('scheduled_message_sends').update({ error: msgErr.message }).eq('id', claim[0].id)
        continue
      }
      await sb.from('scheduled_message_sends').update({ message_id: msg.id }).eq('id', claim[0].id)
      n++; out.sent++
      toPush.push({ id: c.id, body })
    }

    // line up the next one, or finish. Only if it wasn't edited in the meantime.
    const next = nextRun(s, now)
    await sb.from('scheduled_messages').update({
      next_at: next ? next.toISOString() : null, status: next ? 'scheduled' : 'done', last_at: runAt, last_count: n,
      last_note: tooLate ? 'Not sent: the app was more than 6 hours late getting to it.' : failed ? `${failed} couldn't be delivered.` : n ? null : 'Nobody matched, so nothing was sent.',
    }).eq('id', s.id).eq('next_at', runAt)
  }

  if (toPush.length) {
    try {
      const prefs = await prefsFor(sb, [...new Set(toPush.map(p => p.id))])
      for (const p of toPush) {
        if (prefs[p.id]?.messages === false) continue
        const r = await push(sb, [p.id], { title: `Message from ${first}`, body: p.body.slice(0, 120), url: '/app/messages', tag: `msg-${coach.id}` })
        out.pushed += r?.sent || 0
      }
    } catch (e) { out.errors.push(`push: ${e.message}`) }
  }
  return out
}
