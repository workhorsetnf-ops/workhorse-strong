// Shows, TV tapings and travel a client has coming up, and what that means
// for training on a given day. Dates are local 'YYYY-MM-DD' strings.

export const EVENT_KINDS = {
  show: { label: 'Show / match', icon: '🎤' },
  tv: { label: 'TV taping', icon: '📺' },
  travel: { label: 'Travel', icon: '✈️' },
  other: { label: 'Other', icon: '📌' },
}
const isBooking = e => e.kind === 'show' || e.kind === 'tv'

export function eventsOn(events, date) {
  return (events || []).filter(e => e.start_date <= date && e.end_date >= date)
}

export function eventIcons(events, date) {
  return [...new Set(eventsOn(events, date).map(e => EVENT_KINDS[e.kind]?.icon || '📌'))].join('')
}

// One piece of training advice for `today`, most important first:
// show today > travel today > show tomorrow > flying tomorrow > day after a show.
// Returns { tone: 'show'|'travel'|'light', title, body, canMove } or null.
export function eventAdvice(events, today, addDays) {
  const on = d => eventsOn(events, d)
  const name = e => e.title || EVENT_KINDS[e.kind]?.label || 'event'
  const t = on(today), tm = on(addDays(today, 1)), y = on(addDays(today, -1))
  const showToday = t.find(isBooking)
  if (showToday) return { tone: 'show', title: `${EVENT_KINDS[showToday.kind].icon} ${name(showToday)} today`, body: 'No heavy session today. 10 minutes of activation and mobility before the show is plenty. Move today’s lift to another day below if it’s on today. Your fuel plan is on Home.', canMove: true }
  const travelToday = t.find(e => e.kind === 'travel')
  if (travelToday) return { tone: 'travel', title: `✈️ Travel day${travelToday.location ? `: ${travelToday.location}` : ''}`, body: 'Do today’s workout in the hotel: Road Warrior swaps every lift for one you can do there. Or move it to a day you’re home.', canMove: true }
  const showTomorrow = tm.find(isBooking)
  if (showTomorrow) return { tone: 'light', title: `${EVENT_KINDS[showTomorrow.kind].icon} ${name(showTomorrow)} tomorrow`, body: 'Keep today light: leave 1 extra rep in the tank (RIR +1) and skip anything that wrecks your legs.', canMove: false }
  const travelTomorrow = tm.find(e => e.kind === 'travel') && !t.some(e => e.kind === 'travel')
  if (travelTomorrow) return { tone: 'light', title: '✈️ Traveling tomorrow', body: 'Get today’s session in. It’s the one you can control.', canMove: false }
  const showYesterday = y.find(isBooking)
  if (showYesterday) return { tone: 'light', title: 'Day after the show', body: 'Bumps add up. Longer warm-up and an extra rep in the tank (RIR +1) today.', canMove: false }
  return null
}

// Days a missed workout doesn't count (Update 216): any day of a show or TV
// taping (up to 4 days in a row), and the day they leave and the day they get
// back from a trip. The days in between are normal training days: that's what
// Road Warrior mode is for. "Other" events never excuse a workout.
const MAX_BOOKED = 4
const gap = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5)
export function excusedOn(events, date) {
  return eventsOn(events, date).some(e => (isBooking(e) ? gap(e.start_date, date) < MAX_BOOKED
    : e.kind === 'travel' && (date === e.start_date || date === e.end_date)))
}
// On the road today: don't send a "you missed workouts" message right now.
export const awayOn = (events, date) => eventsOn(events, date).some(e => isBooking(e) || e.kind === 'travel')

// Everyone's shows and travel touching from..to. Never breaks the caller: no
// table or a failed read just means nobody is away.
export async function loadEventsBetween(sb, ids, from, to) {
  try {
    const { data, error } = await sb.from('client_events').select('client_id, kind, start_date, end_date').in('client_id', ids).gte('end_date', from).lte('start_date', to)
    return error ? [] : data || []
  } catch { return [] }
}

// Coach view: events touching the next `days` days, soonest first.
export function upcoming(events, today, addDays, days = 7) {
  const end = addDays(today, days - 1)
  return (events || []).filter(e => e.end_date >= today && e.start_date <= end)
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
}
