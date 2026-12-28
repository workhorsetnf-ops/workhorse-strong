// Daily reminder job (Vercel Cron, see vercel.json):
//   /api/push-reminders?slot=morning  -> "Today: Upper A 💪" / "Check-in day ✅"
//   /api/push-reminders?slot=midday   -> check-in still due / late (Update 158)
//   /api/push-reminders?slot=evening  -> one roll-up of what's still open, plus
//                                        the coach's "Client radar"
// Each person gets at most one notification per slot. Only people who turned
// notifications on (have a device in push_subscriptions) are looked at.
//
// Env: CRON_SECRET (Vercel sends it automatically on cron calls),
//      COACH_TIMEZONE (optional, default America/New_York) decides what "today" is.
import { admin, sendToUsers, prefsFor, staffIds, localDateIn } from './_push.js'
import { resolveAssignment, dayShowsInWeek } from '../src/lib/weeks.js'
import { splitForWeek, addDays } from '../src/lib/dashboard.js'
import { checkinState, morningFor, middayFor, eveningFor, coachDigest } from '../src/lib/reminders.js'
import { onPause } from '../src/lib/compliance.js'
import { runCheckpoints } from './_checkpoints.js'
import { runGroupCycles } from './_group-cycles.js'
import { quickDone, quickDue } from '../src/lib/adherence.js'
import { loadEnding, programEndPush } from '../src/lib/programEnd.js'

export default async function handler(req, res) {
  if (process.env.CRON_SECRET && (req.headers.authorization || '') !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: 'Unauthorized' })
  }
  const slot = ['evening', 'midday'].includes(req.query?.slot) ? req.query.slot : 'morning'
  try {
    const sb = admin()
    const tz = process.env.COACH_TIMEZONE || 'America/New_York'
    const today = localDateIn(tz)
    // phase checkpoints (Update 220): on its own, so neither can stop the other
    const checkpoints = slot === 'morning' ? await runCheckpoints(sb, today).catch(e => ({ error: e.message })) : undefined
    // Uprising: next 6-week cycle added before anyone runs out (Update 229)
    const cycles = slot === 'morning' ? await runGroupCycles(sb, today, { notify: async m => sendToUsers(sb, await staffIds(sb), m) }).catch(e => ({ error: e.message })) : undefined
    const out = await runSlot(sb, slot, today, tz)
    res.json({ slot, today, ...out, checkpoints, cycles })
  } catch (e) { res.status(500).json({ error: e.message }) }
}

export async function runSlot(sb, slot, today, tz) {
  const { data: subs } = await sb.from('push_subscriptions').select('user_id')
  const userIds = [...new Set((subs || []).map(s => s.user_id))]
  if (!userIds.length) return { people: 0, sent: 0 }

  const { data: people } = await sb.from('profiles').select('id, role, full_name, status, checkin_day, checkin_frequency, adherence_tier, start_date').in('id', userIds)
  // on pause (status or program) = no check-in or workout pings
  const { data: assigns } = await sb.from('program_assignments').select('client_id, week_mode').in('client_id', userIds)
  const clients = (people || []).filter(p => p.role === 'client' && !onPause(p, assigns || []) && p.status !== 'exited')
  const coaches = (people || []).filter(p => p.role === 'coach')
  const prefs = await prefsFor(sb, userIds)
  const msgs = []

  if (clients.length) {
    const facts = await gatherFacts(sb, clients, today, tz, prefs)
    for (const f of facts) { const m = slot === 'morning' ? morningFor(f) : slot === 'midday' ? middayFor(f) : eveningFor(f); if (m) msgs.push(m) }
  }

  // Update 186: programs running out -> the coach hears at 2 weeks, 1 week, and when it's over
  if (slot === 'morning' && coaches.length) {
    const wanted = coaches.filter(c => prefs[c.id]?.programs !== false)
    if (wanted.length) msgs.push(...await programEndMessages(sb, wanted, today))
  }

  if (slot === 'evening' && coaches.length) {
    const { data: all } = await sb.from('profiles').select('id, full_name, status, last_seen_at, created_at').eq('role', 'client').neq('plan', 'group')
    const { count } = await sb.from('checkins').select('id', { count: 'exact', head: true }).neq('status', 'done').gte('submitted_at', addDays(today, -14))
    // Update 237: someone who checked in isn't quiet, even if it was logged for them
    const { data: recent } = await sb.from('checkins').select('client_id, submitted_at').gte('submitted_at', addDays(today, -14)).order('submitted_at')
    const lastCheckin = Object.fromEntries((recent || []).map(k => [k.client_id, k.submitted_at]))
    const roster = (all || []).map(c => ({ ...c, last_checkin_at: lastCheckin[c.id] || null }))
    for (const c of coaches) { const m = coachDigest(c.id, prefs[c.id], roster, today, count || 0); if (m) msgs.push(m) }
  }

  let sent = 0
  for (const m of msgs) sent += (await sendToUsers(sb, [m.user_id], m)).sent
  return { people: userIds.length, messages: msgs.length, sent }
}

// One push per coach listing every client who just crossed a reminder point.
// Each client/end/point is claimed in program_end_alerts first, so it's
// sent once even if the job runs twice; a missed morning still sends the next day.
export async function programEndMessages(sb, coaches, today) {
  const ending = await loadEnding(sb, today)
  if (!ending.length) return []
  const { data: sentRows, error } = await sb.from('program_end_alerts').select('assignment_id, end_key, bucket, coach_id')
    .in('assignment_id', ending.map(r => r.assignment.id))
  if (error) return [] // Update 186 SQL not run yet
  const out = []
  for (const c of coaches) {
    const sent = new Set((sentRows || []).filter(r => r.coach_id === c.id).map(r => `${r.assignment_id}|${r.end_key}|${r.bucket}`))
    const p = programEndPush(c.id, ending, sent)
    if (!p) continue
    const { data: got } = await sb.from('program_end_alerts')
      .upsert(p.claims.map(k => ({ ...k, coach_id: c.id })), { onConflict: 'assignment_id,end_key,bucket,coach_id', ignoreDuplicates: true }).select()
    if (got?.length) out.push(p.msg)
  }
  return out
}

async function gatherFacts(sb, clients, today, tz, prefs) {
  const ids = clients.map(c => c.id)
  const [asg, wl, ml, dl, habits, hl, ck] = await Promise.all([
    sb.from('program_assignments').select('*').in('client_id', ids),
    sb.from('workout_logs').select('client_id, logged_at').in('client_id', ids).neq('session_track', 'conditioning').gte('logged_at', addDays(today, -1)),
    sb.from('meal_logs').select('client_id').in('client_id', ids).eq('logged_on', today),
    // the last week, for tiered quick check-ins (today's row also says if they trained)
    sb.from('daily_logs').select('client_id, log_date, trained, weight, sleep_hours, readiness, quick_checkin_at').in('client_id', ids).gte('log_date', addDays(today, -7)).lte('log_date', today),
    sb.from('client_habits').select('id, client_id').in('client_id', ids).eq('active', true),
    sb.from('habit_logs').select('client_id, habit_id').in('client_id', ids).eq('log_date', today),
    // 45 days back so a monthly client's last check-in (~28 days ago) is seen; newest first
    sb.from('checkins').select('client_id, submitted_at').in('client_id', ids).gte('submitted_at', addDays(today, -45)).order('submitted_at', { ascending: false }),
  ])

  // today's sessions per client, from their program's current block/week
  const sessions = {}
  for (const a of asg.data || []) {
    const { data: blocks } = await sb.from('program_blocks').select('*').eq('program_id', a.program_id).order('position')
    const pos = resolveAssignment(a, blocks || [])
    if (!pos.block) continue
    const [{ data: days }, { data: rots }] = await Promise.all([
      sb.from('program_days').select('*').eq('block_id', pos.block.id),
      sb.from('program_rotations').select('*').eq('block_id', pos.block.id).order('position'),
    ])
    const [row] = splitForWeek([today], { startDate: a.start_date, blockDays: days || [], rotations: rots || [], weekInBlock: pos.weekInBlock, showsInWeek: dayShowsInWeek, dayMap: a.day_map })
    sessions[a.client_id] = row.sessions.map(s => s.day_label || `Day ${s.day_number}`)
  }

  // Show or TV day: no "today's session" nudge (Update 146). Missing table = no-op.
  const { data: evs } = await sb.from('client_events').select('client_id, kind').in('client_id', ids).in('kind', ['show', 'tv']).lte('start_date', today).gte('end_date', today)
  for (const e of evs || []) sessions[e.client_id] = []

  const trained = new Set((wl.data || []).filter(l => localDateIn(tz, new Date(l.logged_at)) === today).map(l => l.client_id))
  for (const d of dl.data || []) if (d.trained && d.log_date === today) trained.add(d.client_id)
  const quickDates = {}
  for (const d of dl.data || []) if (quickDone(d)) (quickDates[d.client_id] ||= new Set()).add(d.log_date)
  const ate = new Set((ml.data || []).map(l => l.client_id))
  const lastCk = {}
  for (const c of ck.data || []) if (!lastCk[c.client_id]) lastCk[c.client_id] = localDateIn(tz, new Date(c.submitted_at))

  return clients.map(c => {
    const mine = (habits.data || []).filter(h => h.client_id === c.id)
    const ticked = new Set((hl.data || []).filter(l => l.client_id === c.id).map(l => l.habit_id))
    return {
      id: c.id, name: c.full_name, prefs: prefs[c.id],
      sessionsToday: sessions[c.id] || [],
      trainedToday: trained.has(c.id),
      foodLoggedToday: ate.has(c.id),
      habitsLeft: mine.filter(h => !ticked.has(h.id)).length,
      checkin: checkinState(c.checkin_day, lastCk[c.id] || null, today, c.checkin_frequency, c.start_date),
      quickDue: quickDue(c.adherence_tier, quickDates[c.id] || new Set(), today),
    }
  })
}
