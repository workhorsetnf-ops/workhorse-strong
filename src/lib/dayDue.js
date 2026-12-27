// What a client has due on one date besides their workouts (Update 230), for
// the coach's Daily Rx. Pure rules, on top of the same check-in schedule the
// client, the reminders and the Check-ins page use.
import { checkinOutlook, checkinSlots } from './dashboard.js'
import { weeklyCheckin } from './checkinNag.js'

// The weekly check-in as it stood on `day`.
// sent = 'YYYY-MM-DD' dates they've checked in on; from = nothing before this counts as missed.
// -> null | { state: 'done'|'due'|'late'|'missed'|'upcoming', lateDays?, sentOn? }
export function checkinOn(day, { sent = [], checkinDay, frequency, startDate, today, from, off = false }) {
  if (sent.includes(day)) return { state: 'done', sentOn: day }
  const last = [...sent].sort().at(-1) || null
  const rule = { checkinDay, frequency, startDate, today, lastCheckin: last }
  if (day < today) {
    const slot = checkinSlots(sent.map(ymd => ({ ymd, row: ymd })), { checkinDay, frequency, startDate, from, today, paused: off }).find(s => s.due === day)
    if (!slot) return null
    return slot.row ? { state: 'done', sentOn: slot.row } : { state: 'missed' }
  }
  if (off) return null
  const now = weeklyCheckin(rule)
  if (day === today) return now.open ? { state: now.state === 'late' ? 'late' : 'due', lateDays: now.lateDays } : null
  const out = checkinOutlook(rule, 26)
  return out && (out.due === day || out.upcoming.includes(day)) ? { state: 'upcoming' } : null
}

// Daily ticks (habits, supplements) that existed on a day, with whether they were ticked.
export function ticksOn(items, doneIds, day, ymdOf) {
  return (items || []).filter(i => !i.created_at || ymdOf(new Date(i.created_at)) <= day).map(i => ({ id: i.id, name: i.name, detail: i.target || [i.dose, i.timing].filter(Boolean).join(' · '), done: doneIds.has(i.id) }))
}
