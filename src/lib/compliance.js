// Where a client's compliance starts counting (Update 194).
//
// Some clients were added to the app before they actually used it, so every
// window (7/14/30 days, weekly scorecard) counted weeks of "missed" sessions
// that were never really theirs. profiles.compliance_start is the first day
// that counts; anything earlier is ignored, not scored as a miss. Set for
// everyone to 2026-12-01 by the migration, editable per client in Clients > Edit.
// Falls back to the later of start_date / the day they were added.
import { localDateStr } from './weeks.js'

const ymd = v => (v ? String(v).slice(0, 10) : null)

export function complianceStart(c) {
  if (!c) return null
  if (c.compliance_start) return ymd(c.compliance_start)
  const added = c.created_at ? localDateStr(new Date(c.created_at)) : null
  const start = ymd(c.start_date)
  return [added, start].filter(Boolean).sort().pop() || null
}

// A due date from before the start doesn't count against them (Update 205):
// it moves up to their first check-in day on/after the start (or the start
// itself if they have no fixed day). checkinDay: 0 = Monday … 6 = Sunday.
export function dueSince(due, start, checkinDay = null) {
  if (!due || !start || due >= start) return due
  if (checkinDay === null || checkinDay === undefined || checkinDay === '') return start
  const [y, m, d] = start.split('-').map(Number)
  const dow = (new Date(y, m - 1, d).getDay() + 6) % 7
  const add = (Number(checkinDay) - dow + 7) % 7
  return localDateStr(new Date(y, m - 1, d + add))
}

// Days since the later of `date` and the start: a client who hasn't trained
// since before their start date is only "due" once the start is that far back.
export function daysSinceCounted(date, start, today = localDateStr()) {
  const ref = [date, start].filter(Boolean).sort().pop()
  if (!ref) return Infinity
  const [a, b] = [ref, today].map(s => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d) })
  return Math.round((b - a) / 864e5)
}

// Of the `days` dates ending today, how many are on/after the start.
export function countedDays(dates, start) {
  return start ? dates.filter(d => d >= start).length : dates.length
}

// % over the window, counting only days on/after the start. null = nothing to
// count yet (shown as "–"). hits: Set of ymd dates.
export function pctSince(hits, dates, start) {
  const live = start ? dates.filter(d => d >= start) : dates
  if (!live.length) return null
  return Math.round((live.filter(d => hits.has(d)).length / live.length) * 100)
}

// On pause: nothing is "due" or "late" for them anywhere — check-ins, workouts,
// food/steps, consults, texts, reminders. Two ways to pause someone, and both
// count: Clients > Edit > Status "Paused", or the program's week mode set to
// Paused on the Programs page (that one promises "nothing counts as missed").
// assigns: program_assignments rows (any client's; filtered here).
export function programPaused(clientId, assigns) {
  const mine = (assigns || []).filter(a => a.client_id === clientId)
  return mine.length > 0 && mine.every(a => a.week_mode === 'paused')
}
export function onPause(client, assigns) {
  if (!client) return false
  return client.status === 'paused' || programPaused(client.id, assigns)
}

// Lifestyle (Update 208): a day counts when the CLIENT did something for it —
// logged food, weighed in, typed steps, rated readiness/sleep, did the quick
// check-in, ticked a habit, or sent a weekly check-in. A row the Apple Health
// Shortcut wrote by itself (steps only) doesn't count: an automation running
// in the background isn't the client showing up.
export function dailyRowCounts(d) {
  if (!d) return false
  if (d.weight != null || d.readiness != null || d.sleep_hours != null || d.quick_checkin_at) return true
  return d.steps != null && d.steps_source !== 'shortcut'
}
// -> Set of 'YYYY-MM-DD' for one client. Each list may hold every client's rows.
export function lifestyleDays(clientId, { daily = [], meals = [], habits = [], checkins = [] } = {}) {
  const out = new Set()
  for (const d of daily) if (d.client_id === clientId && dailyRowCounts(d)) out.add(String(d.log_date).slice(0, 10))
  for (const m of meals) if (m.client_id === clientId && m.logged_on) out.add(String(m.logged_on).slice(0, 10))
  for (const h of habits) if (h.client_id === clientId && h.log_date) out.add(String(h.log_date).slice(0, 10))
  for (const c of checkins) if (c.client_id === clientId && c.submitted_at) out.add(localDateStr(new Date(c.submitted_at)))
  return out
}
// latest date in a Set of ymd strings, or null
export const latestDay = days => [...days].sort().pop() || null
