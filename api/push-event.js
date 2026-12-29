// Instant notifications the app triggers after something happens:
//   { type: 'message', to: <user id> }  new message (coach <-> client only)
//   { type: 'checkin' }                  client submitted a check-in -> coach
//   { type: 'checkin_reply', to, checkin } coach replied on a check-in -> that client (Update 198)
//   { type: 'form_check_reply', to, id }  coach commented on a form check -> that client (Update 215)
//   { type: 'paperwork', to: [ids], kind: 'contract'|'form', title }  coach sent a contract/form -> those clients
//   { type: 'group', group: <group id> }  new group-chat message -> the other members
//   { type: 'broadcast', to: [ids] }      coach sent the same 1-on-1 message to many clients
//   { type: 'announcement', id }          coach posted an announcement -> every active client
//   { type: 'group_call', id }            coach posted a Workhorse 90 group call -> its members (Update 180)
// The server re-checks who is allowed to notify whom; the app can't spoof it.
import { admin, sendToUsers, userFromReq, prefsFor, staffIds } from './_push.js'
import { groupAccess } from '../src/lib/groupAccess.js'

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  try {
    const sb = admin()
    const me = await userFromReq(sb, req)
    if (!me) return res.status(401).json({ error: 'Not signed in' })
    const { type, to } = req.body || {}
    const first = String(me.full_name || '').split(/\s+/)[0] || (me.role === 'coach' ? 'Your coach' : 'A client')

    if (type === 'message') {
      const { data: rec } = await sb.from('profiles').select('id, role').eq('id', to).single()
      if (!rec || rec.role === me.role) return res.status(403).json({ error: 'Not allowed' })   // coach<->client only
      // the newest message from me to them, so the preview is real
      const { data: m } = await sb.from('messages').select('body, created_at').eq('sender_id', me.id).eq('recipient_id', to).order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (!m || Date.now() - new Date(m.created_at).getTime() > 5 * 60 * 1000) return res.json({ skipped: 'no recent message' })
      // a message to the coach also reaches active assistants (they share the inbox)
      const targets = rec.role === 'coach' ? await staffIds(sb) : [to]
      const allPrefs = await prefsFor(sb, targets)
      const want = targets.filter(id => !allPrefs[id] || allPrefs[id].messages !== false)
      if (!want.length) return res.json({ skipped: 'muted' })
      const preview = String(m.body || '').slice(0, 120)
      return res.json(await sendToUsers(sb, want, {
        title: me.role === 'coach' ? `Message from ${first}` : `${first} sent you a message`,
        body: preview, url: rec.role === 'coach' ? `/coach/messages?client=${me.id}` : '/app/messages', tag: `msg-${me.id}`,
      }))
    }

    if (type === 'checkin') {
      if (me.role !== 'client') return res.status(403).json({ error: 'Not allowed' })
      const ids = await staffIds(sb)   // the coach and any active assistants
      const prefs = await prefsFor(sb, ids)
      const want = ids.filter(id => !prefs[id] || prefs[id].checkin !== false)
      return res.json(await sendToUsers(sb, want, { title: `${first} checked in`, body: 'Their weekly check-in is ready to review.', url: `/coach/review/${me.id}`, tag: `checkin-${me.id}` }))
    }

    if (type === 'checkin_reply') {
      if (!(me.role === 'coach' || (me.role === 'assistant' && (me.status || 'active') === 'active'))) return res.status(403).json({ error: 'Not allowed' })
      const { data: ck } = await sb.from('checkins').select('id, client_id, coach_feedback').eq('id', req.body.checkin).maybeSingle()
      if (!ck || ck.client_id !== to || !String(ck.coach_feedback || '').trim()) return res.json({ skipped: 'no reply on that check-in' })
      const prefs = await prefsFor(sb, [to])
      if (prefs[to] && prefs[to].messages === false) return res.json({ skipped: 'muted' })
      return res.json(await sendToUsers(sb, [to], {
        title: `${first} replied to your check-in`, body: String(ck.coach_feedback).slice(0, 120), url: `/app/checkin?open=${ck.id}`, tag: `checkin-reply-${ck.id}`,
      }))
    }

    if (type === 'form_check_reply') {
      if (!(me.role === 'coach' || (me.role === 'assistant' && (me.status || 'active') === 'active'))) return res.status(403).json({ error: 'Not allowed' })
      const { data: fc } = await sb.from('form_checks').select('*').eq('id', String(req.body.id || '')).maybeSingle()
      if (!fc || fc.client_id !== to) return res.json({ skipped: 'no such form check' })
      const { data: c } = await sb.from('form_check_comments').select('body, created_at').eq('form_check_id', fc.id).neq('sender_id', to).order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (!c || Date.now() - new Date(c.created_at).getTime() > 5 * 60 * 1000) return res.json({ skipped: 'no recent comment' })
      const prefs = await prefsFor(sb, [to])
      if (prefs[to] && prefs[to].messages === false) return res.json({ skipped: 'muted' })
      return res.json(await sendToUsers(sb, [to], {
        title: `Form check: ${String(fc.exercise_name || fc.title || 'your lift').slice(0, 60)}`, body: String(c.body || '').slice(0, 120),
        url: `/app/form-checks?open=${fc.id}`, tag: `form-check-${fc.id}`,
      }))
    }

    if (type === 'paperwork') {
      if (me.role !== 'coach') return res.status(403).json({ error: 'Not allowed' })
      const ids = Array.isArray(to) ? to.filter(x => typeof x === 'string').slice(0, 500) : []
      if (!ids.length) return res.json({ skipped: 'nobody' })
      const { data: recs } = await sb.from('profiles').select('id').in('id', ids).eq('role', 'client')
      const clientIds = (recs || []).map(r => r.id)
      const prefs = await prefsFor(sb, clientIds)
      const want = clientIds.filter(id => !prefs[id] || prefs[id].messages !== false)
      const isContract = req.body?.kind === 'contract'
      const what = String(req.body?.title || '').slice(0, 80)
      return res.json(await sendToUsers(sb, want, {
        title: isContract ? 'Something to sign ✍️' : 'A quick form for you 📋',
        body: `${first} sent you ${isContract ? 'an agreement' : 'a form'}${what ? `: ${what}` : ''}. Tap to open it.`,
        url: isContract ? '/app/contracts' : '/app/intake-forms', tag: `paperwork-${isContract ? 'contract' : 'form'}`,
      }))
    }

    if (type === 'group') {
      const gid = String(req.body?.group || '')
      const { data: g } = await sb.from('message_groups').select('id, name, archived').eq('id', gid).maybeSingle()
      if (!g) return res.status(404).json({ error: 'No such group' })
      const { data: mem } = await sb.from('message_group_members').select('profile_id, profiles(role)').eq('group_id', gid)
      const members = mem || []
      if (me.role !== 'coach' && !members.some(m => m.profile_id === me.id)) return res.status(403).json({ error: 'Not allowed' })
      const { data: m } = await sb.from('group_messages').select('body, created_at').eq('group_id', gid).eq('sender_id', me.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (!m || Date.now() - new Date(m.created_at).getTime() > 5 * 60 * 1000) return res.json({ skipped: 'no recent message' })
      const others = members.filter(x => x.profile_id !== me.id)
      const prefs = await prefsFor(sb, others.map(x => x.profile_id))
      const want = others.filter(x => !prefs[x.profile_id] || prefs[x.profile_id].messages !== false)
      const msg = { title: `${first} in ${g.name}`, body: String(m.body || '').slice(0, 120), tag: `grp-${gid}` }
      const coaches = want.filter(x => x.profiles?.role === 'coach').map(x => x.profile_id)
      const clients = want.filter(x => x.profiles?.role !== 'coach').map(x => x.profile_id)
      const [a, b] = await Promise.all([
        sendToUsers(sb, coaches, { ...msg, url: '/coach/messages' }),
        sendToUsers(sb, clients, { ...msg, url: '/app/messages' }),
      ])
      return res.json({ sent: (a.sent || 0) + (b.sent || 0) })
    }

    if (type === 'broadcast') {
      if (me.role !== 'coach') return res.status(403).json({ error: 'Not allowed' })
      const ids = Array.isArray(to) ? to.filter(x => typeof x === 'string').slice(0, 500) : []
      if (!ids.length) return res.json({ skipped: 'nobody' })
      // only people who really just got a message from me
      const since = new Date(Date.now() - 5 * 60 * 1000).toISOString()
      const { data: sent } = await sb.from('messages').select('recipient_id, body').eq('sender_id', me.id).in('recipient_id', ids).gte('created_at', since)
      const got = [...new Set((sent || []).map(r => r.recipient_id))]
      if (!got.length) return res.json({ skipped: 'no recent message' })
      const prefs = await prefsFor(sb, got)
      const want = got.filter(id => !prefs[id] || prefs[id].messages !== false)
      return res.json(await sendToUsers(sb, want, {
        title: `Message from ${first}`, body: String(sent[0].body || '').slice(0, 120), url: '/app/messages', tag: `msg-${me.id}`,
      }))
    }

    if (type === 'announcement') {
      if (me.role !== 'coach') return res.status(403).json({ error: 'Not allowed' })
      const { data: a } = await sb.from('announcements').select('title, body, created_at, ended_at').eq('id', String(req.body?.id || '')).maybeSingle()
      if (!a || a.ended_at || Date.now() - new Date(a.created_at).getTime() > 5 * 60 * 1000) return res.json({ skipped: 'no new announcement' })
      const { data: recs } = await sb.from('profiles').select('id').eq('role', 'client').eq('status', 'active')
      const ids = (recs || []).map(r => r.id)
      const prefs = await prefsFor(sb, ids)
      const want = ids.filter(id => !prefs[id] || prefs[id].messages !== false)
      return res.json(await sendToUsers(sb, want, {
        title: `📢 ${String(a.title).slice(0, 80)}`, body: String(a.body || 'Tap to read.').slice(0, 120), url: '/app', tag: 'announcement',
      }))
    }

    if (type === 'group_call') {
      if (me.role !== 'coach') return res.status(403).json({ error: 'Not allowed' })
      const { data: c } = await sb.from('group_calls').select('title, starts_at, created_at').eq('id', String(req.body?.id || '')).maybeSingle()
      if (!c || Date.now() - new Date(c.created_at).getTime() > 5 * 60 * 1000) return res.json({ skipped: 'no new call' })
      const { data: recs } = await sb.from('profiles').select('id, plan, group_status, group_tier, group_access_until').eq('plan', 'group').eq('group_tier', 'w90')
      const ids = (recs || []).filter(m => groupAccess(m)).map(m => m.id)
      const prefs = await prefsFor(sb, ids)
      const want = ids.filter(id => !prefs[id] || prefs[id].calls !== false)
      const when = new Date(c.starts_at).toLocaleString('en-US', { timeZone: process.env.COACH_TIMEZONE || 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
      return res.json(await sendToUsers(sb, want, {
        title: `📅 ${String(c.title).slice(0, 70)}`, body: `${when}. It’s on your Home screen with the join link.`, url: '/app', tag: 'group-call',
      }))
    }

    res.status(400).json({ error: 'Unknown type' })
  } catch (e) { res.status(500).json({ error: e.message }) }
}
