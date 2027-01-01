// The client info sidebar on the coach's Messages page (Update 227): stats,
// what needs attention, health insights and goals for one client.
// buildClientInfo() is pure so it can be tested; the rules (streak, compliance,
// "due") are the same functions the Clients table and Needs Attention use, so
// the numbers match everywhere.
import { fetchAll } from './fetchAll'
import { localDateStr, logDate } from './weeks'
import { addDays, checkinDueDate, daysBetween } from './dashboard'
import { loadProgramSchedule, sessionsOnDate } from './conditioning'
import { dateRange, sessionStreak } from './clientRx'
import { complianceStart, daysSinceCounted, dueSince, latestDay, lifestyleDays, onPause, pctSince } from './compliance'
import { missedCheckins, missedText, MISSED_FLAG } from './missedCheckins'
import { compliancePct, dueLabel, exerciseDue } from './coachRoster'
import { countedLogs } from './foodlog'
import { programLabels } from './clientProgram'

export const WINDOWS = [7, 30, 90]
export const RHR_TEST = 'Resting Heart Rate'

export async function loadClientInfo(sb, clientId, today = localDateStr()) {
  const since = addDays(today, -90)
  const mine = (table, cols) => sb.from(table).select(cols).eq('client_id', clientId)
  const [profile, workouts, daily, meals, habits, checkins, moves, flags, rhr, schedule] = await Promise.all([
    sb.from('profiles').select('*').eq('id', clientId).maybeSingle(),
    fetchAll(() => mine('workout_logs', 'exercise_name, logged_date, logged_at, session_track').gte('logged_at', since + 'T00:00:00').order('logged_at').order('id')),
    fetchAll(() => mine('daily_logs', '*').gte('log_date', since).order('log_date').order('id')),
    fetchAll(() => mine('meal_logs', 'client_id, logged_on, meal, protein_g').gte('logged_on', since).order('logged_on').order('id')),
    fetchAll(() => mine('habit_logs', 'client_id, log_date').gte('log_date', since).order('log_date').order('id')),
    mine('checkins', 'client_id, submitted_at, weight').order('submitted_at', { ascending: false }).limit(40),
    mine('session_moves', '*'),
    mine('exercise_flags', '*, program_exercises(name)').eq('resolved', false),
    mine('metric_results', 'value, tested_on, metric_tests(name)').order('tested_on', { ascending: false }).limit(200),
    loadProgramSchedule(sb, clientId),
  ])
  // A failed load must not read as "0%, nothing logged": say so instead.
  const bad = [profile, workouts, daily, meals, checkins, moves].find(r => r.error)
  if (bad) throw new Error(bad.error.message)
  if (!profile.data) throw new Error('Client not found')
  let program = null
  if (schedule?.assignment) {
    const { data } = await sb.from('programs').select('id, name').eq('id', schedule.assignment.program_id).maybeSingle()
    program = data || null
  }
  return {
    client: profile.data, program, schedule, workouts: workouts.data || [], daily: daily.data || [], meals: meals.data || [],
    habits: habits.data || [], checkins: checkins.data || [], moves: moves.data || [], flags: flags.data || [],
    rhr: (rhr.data || []).filter(r => r.metric_tests?.name === RHR_TEST),
  }
}

const lifting = s => (s.track || 'exercise') !== 'lifestyle'
const mean = v => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null)

export function buildClientInfo(d, today = localDateStr()) {
  const { client: c, schedule } = d
  const start = complianceStart(c)
  const byDate = {}
  for (const w of d.workouts) {
    const day = w.session_track !== 'lifestyle' && logDate(w)
    if (day) (byDate[day] ||= new Set()).add(w.exercise_name || 'Exercise')
  }
  const logged = new Set(Object.keys(byDate))
  const counts = {}
  if (schedule) for (const day of dateRange(addDays(today, 28), 119)) counts[day] = sessionsOnDate(day, schedule, d.moves).filter(lifting).length
  const lifeDays = lifestyleDays(c.id, d)
  const paused = onPause(c, schedule?.assignment ? [schedule.assignment] : [])
  const group = c.plan === 'group'

  // ---- needs attention
  const attention = []
  let checkedIn = false   // has checked in and the next one isn't late (Update 237)
  for (const f of d.flags) attention.push({ kind: 'pain', text: ['Pain flag', f.program_exercises?.name, f.note].filter(Boolean).join(': ') })
  if (!paused) {
    if (!schedule) attention.push({ kind: 'exercise', text: 'No program assigned' })
    const ex = schedule && exerciseDue(counts, logged, today, start)
    if (ex?.late) attention.push({ kind: 'exercise', text: `Exercise due: ${dueLabel(ex, today)}` })
    if (daysSinceCounted(latestDay(lifeDays), start, today) >= 2) attention.push({ kind: 'lifestyle', text: 'Lifestyle due' })
    if (!group) {
      const last = d.checkins[0]
      const due = dueSince(checkinDueDate({ checkinDay: c.checkin_day, frequency: c.checkin_frequency, lastCheckin: last ? localDateStr(new Date(last.submitted_at)) : null, today, startDate: c.start_date }), start, c.checkin_day)
      const late = due ? daysBetween(due, today) : -1
      checkedIn = !!last && !!due && late <= 0
      if (late === 0) attention.push({ kind: 'checkin', text: 'Check-in due today' })
      const missed = missedCheckins({ checkinDay: c.checkin_day, frequency: c.checkin_frequency, lastCheckin: last ? localDateStr(new Date(last.submitted_at)) : null, startDate: c.start_date, since: start, today })
      if (missed >= MISSED_FLAG) attention.push({ kind: 'late', text: missedText(missed) })
      if (late > 0) attention.push({ kind: 'late', text: `Check-in ${late} day${late === 1 ? '' : 's'} late` })
    }
  }

  // ---- program: what's on today, or what's next
  const labels = day => (schedule ? sessionsOnDate(day, schedule, d.moves).filter(lifting).map(s => s.day_label).filter(Boolean).join(' + ') : '')
  let next = null
  if (!labels(today)) for (let i = 1; i <= 14 && !next; i++) { const day = addDays(today, i); if (labels(day)) next = { date: day, label: labels(day) } }
  const program = schedule?.assignment && d.program
    ? programLabels([{ ...schedule.assignment, client_id: c.id, programs: d.program }], schedule.blocks)[c.id]?.label || null : null

  const weighed = [...d.daily].filter(r => r.weight != null).sort((a, b) => b.log_date.localeCompare(a.log_date))[0]
  const synced = d.daily.some(r => r.steps_source === 'shortcut' && r.log_date >= addDays(today, -3))
  return {
    client: c, paused, group, synced, start, counts, logged, lifeDays,
    weight: weighed?.weight ?? d.checkins.find(x => x.weight)?.weight ?? null,
    streak: schedule ? sessionStreak(dateRange(today, 60), today, counts, logged, start) : 0,
    workouts: logged.size,
    exercise: WINDOWS.map(n => (schedule ? compliancePct(counts, logged, today, n, start) : null)),
    lifestyle: WINDOWS.map(n => pctSince(lifeDays, dateRange(today, n), start)),
    attention, checkedIn,
    insights: healthInsights(d, logged, today),
    program, today: labels(today) || null, trainedToday: logged.has(today), next,
    recent: [...logged].sort().reverse().slice(0, 3).map(date => ({ date, exercises: [...byDate[date]] })),
  }
}

// Plain-English trends from what they've logged. Each one needs enough days on
// both sides to compare, so a couple of entries never reads as a trend.
export function healthInsights({ client: c, daily = [], meals = [], rhr = [] }, logged, today) {
  const out = []
  const add = (tone, icon, text) => out.push({ tone, icon, text })
  const vals = (field, end, days) => { const from = addDays(end, 1 - days); return daily.filter(r => r[field] != null && r.log_date >= from && r.log_date <= end).map(r => Number(r[field])) }
  const lastWeek = addDays(today, -7), lastMonth = addDays(today, -30)

  const s1 = vals('sleep_hours', today, 7), s0 = vals('sleep_hours', lastWeek, 7)
  if (s1.length >= 3) {
    const avg = mean(s1), diff = s0.length >= 3 ? Math.round((avg - mean(s0)) * 60) : 0
    if (diff >= 30) add('good', 'sleep', `Sleep up ${diff} min a night vs last week (${avg.toFixed(1)} h)`)
    else if (diff <= -30) add('warn', 'sleep', `Sleep down ${-diff} min a night vs last week (${avg.toFixed(1)} h)`)
    else add(avg >= 7 ? 'good' : avg < 6 ? 'warn' : 'neutral', 'sleep', `Averaging ${avg.toFixed(1)} h of sleep this week`)
    const n = v => v.filter(x => x >= 7).length
    if (s0.length >= 3 && n(s1) > n(s0)) add('good', 'sleep', `Nights with 7+ hours: ${n(s1)}, up from ${n(s0)}`)
  }

  if (rhr.length >= 2) {
    const [a, b] = [...rhr].sort((x, y) => y.tested_on.localeCompare(x.tested_on)).map(r => Number(r.value))
    if (a < b) add('good', 'heart', `Resting heart rate down ${b - a} to ${a} bpm`)
    else if (a - b >= 5) add('warn', 'heart', `Resting heart rate up ${a - b} to ${a} bpm`)
    else add('neutral', 'heart', `Resting heart rate steady at ${a} bpm`)
  }

  const st1 = vals('steps', today, 30), st0 = vals('steps', lastMonth, 30)
  if (st1.length >= 7) {
    const avg = mean(st1), diff = st0.length >= 7 ? Math.round((avg - mean(st0)) / 100) * 100 : 0
    if (diff >= 1000) add('good', 'steps', `Step average up ${diff.toLocaleString()} vs last month`)
    else if (diff <= -1000) add('warn', 'steps', `Step average down ${(-diff).toLocaleString()} vs last month`)
    else add(c.steps_target && avg >= c.steps_target ? 'good' : 'neutral', 'steps', `Averaging ${Math.round(avg).toLocaleString()} steps a day`)
  }

  const w1 = vals('weight', today, 7), w0 = vals('weight', lastWeek, 7)
  if (w1.length >= 2 && w0.length >= 2) {
    const diff = Math.round((mean(w1) - mean(w0)) * 10) / 10
    if (Math.abs(diff) < 0.5) add('neutral', 'weight', 'Weight steady vs last week')
    else add(c.phase === 'cut' ? (diff < 0 ? 'good' : 'warn') : 'neutral', 'weight', `Weight ${diff < 0 ? 'down' : 'up'} ${Math.abs(diff)} lb vs last week`)
  }

  const trained = end => dateRange(end, 7).filter(x => logged.has(x)).length
  const t1 = trained(today), t0 = trained(lastWeek)
  if (t1 >= 4) add('good', 'training', `Trained ${t1} of the last 7 days`)
  else if (t1 < t0) add('warn', 'training', `Training days down from ${t0} to ${t1} this week`)

  if (c.protein_g > 0) {
    // today is still in progress, so it isn't judged
    const by = {}
    for (const m of countedLogs(meals)) if (m.logged_on < today && m.logged_on >= lastWeek) by[m.logged_on] = (by[m.logged_on] || 0) + (Number(m.protein_g) || 0)
    const days = Object.values(by), hit = days.filter(p => p >= c.protein_g * 0.9).length
    if (days.length >= 3) add(hit / days.length >= 0.8 ? 'good' : hit / days.length < 0.5 ? 'warn' : 'neutral', 'food', `Hit protein ${hit} of ${days.length} logged days`)
  }
  return out
}
