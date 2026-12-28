import { dayWeekday } from './weeks.js'
// Client dashboard maths, matching the coaching sheet's Dashboard tab.
// All dates are local 'YYYY-MM-DD' strings.

const pad = n => String(n).padStart(2, '0')
const toUTC = d => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd) }
const fromUTC = t => { const x = new Date(t); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}` }
export const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5)
export const addDays = (d, n) => fromUTC(toUTC(d) + n * 864e5)
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const mondayIndex = d => (new Date(toUTC(d)).getUTCDay() + 6) % 7   // 0 = Mon

// Sheet: MAX(1, INT((TODAY() - start) / 7) + 1)
export function weekOfCoaching(start, today) {
  if (!start) return null
  return Math.max(1, Math.floor(daysBetween(start, today) / 7) + 1)
}

// Check-in frequency: weekly, every 2 weeks, or monthly (= every 4 weeks, so it
// always lands on their check-in weekday).
export const CHECKIN_FREQS = [['weekly', 'Weekly', 1], ['biweekly', 'Every 2 weeks', 2], ['monthly', 'Monthly (every 4 weeks)', 4]]
export const freqWeeks = f => (CHECKIN_FREQS.find(x => x[0] === f) || CHECKIN_FREQS[0])[2]
export const freqLabel = f => (CHECKIN_FREQS.find(x => x[0] === f) || CHECKIN_FREQS[0])[1]
const hasDay = d => d !== null && d !== undefined && d !== ''

// When the current check-in is due ('YYYY-MM-DD'), or null if it can't be known
// (never checked in and no fixed day). The ONE rule every screen and the push
// reminders use, so they always agree.
//  - After a check-in: N weeks later (1, 2 or 4), moved to the nearest check-in
//    weekday if one is set (so a day early or a few days late doesn't shift the
//    schedule). With no fixed day: exactly N weeks later.
//  - Never checked in: the first check-in day at least a week after their start
//    date (a week of logs first). Long-standing clients with no check-in yet
//    (or no start date) are due on their most recent check-in day.
// The weekly form opens ON this date and stays open (overdue) until they send it.
export function checkinDueDate({ checkinDay, frequency, lastCheckin, today, startDate }) {
  const weeks = freqWeeks(frequency)
  if (!lastCheckin) {
    const recent = hasDay(checkinDay) ? addDays(today, -((mondayIndex(today) - Number(checkinDay) + 7) % 7)) : null
    if (!startDate) return recent
    const earliest = addDays(startDate, 7)
    const first = hasDay(checkinDay) ? addDays(earliest, (Number(checkinDay) - mondayIndex(earliest) + 7) % 7) : earliest
    if (first > today) return first                       // their first check-in is still to come
    return recent || today                                // started long ago: due now
  }
  const target = addDays(lastCheckin, weeks * 7)
  if (!hasDay(checkinDay)) return target
  let off = (Number(checkinDay) - mondayIndex(target) + 7) % 7
  if (off > 3) off -= 7
  return addDays(target, off)
}

// Next check-in date for the client dashboard: the due date, or today if late.
// Without a fixed day or any check-in yet: a week after starting.
export function nextCheckin({ checkinDay, frequency, lastCheckin, start, today }) {
  const due = checkinDueDate({ checkinDay, frequency, lastCheckin, today, startDate: start })
  if (due) return due < today ? today : due
  if (!start) return null
  let next = addDays(start, 7)
  while (next < today) next = addDays(next, 7)
  return next
}

// Every check-in as a dated list, newest first (Update 226): the ones they sent,
// plus the due dates they skipped, worked out with the same rule as everything
// else. -> [{ due, row }] where row is null when nothing came in.
// `sent` = check-ins as { ymd, row }. Nothing before `from` counts as skipped;
// `paused` means nothing is being asked for right now.
export function checkinSlots(sent, { checkinDay, frequency, startDate, from, today, paused }) {
  const asc = [...sent].sort((a, b) => a.ymd.localeCompare(b.ymd))
  const next = last => checkinDueDate({ checkinDay, frequency, lastCheckin: last, today, startDate })
  // the date a check-in was for: the check-in day nearest to when they sent it
  const dueOf = ymd => {
    if (!hasDay(checkinDay)) return ymd
    let off = (Number(checkinDay) - mondayIndex(ymd) + 7) % 7
    if (off > 3) off -= 7
    return addDays(ymd, off)
  }
  const out = asc.map(x => ({ due: dueOf(x.ymd), row: x.row }))
  const skip = d => { if (!from || d >= from) out.push({ due: d, row: null }) }
  asc.forEach((x, i) => {
    const after = asc[i + 1]
    if (!after && paused) return
    const stop = after ? addDays(dueOf(after.ymd), -4) : today
    for (let d = next(x.ymd), n = 0; d && d <= stop && n < 26; d = next(d), n++) skip(d)
  })
  if (!asc.length && !paused) { const d = next(null); if (d && d <= today) skip(d) }
  return out.sort((a, b) => b.due.localeCompare(a.due))
}

// Coach-side view of a client's check-in rotation (Update 177): when the
// current one is due, how late it is, and the next few dates after it, all
// from checkinDueDate so the coach sees exactly what the client and the
// reminders see. Upcoming dates assume each check-in arrives on time.
// Returns null when no date can be known (no day, no start, never checked in).
export function checkinOutlook({ checkinDay, frequency, lastCheckin, today, startDate }, count = 3) {
  const due = checkinDueDate({ checkinDay, frequency, lastCheckin, today, startDate })
  if (!due) return null
  const late = Math.max(0, daysBetween(due, today))
  const upcoming = []
  let prev = due
  for (let i = 0; i < count; i++) {
    prev = checkinDueDate({ checkinDay, frequency, lastCheckin: prev, today, startDate })
    upcoming.push(prev)
  }
  const inDays = daysBetween(today, due)
  const status = late > 0 ? 'late' : inDays === 0 ? 'today' : inDays === 1 ? 'tomorrow' : 'upcoming'
  return { due, late, inDays: Math.max(0, inDays), status, upcoming }
}

// 'Mon, Nov 16' from a 'YYYY-MM-DD' string, no timezone drift.
export function shortDate(d) {
  if (!d) return ''
  const [y, m, dd] = d.split('-').map(Number)
  return new Date(y, m - 1, dd).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}

// DAILY MACROS panel: grams, kcal, % of calories, grams per lb bodyweight.
export function macroRows(profile, weight) {
  const rows = [['Protein', Number(profile?.protein_g) || 0, 4], ['Carbs', Number(profile?.carbs_g) || 0, 4], ['Fat', Number(profile?.fat_g) || 0, 9]]
    .map(([label, g, k]) => ({ label, g, kcal: g * k }))
  const total = rows.reduce((a, r) => a + r.kcal, 0)
  return {
    rows: rows.map(r => ({ ...r, pct: total ? r.kcal / total : 0, perLb: weight ? r.g / weight : null })),
    total: { g: rows.reduce((a, r) => a + r.g, 0), kcal: total },
  }
}

// PROGRESS panel. Works for cutting (goal below start) and gaining (goal above).
export function progress(start, current, goal) {
  if (start == null || current == null) return { change: null, left: null, pct: null }
  const change = Math.round((current - start) * 10) / 10
  if (goal == null || goal === start) return { change, left: null, pct: null }
  const left = Math.round(Math.abs(current - goal) * 10) / 10
  const pct = Math.max(0, Math.min(1, (start - current) / (start - goal)))
  return { change, left, pct }
}

// The program session(s) on a date, same rule as the Calendar page:
// Day 1 = Monday, weeks run Monday-Sunday from the week the program started,
// blocks run back to back (Update 162).
export function sessionsOn(date, startDate, blocks, daysByBlock, dayMap = null) {
  if (!startDate || !blocks?.length) return []
  if (daysBetween(startDate, date) < 0) return []
  const wk = Math.floor(daysBetween(addDays(startDate, -mondayIndex(startDate)), date) / 7) + 1
  let cursor = 0, blk = null
  for (const b of blocks) { if (wk <= cursor + (b.weeks || 4)) { blk = b; break } cursor += (b.weeks || 4) }
  if (!blk) return []
  const wd = mondayIndex(date) + 1
  return (daysByBlock[blk.id] || []).filter(d => !isRestDay(d) && dayWeekday(d.day_number, dayMap) === wd)
}

export const DEFAULT_TODOS = [
  "Complete today's training session",
  'Hit macro targets',
  'Log food in the app',
  'Mobility / stretching (10 min)',
  'Meal prep for the next 2–3 days',
  'Submit weekly check-in',
]

// Week completion: ticks this week ÷ (tasks × 7), as on the sheet.
export function weekCompletion(todos, ticks, days) {
  if (!todos.length) return 0
  const ids = new Set(todos.map(t => t.id))
  const n = ticks.filter(t => ids.has(t.todo_id) && days.includes(t.log_date)).length
  return n / (todos.length * 7)
}

export const heightText = inches => (inches ? `${Math.floor(inches / 12)}' ${inches % 12}"` : '—')

// This week's training split, using the SAME block + week the Train page uses
// (resolveAssignment), not a date-only guess, so Home and Train always agree.
// Day N maps to a weekday the way the Calendar does: Day 1 = Monday for every
// client (Update 162). startDate is kept for older callers and ignored.
// eslint-disable-next-line no-unused-vars
export function dayNumberOn(date, startDate) {
  return mondayIndex(date) + 1
}
// dayMap: the client's own training days (Update 164); null = program as written.
// A day card the coach labelled as a rest day ("Rest day", "REST", "Off day",
// "Rest - 10k steps") isn't a training session, so it doesn't count toward
// planned workouts in the weekly review, compliance or the check-in view.
// "Rest-pause ..." is a lifting method, not a rest day.
export const isRestDay = d => /^\s*(rest\b(?![\s-]*pause)|off\s*(day)?\s*$)/i.test(String(d?.day_label || ''))
// The tag saved on each logged set. Steps or mobility ticked off on a rest-day
// card aren't a workout, so they never count as a completed session (Update 238).
export const logTrackOf = d => (isRestDay(d) ? 'lifestyle' : d?.track || 'exercise')

// "Trained today? Yes" on the Daily Log doesn't make a scheduled rest day a
// session (Update 239). Only logged sets do. restDates: Set of 'YYYY-MM-DD'.
export const dropRestTicks = (daily, restDates) =>
  (daily || []).map(r => (r?.trained === true && restDates.has(r.log_date) ? { ...r, trained: null } : r))
export const restDatesOf = split => new Set((split || []).filter(x => x.restCard).map(x => x.date))

export function splitForWeek(weekDays, { startDate, blockDays, rotations = [], weekInBlock = 1, showsInWeek, dayMap = null }) {
  return weekDays.map(date => {
    const dn = dayNumberOn(date, startDate)
    const onDay = (blockDays || [])
      .filter(d => dayWeekday(d.day_number, dayMap) === dn && (!showsInWeek || showsInWeek(d, rotations, weekInBlock)))
    const sessions = onDay
      .filter(d => (d.track || 'exercise') === 'exercise' && !isRestDay(d))
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    return { date, dayNumber: dn, sessions, restCard: !sessions.length && onDay.some(isRestDay) }
  })
}
