// Check-ins missed in a row (Update 252). At MISSED_FLAG the client turns red
// on the Dashboard, the Clients table and their own page.
// Uses checkinDueDate, the one rule every screen and reminder uses, so it
// follows each client's own day and frequency (two in a row is two weeks for a
// weekly client, eight for a monthly one).
import { addDays, checkinDueDate, daysBetween } from './dashboard.js'
import { dueSince } from './compliance.js'

export const MISSED_FLAG = 2
export const missedText = n => `Missed ${n} check-in${n === 1 ? '' : 's'} in a row`

// A check-in counts as missed the day after it was due. Nothing due before
// `since` (their compliance start) counts, and sending one clears the count.
// -> how many due dates in a row went by with nothing sent
export function missedCheckins({ checkinDay, frequency, lastCheckin, startDate, since = null, today, paused = false }) {
  if (paused) return 0
  const next = last => checkinDueDate({ checkinDay, frequency, lastCheckin: last, today, startDate })
  // never checked in: start from the first one they were ever asked for. No
  // check-in day and no start date means nothing was ever due, so nothing's missed.
  const hasDay = checkinDay !== null && checkinDay !== undefined && checkinDay !== ''
  const begin = startDate || (hasDay ? since : null)
  let due = lastCheckin ? next(lastCheckin)
    : begin ? checkinDueDate({ checkinDay, frequency, lastCheckin: null, today: begin, startDate: begin }) : null
  due = dueSince(due, since, checkinDay)
  let n = 0
  while (due && daysBetween(due, today) > 0 && n < 52) { n++; due = next(due) }
  return n
}
