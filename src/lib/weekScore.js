// Last completed week's Scorecard total (0-100) for a set of clients
// (Update 211). Loads the same data the Scorecard page does
// (src/pages/coach/CoachScorecard.jsx) and scores it with the same
// scoreWeek(), so the auto-message touchpoint cadence matches the number the
// coach sees on the Scorecard for last week.
//
// `sb` is the service-role client in the cron job and the coach's own client
// on the Auto messages page. Returns { [clientId]: total | null }; null when
// there's nothing to score (started after last week, compliance start after
// it, or nothing applied to them that week).
import { addDays, dropRestTicks } from './dashboard.js'
import { countSessions, dayOfExercises } from './sessionsDone.js'
import { lastWeeks, weekDays, restDatesIn, expectedSessions, scoreWeek, weeklyCheckinFor } from './adherence.js'
import { localDateStr, logDate } from './weeks.js'
import { fetchAll } from './fetchAll.js'

const rowsOf = r => (Array.isArray(r) ? r : r?.data || [])

export async function loadLastWeekScores(sb, clients, today = localDateStr()) {
  const out = {}
  if (!clients?.length) return out
  const ws = lastWeeks(today, 1)[0]
  const days = weekDays(ws)
  const ids = clients.map(c => c.id)
  const [daily, meals, workouts, habits, ticks, checkins, asg, moves, oneOffs] = (await Promise.all([
    fetchAll(() => sb.from('daily_logs').select('client_id, log_date, weight, sleep_hours, readiness, trained, nutrition_hit, quick_checkin_at').in('client_id', ids).gte('log_date', ws).lte('log_date', days[6]).order('log_date').order('id')),
    fetchAll(() => sb.from('meal_logs').select('client_id, logged_on').in('client_id', ids).gte('logged_on', ws).lte('logged_on', days[6]).order('logged_on').order('id')),
    fetchAll(() => sb.from('workout_logs').select('client_id, exercise_id, logged_at, logged_date, session_track').in('client_id', ids).eq('session_track', 'exercise').gte('logged_at', ws + 'T00:00:00').order('logged_at').order('id')),
    fetchAll(() => sb.from('client_habits').select('id, client_id, created_at').in('client_id', ids).eq('active', true).order('created_at').order('id')),
    fetchAll(() => sb.from('habit_logs').select('client_id, habit_id, log_date').in('client_id', ids).gte('log_date', ws).lte('log_date', days[6]).order('log_date').order('id')),
    fetchAll(() => sb.from('checkins').select('client_id, submitted_at').in('client_id', ids).gte('submitted_at', addDays(ws, -70) + 'T00:00:00').order('submitted_at').order('id')),
    sb.from('program_assignments').select('*').in('client_id', ids),
    fetchAll(() => sb.from('session_moves').select('*').in('client_id', ids).order('id')),
    fetchAll(() => sb.from('program_days').select('*').in('client_id', ids).gte('on_date', ws).lte('on_date', days[6]).order('id')),
  ])).map(rowsOf)

  const progIds = [...new Set(asg.map(a => a.program_id).filter(Boolean))]
  const blocks = progIds.length ? rowsOf(await sb.from('program_blocks').select('*').in('program_id', progIds).order('position')) : []
  const blockIds = blocks.map(b => b.id)
  const [pdays, rots] = blockIds.length ? (await Promise.all([
    fetchAll(() => sb.from('program_days').select('*').in('block_id', blockIds).order('id')),
    fetchAll(() => sb.from('program_rotations').select('*').in('block_id', blockIds).order('position').order('id')),
  ])).map(rowsOf) : [[], []]
  const group = (rows, key) => rows.reduce((m, r) => ((m[r[key]] ||= []).push(r), m), {})
  const daysByBlock = group(pdays, 'block_id'), rotationsByBlock = group(rots, 'block_id')
  const blocksByProg = group(blocks, 'program_id')

  const dayOf = await dayOfExercises(sb, workouts)
  const by = {}
  for (const id of ids) by[id] = { daily: {}, meal: new Set(), work: new Set(), logs: [], habits: [], ticks: {}, checkins: [], prog: null }
  for (const r of daily) by[r.client_id] && (by[r.client_id].daily[r.log_date] = r)
  for (const r of meals) by[r.client_id]?.meal.add(r.logged_on)
  for (const r of workouts) { const d = logDate(r); if (d && d <= days[6] && by[r.client_id]) { by[r.client_id].work.add(d); by[r.client_id].logs.push(r) } }
  for (const r of habits) by[r.client_id]?.habits.push(r)
  for (const r of ticks) by[r.client_id] && (by[r.client_id].ticks[r.log_date] ||= new Set()).add(r.habit_id)
  for (const r of checkins) by[r.client_id]?.checkins.push(localDateStr(new Date(r.submitted_at)))
  for (const a of asg) if (by[a.client_id]) by[a.client_id].prog = { assignment: a, blocks: blocksByProg[a.program_id] || [], daysByBlock, rotationsByBlock, moves: moves.filter(m => m.client_id === a.client_id), oneOffs: oneOffs.filter(o => o.client_id === a.client_id) }

  for (const c of clients) {
    const d = by[c.id]
    if (c.start_date && c.start_date > days[6]) { out[c.id] = null; continue }
    if (c.compliance_start && String(c.compliance_start).slice(0, 10) > ws) { out[c.id] = null; continue }
    const habitIds = d.habits.filter(h => String(h.created_at).slice(0, 10) <= ws).map(h => h.id)
    const restDates = restDatesIn(d.prog, ws)
    const sessionsDone = countSessions(days, { logs: d.logs, dayOf, daily: dropRestTicks(Object.values(d.daily), restDates), schedule: d.prog, moves: d.prog?.moves })
    out[c.id] = scoreWeek({
      days, tier: c.adherence_tier, daily: d.daily, mealDates: d.meal, workoutDates: d.work,
      habitIds, habitTicks: d.ticks, expected: expectedSessions(d.prog, ws), restDates, sessionsDone,
      weeklyCheckin: weeklyCheckinFor({ checkinDay: c.checkin_day, frequency: c.checkin_frequency, startDate: c.start_date }, d.checkins, ws),
    }).total
  }
  return out
}
