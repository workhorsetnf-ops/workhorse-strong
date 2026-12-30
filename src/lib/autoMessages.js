// Automated client messages (Update 209).
//
// Once a day (Vercel Cron -> /api/auto-messages) every active client is looked
// at. When someone slips, they get a message from the coach's account in their
// Coach chat plus a phone push. The longer it goes on, the more personal it
// gets — a ladder:
//   rung 1  a light nudge
//   rung 2  2+ days later, still slipping: "what's getting in the way?"
//   rung 3  2+ days after that: NOT a message. A task lands on the coach's
//           Today's Tasks to call/text them himself.
// Clients who are on it get shout-outs instead (logging streaks, perfect weeks).
//
// Guardrails: at most one automated message per client per day; nothing when
// the coach has messaged them himself in the last 24h; never to paused or
// exited clients; a trigger stops the moment they do the thing again (the
// ladder starts over next time). Wins only go to clients with nothing due.
//
// Everything here is shared by the cron job (service-role client) and the
// coach's Auto messages page (preview of who'd get what today), so the
// preview always matches what actually sends.
//
// Update 211 adds two regular touches for 1:1 clients (never group members):
//   checkin_reminder  on their check-in day (Friday if none is set), when the
//                     check-in is due that day and not sent yet
//   touchpoint        "how's it going / anything you're struggling with?",
//                     when nobody (you or the automation) has messaged them in
//                     N days. N comes from last week's Scorecard: 75+ = 7 days,
//                     50-74 = 3 days, under 50 = 2 days (no score yet = 3).
// Update 216: shows and travel. A workout on a show/TV day, or the day they
// leave or get back, never counts as missed, and while they're away today the
// missed-workout nudge (and its "reach out yourself" task) waits until they're
// back. Check-in and logging messages still go out.
//
// Priority each day (still one message max): check-in reminder, then a nudge,
// then a shout-out, then a touchpoint.
import { groupAccess } from './groupAccess.js'
import { addDays, checkinDueDate, daysBetween } from './dashboard.js'
import { complianceStart, daysSinceCounted, dueSince, onPause, lifestyleDays, latestDay } from './compliance.js'
import { localDateStr, logDate } from './weeks.js'
import { loadProgramSchedule, sessionsOnDate } from './conditioning.js'
import { awayOn, excusedOn, loadEventsBetween } from './clientEvents.js'
import { fetchAll } from './fetchAll.js'
import { loadLastWeekScores } from './weekScore.js'

export const TRIGGERS = {
  checkin:      { label: 'Late check-in',      kind: 'nudge', after: 1, help: 'Weekly check-in 1+ days late' },
  missed:       { label: 'Missed workouts',    kind: 'nudge', after: 2, help: '2+ scheduled workouts missed in a row' },
  lifestyle:    { label: 'Nothing logged',     kind: 'nudge', after: 2, help: '2+ days with no food, weigh-in, steps, habits or check-in' },
  streak:       { label: 'Logging streak',     kind: 'win',   help: '7, 14, 21, 30, 60 and 90 days logged in a row' },
  perfect_week: { label: 'Perfect week',       kind: 'win',   help: 'Every scheduled workout done last week (sent Mondays)' },
  checkin_reminder: { label: 'Check-in reminder', kind: 'touch', help: "On their check-in day (Friday if none is set) when it's due and not sent yet. 1:1 clients only" },
  touchpoint:   { label: 'Touchpoint',         kind: 'touch', help: "How's it going? Every 7 days at 75+ on last week's Scorecard, every 3 days at 50-74, every 2 days under 50. 1:1 clients only" },
}
export const NUDGE_ORDER = ['checkin', 'missed', 'lifestyle']
export const WIN_ORDER = ['perfect_week', 'streak']
export const STREAKS = [7, 14, 21, 30, 60, 90]
export const ESCALATE_AFTER = 2          // days between rungs
export const REMINDER_FALLBACK_DAY = 4   // Friday (0 = Monday) for clients with no check-in day

// Days between touchpoints from last week's Scorecard total (null = no score yet).
export function touchpointEvery(score) {
  if (score === null || score === undefined) return 3
  if (score >= 75) return 7
  if (score >= 50) return 3
  return 2
}

// Written in Anthony's voice. Editable on the Auto messages page; several per
// rung rotate so it doesn't read like the same bot every time.
// {name} first name · {days} days (late / missed / since logging) · {streak}
export const DEFAULT_TEMPLATES = [
  { trigger: 'checkin', rung: 1, body: "Yo {name}, your check-in's {days} late. Knock it out today so I can go through your week and keep things moving 💪" },
  { trigger: 'checkin', rung: 1, body: "Yo {name}, still waiting on your check-in. Takes a few minutes, get it in today and I'll get you feedback." },
  { trigger: 'checkin', rung: 2, body: "Yo {name}, your check-in's {days} late now. All good? If something's going on, just tell me and we'll figure it out. No judgment, I just need to know where you're at." },
  { trigger: 'checkin', rung: 2, body: "{name}, haven't heard from you on your check-in. What's going on? Even a quick reply here helps me adjust your plan." },
  { trigger: 'missed', rung: 1, body: "Yo {name}, haven't seen a workout logged in a few days. Today's session is ready in the app, let's get after it 💪" },
  { trigger: 'missed', rung: 1, body: "Yo {name}, you've missed a couple sessions. No big deal, just get the next one in today and we're back on track." },
  { trigger: 'missed', rung: 2, body: "{name}, what's getting in the way of training right now? Schedule, energy, travel? Tell me and I'll adjust the plan so it actually fits your life." },
  { trigger: 'missed', rung: 2, body: "Yo {name}, it's been {days} sessions. Not giving you shit, I just want to know what's up so we can fix it. Reply here." },
  { trigger: 'lifestyle', rung: 1, body: "Yo {name}, nothing's been logged in {days} days. Throw your food and weight in today so I can see what's going on 👊" },
  { trigger: 'lifestyle', rung: 1, body: "Yo {name}, quick reminder to log today. Food, weight, steps, whatever you got. Can't coach what I can't see." },
  { trigger: 'lifestyle', rung: 2, body: "{name}, it's been {days} days without anything logged. What's going on? If tracking is a pain right now, tell me and we'll make it simpler." },
  { trigger: 'lifestyle', rung: 2, body: "Yo {name}, checking in. Haven't seen any logs in a bit. Everything good? Reply here and let's get you back rolling." },
  { trigger: 'streak', rung: 1, body: "Yo {name}, {streak} days logged in a row. That's fucking dope, keep it rolling 🔥" },
  { trigger: 'streak', rung: 1, body: "{name}! {streak} straight days of logging. This is exactly what gets results. Proud of you 💪" },
  { trigger: 'perfect_week', rung: 1, body: "Yo {name}, every single workout done last week. As per usual you were on point. Let's run it back 💪" },
  { trigger: 'perfect_week', rung: 1, body: "{name}, perfect week of training. That's how it's done, dope work 🔥" },
  { trigger: 'checkin_reminder', rung: 1, body: "Yo {name}, check-in day today. Get it in when you can so I can go through your week and get you feedback 💪" },
  { trigger: 'checkin_reminder', rung: 1, body: "{name}, quick reminder your check-in's due today. Numbers, photos, how the week felt. Send it over and I'll take a look." },
  { trigger: 'touchpoint', rung: 1, body: "Yo {name}, just checking in. How's everything going this week? Anything you're struggling with, let me know 👊" },
  { trigger: 'touchpoint', rung: 1, body: "{name}, how are you feeling with training and food right now? Anything getting in the way, tell me and we'll sort it." },
  { trigger: 'touchpoint', rung: 1, body: "Yo {name}, how's the week treating you? Anything I can help with or adjust, just reply here." },
]

const firstName = n => String(n || '').trim().split(/\s+/)[0] || 'Hey'
export function fillTemplate(body, { name, days = 0, streak = 0 } = {}) {
  return String(body || '')
    .replace(/\{name\}/g, firstName(name))
    .replace(/\{days\}/g, String(days))
    .replace(/\{streak\}/g, String(streak))
}

// Variants for a trigger/rung: the coach's active ones, or the defaults.
export function variantsFor(templates, trigger, rung) {
  const mine = (templates || []).filter(t => t.trigger === trigger && Number(t.rung) === rung && t.active !== false && String(t.body || '').trim())
  return mine.length ? mine : DEFAULT_TEMPLATES.filter(t => t.trigger === trigger && t.rung === rung)
}
// Rotate: the Nth time this client gets this trigger/rung, use variant N.
export function pickVariant(variants, timesBefore) {
  return variants.length ? variants[timesBefore % variants.length] : null
}

// Which rung (1, 2, 3) is due today for one nudge trigger, or null.
// sends: this client's log rows for the trigger in the CURRENT episode only
// (sent after the episode started — i.e. since they last did the thing).
export function nextRung(sends, today) {
  if (!sends.length) return 1
  const last = [...sends].sort((a, b) => String(a.sent_on).localeCompare(String(b.sent_on)) || a.rung - b.rung).pop()
  if (last.rung >= 3) return null
  return daysBetween(String(last.sent_on).slice(0, 10), today) >= ESCALATE_AFTER ? last.rung + 1 : null
}

// Days logged in a row, ending yesterday (today might not be logged yet), not
// counting anything before their compliance start.
export function streakEndingYesterday(days, today, start = null) {
  let n = 0
  for (let d = addDays(today, -1); days.has(d) && (!start || d >= start); d = addDays(d, -1)) n++
  return n
}

// One client's day: { message, task } (either may be null) plus why.
//   f: facts from gatherFacts()   log: this client's auto_message_log rows
//   enabled: { trigger: bool }    templates: auto_message_templates rows
export function decideClient(f, log, { enabled = {}, templates = [], today }) {
  const on = t => enabled[t] !== false
  const out = { client: f.client, message: null, task: null, skipped: null, active: [] }
  if (f.paused) { out.skipped = 'paused'; return out }
  const sentToday = log.some(r => String(r.sent_on).slice(0, 10) === today && r.rung < 3)

  const nudges = []
  let roadHold = false
  for (const t of NUDGE_ORDER) {
    const st = f.triggers[t]
    if (!st?.active || !on(t)) continue
    out.active.push(t)
    if (t === 'missed' && f.away) { roadHold = true; continue }
    const sends = log.filter(r => r.trigger === t && String(r.sent_on).slice(0, 10) > st.episodeStart)
    const rung = nextRung(sends, today)
    if (rung) nudges.push({ trigger: t, rung, days: st.days, timesBefore: log.filter(r => r.trigger === t && r.rung === rung).length })
  }

  // rung 3 is a task for the coach, never a message — one per client a day
  const task = nudges.find(n => n.rung === 3)
  if (task) out.task = { trigger: task.trigger, rung: 3, title: `Reach out to ${f.client.full_name || 'client'} yourself: ${TRIGGERS[task.trigger].label.toLowerCase()} (${task.days} ${task.trigger === 'missed' ? 'in a row' : 'days'}), 2 auto messages, no change` }

  if (roadHold) out.skipped = 'at a show or traveling, missed-workout nudge waits'
  if (sentToday) { out.skipped = 'already messaged today'; return out }
  if (f.coachMessaged) { out.skipped = 'you messaged them in the last 24h'; return out }

  // Update 211: regular touches, 1:1 clients only (group members never get them)
  const oneToOne = f.client.plan !== 'group'
  const touch = (t, ref) => {
    const v = pickVariant(variantsFor(templates, t, 1), log.filter(r => r.trigger === t).length)
    return v ? { trigger: t, rung: 1, ref, body: fillTemplate(v.body, { name: f.client.full_name }) } : null
  }

  // check-in day beats everything: it only matters today (once per due date)
  if (oneToOne && on('checkin_reminder') && f.reminder && !log.some(r => r.trigger === 'checkin_reminder' && r.ref === f.reminder.ref)) {
    out.message = touch('checkin_reminder', f.reminder.ref)
    if (out.message) return out
  }

  const msg = nudges.find(n => n.rung < 3)
  if (msg) {
    const v = pickVariant(variantsFor(templates, msg.trigger, msg.rung), msg.timesBefore)
    if (v) out.message = { trigger: msg.trigger, rung: msg.rung, ref: null, body: fillTemplate(v.body, { name: f.client.full_name, days: msg.days }) }
    return out
  }

  // wins only when nothing's slipping
  if (!out.active.length && !nudges.length) {
    for (const t of WIN_ORDER) {
      const w = f.wins[t]
      if (!w || !on(t)) continue
      if (log.some(r => r.trigger === t && r.ref === w.ref)) continue      // already celebrated
      const v = pickVariant(variantsFor(templates, t, 1), log.filter(r => r.trigger === t).length)
      if (v) { out.message = { trigger: t, rung: 1, ref: w.ref, body: fillTemplate(v.body, { name: f.client.full_name, streak: w.streak || 0 }) }; return out }
    }
  }

  // touchpoint: nobody has messaged them in N days (any automated message or
  // one of yours counts, and so does a rung-3 "reach out yourself" task, since
  // you're the one contacting them that day). Still goes to slipping clients
  // between ladder steps, so low-adherence clients keep hearing from you after
  // the ladder runs out.
  if (oneToOne && on('touchpoint') && f.touch && !out.task) {
    const lastAuto = log.map(r => String(r.sent_on).slice(0, 10)).sort().pop() || null
    const last = [lastAuto, f.touch.lastCoach].filter(Boolean).sort().pop() || null
    if (!last || daysBetween(last, today) >= f.touch.every) out.message = touch('touchpoint', null)
  }
  return out
}

// Did they do something (train or log anything) the day of an automated
// message or the day after? That's how the page shows what's working.
export function responded(row, activity) {
  const d = String(row.sent_on).slice(0, 10)
  return activity.has(d) || activity.has(addDays(d, 1))
}

// ---------- data ----------

// Everything decideClient needs, for every non-exited client. `sb` is the
// service-role client in the cron job and the coach's own client on the page.
export async function gatherFacts(sb, today = localDateStr(), now = Date.now()) {
  const since = addDays(today, -60)
  const [{ data: people }, { data: assigns }, { data: coach }] = await Promise.all([
    sb.from('profiles').select('*').eq('role', 'client').neq('status', 'exited'),
    sb.from('program_assignments').select('*'),
    sb.from('profiles').select('id').eq('role', 'coach').order('created_at').limit(1).maybeSingle(),
  ])
  const clients = (people || []).filter(c => groupAccess(c, new Date(now)))   // no nudges to group members who cancelled or never paid (Update 247)
  if (!clients.length) return { coachId: coach?.id || null, facts: [] }
  const ids = clients.map(c => c.id)
  const [workouts, daily, meals, habits, checkins, msgs, moves, log, events] = await Promise.all([
    fetchAll(() => sb.from('workout_logs').select('id, client_id, logged_date, logged_at, session_track').in('client_id', ids).gte('logged_at', since + 'T00:00:00').order('logged_at').order('id')),
    fetchAll(() => sb.from('daily_logs').select('*').in('client_id', ids).gte('log_date', since).order('log_date').order('id')),
    fetchAll(() => sb.from('meal_logs').select('id, client_id, logged_on').in('client_id', ids).gte('logged_on', since).order('logged_on').order('id')),
    fetchAll(() => sb.from('habit_logs').select('id, client_id, log_date').in('client_id', ids).gte('log_date', since).order('log_date').order('id')),
    fetchAll(() => sb.from('checkins').select('id, client_id, submitted_at').in('client_id', ids).gte('submitted_at', since + 'T00:00:00').order('submitted_at').order('id')),
    // 8 days back: the 24h "you messaged them" guardrail plus the touchpoint gap (up to 7 days)
    coach?.id
      ? fetchAll(() => sb.from('messages').select('id, recipient_id, created_at').eq('sender_id', coach.id).gte('created_at', new Date(now - 8 * 864e5).toISOString()).order('created_at').order('id'))
      : Promise.resolve({ data: [] }),
    fetchAll(() => sb.from('session_moves').select('*').in('client_id', ids).order('id')),
    fetchAll(() => sb.from('auto_message_log').select('*').in('client_id', ids).gte('sent_on', addDays(today, -90)).order('sent_on').order('id')),
    loadEventsBetween(sb, ids, addDays(today, -28), today),
  ])
  // Update 219: a scheduled message isn't you checking in on someone, so it
  // doesn't hold back a nudge or count as a touchpoint.
  const { data: scheduledSends } = await fetchAll(() => sb.from('scheduled_message_sends').select('id, message_id').gte('created_at', new Date(now - 8 * 864e5).toISOString()).order('created_at').order('id')).catch(() => ({ data: [] }))
  const autoIds = new Set([...(log.data || []), ...(scheduledSends || [])].map(r => r.message_id).filter(Boolean))
  const lifeSrc = { daily: daily.data || [], meals: meals.data || [], habits: habits.data || [], checkins: checkins.data || [] }
  const schedules = await Promise.all(clients.map(c => loadProgramSchedule(sb, c.id).catch(() => null)))
  // last week's Scorecard for 1:1 clients (touchpoint cadence); a failure here
  // just means "no score yet" (every 3 days), never a broken run
  const scores = await loadLastWeekScores(sb, clients.filter(c => c.plan !== 'group'), today).catch(() => ({}))
  const manual = (msgs.data || []).filter(m => !autoIds.has(m.id))

  const facts = clients.map((c, i) => {
    const start = complianceStart(c)
    const paused = onPause(c, assigns || [])
    const group = c.plan === 'group'
    const sched = schedules[i]
    const mv = (moves.data || []).filter(m => m.client_id === c.id)
    const trained = new Set((workouts.data || []).filter(w => w.client_id === c.id && w.session_track !== 'lifestyle').map(logDate).filter(Boolean))
    const evs = events.filter(e => e.client_id === c.id)
    const running = sched && !paused && (assigns || []).some(a => a.client_id === c.id && a.week_mode !== 'paused')
    const scheduledOn = d => (running && !excusedOn(evs, d) ? sessionsOnDate(d, sched, mv).filter(s => (s.track || 'exercise') !== 'lifestyle').length : 0)

    // missed in a row: scheduled days since the last workout (before today)
    let missed = 0
    if (running && !trained.has(today)) {
      for (let k = 1; k <= 28; k++) {
        const d = addDays(today, -k)
        if ((start && d < start) || trained.has(d)) break
        if (scheduledOn(d) > 0) missed++
      }
    }
    const lastTrained = [...trained].filter(d => d < today).sort().pop() || null

    const life = lifestyleDays(c.id, lifeSrc)
    const lastLife = latestDay(life)
    const lifeDays = daysSinceCounted(lastLife, start, today)

    let checkin = null, reminder = null
    if (!group) {
      const lastCk = (checkins.data || []).filter(x => x.client_id === c.id).map(x => localDateStr(new Date(x.submitted_at))).sort().pop() || null
      const due = dueSince(checkinDueDate({ checkinDay: c.checkin_day, frequency: c.checkin_frequency, lastCheckin: lastCk, today, startDate: c.start_date }), start, c.checkin_day)
      if (due) checkin = { due, late: daysBetween(due, today) }
      // Update 211: reminder on the day it's due; no check-in day set -> the
      // Friday nearest their due date. Only when the app knows a due date at
      // all (never checked in + no start date = nothing to remind about).
      const noDay = c.checkin_day === null || c.checkin_day === undefined || c.checkin_day === ''
      const day = noDay ? REMINDER_FALLBACK_DAY : c.checkin_day
      const remindOn = due && (noDay ? dueSince(checkinDueDate({ checkinDay: day, frequency: c.checkin_frequency, lastCheckin: lastCk, today, startDate: c.start_date }), start, day) : due)
      if (remindOn === today) reminder = { ref: `checkin:${today}` }
    }
    const lastCoach = manual.filter(m => m.recipient_id === c.id).map(m => localDateStr(new Date(m.created_at))).sort().pop() || null

    // wins
    const wins = {}
    const streak = streakEndingYesterday(life, today, start)
    if (STREAKS.includes(streak)) wins.streak = { streak, ref: `streak:${addDays(today, -streak)}:${streak}` }
    const dow = (new Date(today + 'T00:00:00').getDay() + 6) % 7          // 0 = Monday
    if (dow === 0 && running) {
      const week = [1, 2, 3, 4, 5, 6, 7].map(k => addDays(today, -k)).filter(d => !start || d >= start)
      // any day counts, not just the day it was scheduled
      const sessionDays = week.filter(d => scheduledOn(d) > 0)
      if (week.length === 7 && sessionDays.length >= 2 && week.filter(d => trained.has(d)).length >= sessionDays.length) wins.perfect_week = { ref: `week:${addDays(today, -7)}` }
    }

    return {
      client: c, paused, away: awayOn(evs, today),
      coachMessaged: manual.some(m => m.recipient_id === c.id && Date.parse(m.created_at) >= now - 864e5),
      reminder,
      touch: group ? null : { score: scores[c.id] ?? null, every: touchpointEvery(scores[c.id] ?? null), lastCoach },
      triggers: {
        checkin: { active: !!checkin && checkin.late >= TRIGGERS.checkin.after, days: checkin?.late || 0, episodeStart: checkin ? addDays(checkin.due, -1) : today },
        missed: { active: missed >= TRIGGERS.missed.after, days: missed, episodeStart: lastTrained || addDays(start || today, -1) },
        lifestyle: { active: lifeDays !== Infinity && lifeDays >= TRIGGERS.lifestyle.after, days: lifeDays === Infinity ? 0 : lifeDays, episodeStart: lastLife || addDays(start || today, -1) },
      },
      wins,
      activity: new Set([...trained, ...life]),
      log: (log.data || []).filter(r => r.client_id === c.id),
    }
  })
  return { coachId: coach?.id || null, facts }
}

// The whole day: settings + templates + facts -> one plan per client.
export async function planToday(sb, today = localDateStr(), now = Date.now()) {
  const [{ data: settings }, { data: templates }] = await Promise.all([
    sb.from('auto_message_settings').select('*').eq('id', 1).maybeSingle(),
    sb.from('auto_message_templates').select('*').order('position'),
  ])
  const { coachId, facts } = await gatherFacts(sb, today, now)
  const enabled = settings?.triggers || {}
  const plans = facts.map(f => ({ ...decideClient(f, f.log, { enabled, templates: templates || [], today }), log: f.log, activity: f.activity }))
  return { settings: settings || null, coachId, plans }
}
