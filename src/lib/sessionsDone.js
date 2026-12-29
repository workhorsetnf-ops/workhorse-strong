// How many of the week's lifting workouts got done (Update 246). Counts
// workouts, not days: Torso A logged on Monday and again on Tuesday is one of
// the four planned, and two different workouts on one day are two.
import { logDate, mondayOf } from './weeks.js'
import { sessionsOnDate } from './conditioning.js'

// { exercise id: program day id } for the exercises in these logs, looked up in
// batches so the request never gets too long.
export async function dayOfExercises(sb, logs) {
  const ids = [...new Set((logs || []).map(l => l.exercise_id).filter(Boolean))]
  const batches = []
  for (let i = 0; i < ids.length; i += 150) batches.push(ids.slice(i, i + 150))
  const res = await Promise.all(batches.map(b => sb.from('program_exercises').select('id, day_id').in('id', b)))
  return Object.fromEntries(res.flatMap(r => r.data || []).map(e => [e.id, e.day_id]))
}

// days: the dates being counted. logs: this client's lifting sets.
// daily: daily_logs rows, rest-day ticks already dropped (dropRestTicks).
// "Trained today? Yes" with no sets counts only if the workout due that day
// wasn't logged on another day that week.
export function countSessions(days, { logs = [], dayOf = {}, daily = [], schedule = null, moves = [] }) {
  const done = new Set(), logged = new Set(), known = new Set()
  const key = (id, date) => `${id}|${mondayOf(date)}`
  const rows = (logs || []).map(l => ({ date: logDate(l), day: dayOf[l.exercise_id] })).filter(l => days.includes(l.date))
  for (const l of rows) {
    logged.add(l.date)
    if (l.day) { known.add(l.date); done.add(key(l.day, l.date)) }
  }
  // sets whose workout is gone from the program: fall back to one per day
  for (const l of rows) if (!known.has(l.date)) done.add(l.date)
  for (const r of daily || []) {
    if (r?.trained !== true || !days.includes(r.log_date) || logged.has(r.log_date)) continue
    const due = schedule ? sessionsOnDate(r.log_date, schedule, moves).filter(s => (s.track || 'exercise') === 'exercise') : []
    const open = due.find(s => !done.has(key(s.id, r.log_date)))
    if (open) done.add(key(open.id, r.log_date))
    else if (!due.length) done.add(r.log_date)
  }
  return done.size
}
