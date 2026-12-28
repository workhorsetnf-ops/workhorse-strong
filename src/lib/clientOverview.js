// The status card at the top of a client's page (Update 231), CoachRx-style:
// tags, "5 of last 7 workouts hit", last touchpoint, a 4-week grid and rings.
// Built from buildClientInfo(), so the numbers match Messages, the Clients
// table and Needs Attention.
import { addDays, daysBetween } from './dashboard'
import { dateRange, madeUpDays, sessionStreak } from './clientRx'
import { countedDays } from './compliance'
import { missedInARow } from './coachRoster'
import { excusedOn } from './clientEvents'
import { mondayOf } from './weeks'

export const agoText = n => (n == null ? 'never' : n <= 0 ? 'today' : n === 1 ? 'a day ago' : `${n} days ago`)

// Days in a row with nothing logged for lifestyle, back from yesterday.
export function missedLifestyle(days, today, since, lookback = 28) {
  if (days.has(today)) return 0
  let n = 0
  for (let d = addDays(today, -1); n < lookback && (!since || d >= since) && !days.has(d); d = addDays(d, -1)) n++
  return n
}

// Update 237: contact is any message, either way, or a check-in from them.
// The later of two timestamps (either can be missing).
export const laterOf = (a, b) => (!a ? b || null : !b ? a : new Date(b) > new Date(a) ? b : a)

// lastContact: 'YYYY-MM-DD' of the last message either way or check-in, null = never, undefined = couldn't load
export function clientOverview(info, { today, lastContact, events = [] }) {
  const { counts, logged, lifeDays, start, paused, group } = info
  // show and travel days are never a miss
  const due = Object.fromEntries(Object.entries(counts).map(([d, n]) => [d, excusedOn(events, d) ? 0 : n]))
  const madeUp = madeUpDays(due, logged, today)
  const live = d => !start || d >= start
  const contactDays = lastContact ? daysBetween(lastContact, today) : null
  const [ex30, life30] = [info.exercise[1], info.lifestyle[1]]
  const enough = countedDays(dateRange(today, 30), start) >= 4   // too few days to judge otherwise

  // goto: which part of the page the tag opens
  const goto = { pain: 'notes', exercise: 'exercises', lifestyle: 'lifestyle', checkin: 'checkins', late: 'checkins' }
  const tags = info.attention.map(a => ({ ...a, goto: goto[a.kind] }))
  if (!paused) {
    // up to date on check-ins = in touch, however long the gap between them
    if (!group && !info.checkedIn && lastContact !== undefined && (contactDays == null || contactDays >= 5)) tags.push({ kind: 'consult', text: 'Consult due', goto: 'chat' })
    const mw = missedInARow(due, logged, today, start), ml = missedLifestyle(lifeDays, today, start)
    if (mw >= 2) tags.push({ kind: 'exercise', text: `Missed workouts ${mw}x in a row`, goto: 'exercises' })
    if (ml >= 2) tags.push({ kind: 'lifestyle', text: `Missed lifestyle ${ml}${ml >= 28 ? '+' : ''}x in a row`, goto: 'lifestyle' })
    if (enough && life30 != null && life30 < 50) tags.push({ kind: 'lifestyle', text: '<50% lifestyle compliance', goto: 'lifestyle' })
    if (enough && ex30 != null && ex30 < 50) tags.push({ kind: 'exercise', text: '<50% exercise compliance', goto: 'exercises' })
  }

  const state = d => {
    if (d > today || !live(d)) return 'none'
    if (logged.has(d)) return 'done'
    if (due[d] > 0 && d < today && !madeUp.has(d)) return 'missed'
    if (d === today) return 'today'
    return !paused && !lifeDays.has(d) ? 'life' : 'rest'   // no workout missed, but nothing logged for lifestyle
  }
  const from = addDays(mondayOf(today), -21)
  const grid = Array.from({ length: 4 }, (_, w) => Array.from({ length: 7 }, (_, i) => { const date = addDays(from, w * 7 + i); return { date, state: state(date) } }))

  // the last 7 workouts that were due (today only once it's done)
  const last = dateRange(today, 90).reverse().filter(d => live(d) && (logged.has(d) || (due[d] > 0 && d < today && !madeUp.has(d)))).slice(0, 7)
  const days90 = dateRange(today, 90)
  const best = Math.max(0, ...[...logged].filter(live).map(d => sessionStreak(days90.filter(x => x <= d), d, due, logged, start)))
  return {
    tags, grid, last7: { hit: last.filter(d => logged.has(d)).length, of: last.length },
    contact: lastContact === undefined ? null : agoText(contactDays), workouts: info.workouts, bestStreak: best,
    exercise: ex30, lifestyle: life30,
    overall: ex30 == null ? life30 : life30 == null ? ex30 : Math.round((ex30 + life30) / 2),
  }
}
