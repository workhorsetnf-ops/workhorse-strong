// Scheduled messages (Update 219): write it once, pick who and when, once or
// repeating. Pure rules shared by the coach page and the sending job, so the
// page always shows the time and the people the job will use.
import { zonedInstant, localDateIn } from './agenda.js'
import { groupAccess } from './groupAccess.js'

export const REPEATS = [['none', 'Just once'], ['daily', 'Every day'], ['weekly', 'Every week'], ['biweekly', 'Every 2 weeks'], ['monthly', 'Every month']]
export const AUDIENCES = [
  ['picked', 'Clients I pick'], ['everyone', 'Everyone active'], ['coaching', 'All 1:1 clients'],
  ['checkin_day', '1:1 clients by check-in day'], ['group', 'All group members'], ['uprising', 'Uprising ($50/month)'], ['w90', 'Workhorse 90'],
]
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const STEP_MIN = 5              // the job runs every 5 minutes
export const TOO_LATE_MS = 6 * 36e5    // never send something this stale (job was down)

const ymd = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)

// The nth send date (0 = the first). Monthly keeps the day of the month, or the
// month's last day when it's shorter (Jan 31 -> Feb 28 -> Mar 31).
export function dateAt(start, repeat, n) {
  const [y, m, d] = start.split('-').map(Number)
  if (repeat === 'monthly') {
    const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate()
    return ymd(y, m - 1 + n, Math.min(d, last))
  }
  const step = { daily: 1, weekly: 7, biweekly: 14 }[repeat]
  return step ? ymd(y, m - 1, d + step * n) : n === 0 ? start : null
}

// The first send strictly after `after`, or null when there isn't one. Times are
// wall-clock in s.timezone, so 9:00 AM stays 9:00 AM across daylight saving.
export function nextRun(s, after = new Date()) {
  if (!s.send_date || !s.send_time) return null
  const from = localDateIn(s.timezone, after)
  const gapDays = Math.max(0, Math.floor((Date.parse(from + 'T00:00:00Z') - Date.parse(s.send_date + 'T00:00:00Z')) / 864e5))
  const per = { none: Infinity, daily: 1, weekly: 7, biweekly: 14, monthly: 31 }[s.repeat || 'none']
  for (let n = Math.max(0, Math.floor(gapDays / per) - 1), i = 0; i < 40; n++, i++) {
    const d = dateAt(s.send_date, s.repeat || 'none', n)
    if (!d || (s.end_date && d > s.end_date)) return null
    const at = zonedInstant(d, s.send_time, s.timezone)
    if (at > after) return at
  }
  return null
}

// Who gets it, worked out when it sends, so new clients are included and people
// who paused or left aren't. Paused clients only when picked by name.
export function recipientsFor(s, clients, now = new Date()) {
  const live = (clients || []).filter(c => (c.role || 'client') === 'client' && c.status !== 'exited' && groupAccess(c, now))
  if (s.audience === 'picked') { const ids = new Set(s.client_ids || []); return live.filter(c => ids.has(c.id)) }
  const active = live.filter(c => c.status !== 'paused')
  const group = c => c.plan === 'group'
  return active.filter({
    everyone: () => true, coaching: c => !group(c), group, w90: c => group(c) && c.group_tier === 'w90', uprising: c => group(c) && c.group_tier !== 'w90',
    checkin_day: c => !group(c) && c.checkin_day != null && Number(c.checkin_day) === Number(s.checkin_day),
  }[s.audience] || (() => false))
}
export function audienceLabel(s, clients = []) {
  if (s.audience === 'checkin_day') return `1:1 clients who check in on ${DAYS[s.checkin_day]}`
  if (s.audience !== 'picked') return AUDIENCES.find(([k]) => k === s.audience)?.[1] || ''
  const names = (s.client_ids || []).map(id => clients.find(c => c.id === id)?.full_name).filter(Boolean)
  return names.length <= 3 ? names.join(', ') || 'Clients who are gone' : `${names.slice(0, 2).join(', ')} + ${names.length - 2} more`
}

export function fillName(body, fullName) {
  const first = String(fullName || '').trim().split(/\s+/)[0]
  if (first) return body.replace(/\{(name|first_name)\}/gi, first)
  return body.replace(/\s*,?\s*\{(name|first_name)\}/gi, '').trim() || body   // no name on file: "Yo {name}, ..." -> "Yo, ..."
}
// {anything} we don't fill in would go out exactly as typed
export const unknownTags = body => [...new Set((String(body).match(/\{[^{}]*\}/g) || []).filter(t => !/^\{(name|first_name)\}$/i.test(t)))]

// What's wrong with the form, in plain words, or null.
export function problemWith(s, clients, now = new Date()) {
  if (s.msg_type === 'text' && !String(s.body || '').trim()) return 'Write the message first.'
  const bad = unknownTags(s.body || '')
  if (bad.length) return `${bad.join(', ')} won’t be filled in. Only {name} works.`
  if (s.audience === 'picked' && !(s.client_ids || []).length) return 'Pick at least one client.'
  if (s.audience === 'checkin_day' && s.checkin_day == null) return 'Pick a check-in day.'
  if (!s.send_date || !s.send_time) return 'Pick a date and time.'
  if (s.repeat !== 'none' && s.end_date && s.end_date < s.send_date) return 'The end date is before the first send.'
  if (!nextRun(s, now)) return s.repeat === 'none' ? 'That time has already passed.' : 'There are no sends left before the end date.'
  return null
}

export const fmtWhen = (at, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(at))
