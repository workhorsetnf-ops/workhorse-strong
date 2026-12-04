// Automated client messages, once a day (Update 209; Vercel Cron, see vercel.json).
// The decisions live in src/lib/autoMessages.js — the coach's Auto messages
// page previews exactly the same plan.
//
// Does nothing until the coach turns it on (auto_message_settings.enabled).
// Each message goes into the client's Coach chat from the coach's account,
// plus a phone push (unless they muted message notifications). Rung 3 adds a
// task to the coach's Today's Tasks instead of messaging. Everything sent is
// logged in auto_message_log, which is also what stops repeats.
//
// Env: CRON_SECRET (Vercel sends it on cron calls), COACH_TIMEZONE (optional).
import { admin, sendToUsers, prefsFor, localDateIn, userFromReq } from './_push.js'
import { planToday } from '../src/lib/autoMessages.js'

export default async function handler(req, res) {
  try {
    const sb = admin()
    // the daily cron, or the coach pressing "Send now" on the Auto messages page
    const isCron = !process.env.CRON_SECRET || (req.headers.authorization || '') === `Bearer ${process.env.CRON_SECRET}`
    if (!isCron) {
      const me = await userFromReq(sb, req)
      if (me?.role !== 'coach') return res.status(401).json({ error: 'Unauthorized' })
    }
    const today = localDateIn(process.env.COACH_TIMEZONE || 'America/New_York')
    res.json(await runAutoMessages(sb, today))
  } catch (e) { res.status(500).json({ error: e.message }) }
}

export async function runAutoMessages(sb, today, now = Date.now(), push = sendToUsers) {
  const { settings, coachId, plans } = await planToday(sb, today, now)
  if (!settings?.enabled) return { today, skipped: 'turned off' }
  if (!coachId) return { today, skipped: 'no coach account' }

  const out = { today, messages: 0, tasks: 0, pushed: 0, errors: [] }
  const coach = (await sb.from('profiles').select('full_name').eq('id', coachId).maybeSingle()).data
  const first = String(coach?.full_name || '').split(/\s+/)[0] || 'Your coach'
  const toPush = []

  for (const p of plans) {
    if (p.task) {
      const { data: task, error } = await sb.from('coach_tasks').insert({ title: p.task.title, due_date: today }).select('id').single()
      if (error) { out.errors.push(`task ${p.client.id}: ${error.message}`); continue }
      await sb.from('auto_message_log').insert({ client_id: p.client.id, trigger: p.task.trigger, rung: 3, task_id: task.id, sent_on: today })
      out.tasks++
    }
    if (p.message) {
      const { data: msg, error } = await sb.from('messages').insert({ sender_id: coachId, recipient_id: p.client.id, body: p.message.body, msg_type: 'text' }).select('id').single()
      if (error) { out.errors.push(`message ${p.client.id}: ${error.message}`); continue }
      await sb.from('auto_message_log').insert({ client_id: p.client.id, trigger: p.message.trigger, rung: p.message.rung, ref: p.message.ref, message_id: msg.id, body: p.message.body, sent_on: today })
      out.messages++
      toPush.push(p)
    }
  }

  // phone push, same as when the coach sends a message by hand
  if (toPush.length) {
    try {
      const prefs = await prefsFor(sb, toPush.map(p => p.client.id))
      for (const p of toPush) {
        if (prefs[p.client.id]?.messages === false) continue
        const r = await push(sb, [p.client.id], { title: `Message from ${first}`, body: p.message.body.slice(0, 120), url: '/app/messages', tag: `msg-${coachId}` })
        out.pushed += r?.sent || 0
      }
    } catch (e) { out.errors.push(`push: ${e.message}`) }
  }
  return out
}
