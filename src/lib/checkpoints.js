// Phase checkpoints: Dark Match to Main Event (Update 220).
//
// Four 6-week phases. Every standard applies from day one; each phase is where
// one set of them becomes the checkpoint. The numbers are Anthony's (Dec 2026).
// This file only scores. Moving someone up is always the coach's tap.
//
// Shared by the coach page, the client's Roadmap and Home, and the morning job,
// so they can never disagree.
import { addDays, checkinDueDate, freqWeeks, mondayIndex } from './dashboard.js'
import { sessionsOnDate, loadProgramSchedule } from './conditioning.js'
import { lifestyleDays } from './compliance.js'
import { pauseRanges, logDate } from './weeks.js'
import { totalsOf } from './foodlog.js'
import { nameKey, e1rm } from './prs.js'
import { fetchAll } from './fetchAll.js'

export const PHASE_DAYS = 42
export const RETRY_DAYS = 14
export const PHASES = [
  { n: 1, name: 'The Lock-Up', color: '#B8410F', focus: 'Show up every week and stop going quiet.' },
  { n: 2, name: 'The Heat', color: '#D94A0A', focus: 'Know what you’re eating before you leave the house.' },
  { n: 3, name: 'The Comeback', color: '#FF5500', focus: 'The numbers climb.' },
  { n: 4, name: 'The Finish', color: '#FFF1DC', focus: 'Hold the standard on your own.' },
]
export const phaseOf = n => PHASES[n - 1]

// kind: count  = do it at least `need` times (scaled down for a 2-week retry)
//       share  = at least `need` % of the time
//       max    = no more than `need`
// hand: the coach counts it. whole: judged since the phase began, also in a retry.
const R = {
  checkins5: { key: 'checkins', label: 'Check-ins on time and fully filled out', kind: 'count', need: 5, of: 6 },
  checkins6: { key: 'checkins', label: 'Check-ins on time and fully filled out', kind: 'count', need: 6, of: 6 },
  work80: { key: 'workouts', label: 'Workouts done', kind: 'share', need: 80 },
  work90: { key: 'workouts', label: 'Workouts done (Road Warrior counts)', kind: 'share', need: 90 },
  quiet: { key: 'quiet', label: 'Never 3 days in a row with nothing logged and no message', kind: 'max', need: 0 },
  food: { key: 'food', label: 'Days with food logged', kind: 'count', need: 36, of: 42 },
  protein: { key: 'protein', label: 'Logged days with protein close to target', kind: 'share', need: 80 },
  shows: { key: 'shows', label: 'Show weekends with food packed or planned', kind: 'count', need: 2, hand: true, whole: true },
  lifts: { key: 'lifts', label: 'Main lifts up in weight or reps', kind: 'count', need: 3, whole: true },
  film: { key: 'film', label: 'Form checks sent', kind: 'count', need: 15, of: 18 },
  bullet: { key: 'bullet', label: 'Bulletproof sessions logged', kind: 'count', need: 10, of: 12 },
  calls: { key: 'calls', label: 'Group calls with a question ready', kind: 'count', need: 4, of: 6, hand: true },
  nudges: { key: 'nudges', label: 'Reminders needed from Coach', kind: 'max', need: 1, hand: true },
}
export const RULES = {
  1: [R.checkins5, R.work80, R.quiet],
  2: [R.food, R.protein, R.shows],
  3: [R.lifts, R.work90, R.film, R.bullet],
  4: [R.checkins6, R.work90, R.food, R.calls, R.nudges],
}

export const nextMonday = d => addDays(d, (7 - mondayIndex(d)) % 7)     // the day itself if it's a Monday

// ---------- which days count ----------
// Paused days never count and push the end back. Three sources: the program's
// own pauses, a client on Status "Paused" right now, and off_days (written down
// each morning while someone is paused, and by the coach's "Week off").
export function offDay(row, client, assignment) {
  const own = new Set((row.off_days || []).map(d => String(d).slice(0, 10)))
  const since = client?.status === 'paused' ? String(client.status_changed_at || '').slice(0, 10) || null : null
  const ranges = pauseRanges(assignment)
  return d => own.has(d) || (since && d >= since) || ranges.some(p => d >= p.from && d < p.to)
}
// The first `n` days from `start` that count. Someone on an open-ended pause has
// no end yet, so stop looking after a year.
function countedDays(start, n, off) {
  const out = []
  for (let d = start, i = 0; out.length < n && i < 400; d = addDays(d, 1), i++) if (!off(d)) out.push(d)
  return out
}
export function windowOf(row, off, today) {
  const retry = row.retries > 0 && row.retry_from
  const days = countedDays(retry ? row.retry_from : row.started_on, retry ? RETRY_DAYS : PHASE_DAYS, off)
  const total = retry ? RETRY_DAYS : PHASE_DAYS
  const end = days.length === total ? days[total - 1] : null
  const past = days.filter(d => d < today)
  return { days, end, total, retry: !!retry, past, day: Math.min(total, past.length + (days.includes(today) ? 1 : 0)), started: today >= days[0], over: !!end && today > end }
}

// ---------- the measurements ----------
// Check-ins they owed in these days and how each went: 'ok' | 'blank' | 'late' |
// 'missed' | 'pending'. sent: [{ date, blank }] all their check-ins, any order.
// Uses the same due dates as their reminders, so a late one moves the next.
export function owedCheckins(client, sent, days, today) {
  if (!days.length) return []
  const day = client.checkin_day ?? 4                               // Friday when none is set, like the reminders
  const every = freqWeeks(client.checkin_frequency) * 7
  const all = [...sent].sort((a, b) => a.date.localeCompare(b.date))
  const first = days[0], last = days[days.length - 1], counts = new Set(days)
  let prev = all.filter(c => c.date < first).pop()?.date || null
  let due = prev ? checkinDueDate({ checkinDay: day, frequency: client.checkin_frequency, lastCheckin: prev, today: first, startDate: client.start_date }) : null
  if (!due || due < first) due = addDays(first, (Number(day) - mondayIndex(first) + 7) % 7)
  const out = []
  for (let i = 0; due <= last && i < 60; i++) {
    const c = all.find(x => x.date > (prev || '') && x.date >= first && x.date < addDays(due, every - 3))
    if (counts.has(due)) out.push({ due, how: c ? (c.date > due ? 'late' : c.blank ? 'blank' : 'ok') : due < today ? 'missed' : 'pending' })
    prev = c ? c.date : due
    const next = checkinDueDate({ checkinDay: day, frequency: client.checkin_frequency, lastCheckin: prev, today: due, startDate: client.start_date })
    due = next > due ? next : addDays(due, every)
  }
  return out
}

// Runs of 3+ days in a row with nothing logged and no message. Paused days end a run.
export function quietRuns(days, active) {
  const runs = []
  let run = []
  const close = () => { if (run.length >= 3) runs.push({ from: run[0], to: run[run.length - 1], days: run.length }); run = [] }
  for (const d of days) {
    if (active.has(d) || (run.length && addDays(run[run.length - 1], 1) !== d)) close()
    if (!active.has(d)) run.push(d)
  }
  close()
  return runs
}

const MAIN = /\b(squats?|dead ?lifts?|rdls?|romanian|good ?mornings?|bench|press|rows?|pull ?ups?|chin ?ups?|pull ?downs?|hip thrusts?|lunges?|step ?ups?|dips?)\b/i
const NOT_MAIN = /\b(press ?downs?|push ?downs?|calf|calves|pallof|jumps?|jumping|upright|face pulls?|svend|leg curls?)\b/i
export const isMainLift = name => { const n = nameKey(name); return MAIN.test(n) && !NOT_MAIN.test(n) }   // "Pull-Up" = "pull up"
// A lift is up when either of its last two sessions beats its first one here:
// more estimated max, or for bodyweight work, more reps (or weight added).
export function liftProgress(logs) {
  const by = {}
  for (const l of logs) {
    const reps = Number(l.reps), weight = Number(l.weight) || 0, d = logDate(l)
    if (!l.exercise_name || !d || !(reps > 0) || !isMainLift(l.exercise_name)) continue
    const x = by[nameKey(l.exercise_name)] ||= { name: l.exercise_name, days: {} }
    const cur = x.days[d] ||= { e: 0, reps: 0, weight: 0 }
    cur.e = Math.max(cur.e, e1rm(weight, reps) || 0); cur.weight = Math.max(cur.weight, weight)
    if (weight >= cur.weight) cur.reps = Math.max(weight > 0 ? 0 : cur.reps, reps)
  }
  return Object.values(by).map(x => {
    const ds = Object.keys(x.days).sort()
    if (ds.length < 2) return { name: x.name, up: false, sessions: ds.length }
    const a = x.days[ds[0]], later = ds.slice(1).slice(-2).map(d => x.days[d])
    return { name: x.name, sessions: ds.length, up: later.some(b => (a.e && b.e ? b.e > a.e : b.weight > a.weight || (b.weight === a.weight && b.reps > a.reps))) }
  })
}

export const isBulletproof = label => /bullet\s*-?\s*proof/i.test(String(label || ''))

// ---------- the score ----------
// data: one client's facts from loadCheckpointData(). Returns
// { phase, win, items: [{ key, label, have, need, of, unit, met, note, hand, state }], met, total, ready }
export function score(row, client, data, today) {
  const off = offDay(row, client, data.schedule?.assignment)
  const win = windowOf(row, off, today)
  const seen = win.days.filter(d => d <= today), done = win.past
  const whole = countedDays(row.started_on, 400, off).filter(d => d <= today)
  const scale = r => (win.retry && !r.whole && r.kind === 'count' ? Math.max(1, Math.round(r.need * RETRY_DAYS / PHASE_DAYS)) : win.retry && r.kind === 'max' ? 0 : r.need)

  const measure = {
    checkins: r => {
      const owed = owedCheckins(client, data.checkins, win.days, today)
      const have = owed.filter(o => o.how === 'ok').length
      // every-other-week and monthly clients are held to the same share of what they owe
      const need = Math.max(1, Math.round(owed.length * r.need / r.of))
      const bad = [['late', 'late'], ['missed', 'missed'], ['blank', 'not fully filled out']].map(([k, l]) => [owed.filter(o => o.how === k).length, l]).filter(([n]) => n).map(([n, l]) => `${n} ${l}`)
      return { have, need, of: owed.length, note: bad.join(', '), pace: owed.filter(o => o.how !== 'pending').length }
    },
    workouts: () => {
      let due = 0, hit = 0
      for (const d of seen) {
        const on = data.trained.has(d)
        if (on) hit++
        if (data.schedule && (d < today || on) && sessionsOnDate(d, data.schedule, data.moves).some(s => (s.track || 'exercise') !== 'lifestyle')) due++
      }
      return due ? { have: Math.round(Math.min(hit, due) / due * 100), note: `${Math.min(hit, due)} of ${due} so far` } : { have: null, note: data.schedule ? 'Nothing scheduled yet' : 'No program assigned' }
    },
    quiet: () => { const runs = quietRuns(done, data.active); return { have: runs.length, note: runs.map(x => `${x.days} days from ${md(x.from)}`).join(', ') } },
    food: () => ({ have: seen.filter(d => data.food[d]).length }),
    protein: () => {
      const target = Number(client.protein_g) || 0, ate = done.filter(d => data.food[d])
      if (!target) return { have: null, note: 'No protein target set' }
      if (!ate.length) return { have: null, note: 'Nothing logged yet' }
      const ok = ate.filter(d => data.food[d] >= target * 0.95).length      // the food log's own "protein is there" line
      return { have: Math.round(ok / ate.length * 100), note: `${ok} of ${ate.length} logged days` }
    },
    lifts: () => { const ls = liftProgress(data.logs.filter(l => whole.includes(logDate(l)))), up = ls.filter(l => l.up); return { have: up.length, note: up.map(l => l.name).slice(0, 6).join(', ') } },
    film: () => ({ have: data.film.filter(d => seen.includes(d)).length }),
    bullet: () => ({ have: seen.filter(d => data.bullet.has(d)).length, note: data.hasBullet ? '' : 'No Bulletproof day in the program' }),
    shows: () => { const n = data.shows.filter(e => whole.some(d => d >= e.start_date && d <= e.end_date)); return { note: n.length ? `On the calendar: ${n.map(e => e.title || 'Show').slice(0, 4).join(', ')}` : 'No shows on their calendar yet' } },
    calls: () => ({}), nudges: () => ({}),
  }

  const items = (RULES[row.phase] || []).map(r => {
    const mark = row.marks?.[r.key] || {}
    const base = { key: r.key, label: r.label, kind: r.kind, hand: !!r.hand, unit: r.kind === 'share' ? '%' : '' }
    if ((row.passed || []).includes(r.key)) return { ...base, met: true, state: 'kept', have: null, need: scale(r), note: 'Already earned this phase' }
    const m = measure[r.key](r)
    const have = r.hand ? Number(mark.n) || 0 : m.have
    const need = m.need ?? scale(r)
    const of = m.of ?? (r.of ? (win.retry ? Math.round(r.of * RETRY_DAYS / PHASE_DAYS) : r.of) : null)
    if (mark.state === 'pass' || mark.state === 'na') return { ...base, have, need, of, note: m.note || '', met: true, state: mark.state }
    const met = have != null && (r.kind === 'max' ? have <= need : have >= need)
    const share = r.key === 'checkins' ? (m.of ? m.pace / m.of : 0) : done.length / win.total
    const behind = !met && (r.kind === 'max' || (r.kind === 'share' ? have != null : r.whole ? win.over : have < Math.floor(need * share)))
    return { ...base, have, need, of, note: m.note || '', met, state: met ? 'met' : behind ? 'behind' : 'open' }
  })
  const met = items.filter(i => i.met).length
  return { phase: phaseOf(row.phase), row, win, items, met, total: items.length, ready: win.over && met === items.length }
}

const md = d => { const [y, m, x] = d.split('-').map(Number); return new Date(y, m - 1, x).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) }
export const showDate = md
export function progressText(i) {
  if (i.state === 'kept') return 'Done'
  if (i.state === 'na') return 'Doesn’t apply'
  if (i.have == null) return '–'
  if (i.key === 'quiet') return i.have ? `Went quiet ${i.have}x` : 'None'
  if (i.kind === 'max') return `${i.have} (max ${i.need})`
  if (i.kind === 'share') return `${i.have}% (need ${i.need}%)`
  return i.have > i.need ? `${i.have} (need ${i.need})` : `${i.have} of ${i.need}`
}
export function weekText(s) {
  const { win } = s
  if (!win.started) return `Starts ${md(win.days[0])}`
  if (win.over) return win.retry ? 'Extra 2 weeks are up' : '6 weeks are up'
  const w = Math.max(1, Math.ceil(win.day / 7))
  return win.retry ? `Extra week ${w} of 2` : `Week ${w} of 6`
}

// ---------- data ----------
// Eastern, minus 3 hours: a 10pm Pacific check-in is on time, not a day late.
export const sentDate = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(new Date(iso) - 3 * 36e5))

// pairs: [{ row, client }]. Works for the coach (many) and a client (one).
export async function loadCheckpointData(sb, pairs, today) {
  if (!pairs.length) return {}
  const ids = pairs.map(p => p.client.id)
  const since = pairs.map(p => p.row.started_on).sort()[0]
  const from = since + 'T00:00:00'
  const all = (table, cols, key, at, order = at) => fetchAll(() => sb.from(table).select(cols).in(key, ids).gte(at, at === 'created_at' || at === 'logged_at' || at === 'submitted_at' ? from : since).order(order).order('id')).then(r => r.data || [])
  const [workouts, meals, daily, habits, checkins, msgs, film, moves, events, habitList, schedules] = await Promise.all([
    all('workout_logs', 'id, client_id, exercise_id, exercise_name, weight, reps, logged_date, logged_at, session_track', 'client_id', 'logged_at'),
    all('meal_logs', 'id, client_id, logged_on, meal, meal_name, protein_g, carbs_g, fat_g', 'client_id', 'logged_on'),
    all('daily_logs', '*', 'client_id', 'log_date'),
    all('habit_logs', 'id, client_id, habit_id, log_date', 'client_id', 'log_date'),
    // back far enough to know when the first one in the phase was due
    fetchAll(() => sb.from('checkins').select('*').in('client_id', ids).gte('submitted_at', addDays(since, -70) + 'T00:00:00').order('submitted_at').order('id')).then(r => r.data || []),
    all('messages', 'id, sender_id, created_at', 'sender_id', 'created_at'),
    all('form_checks', '*', 'client_id', 'created_at'),
    fetchAll(() => sb.from('session_moves').select('*').in('client_id', ids).order('id')).then(r => r.data || []),
    fetchAll(() => sb.from('client_events').select('*').in('client_id', ids).in('kind', ['show', 'tv']).gte('end_date', since).order('start_date').order('id')).then(r => r.data || []),
    fetchAll(() => sb.from('client_habits').select('id, client_id, name').in('client_id', ids).order('id')).then(r => r.data || []),
    Promise.all(ids.map(id => loadProgramSchedule(sb, id).catch(() => null))),
  ])
  const out = {}
  // which program days are Bulletproof work, then which logged sets belong to them
  const bulletDays = {}
  schedules.forEach((s, i) => { bulletDays[ids[i]] = [...Object.values(s?.daysByBlock || {}).flat(), ...(s?.oneOffs || [])].filter(d => isBulletproof(d.day_label)).map(d => d.id) })
  const dayIds = Object.values(bulletDays).flat()
  const { data: bx } = dayIds.length ? await fetchAll(() => sb.from('program_exercises').select('id, day_id').in('day_id', dayIds).order('id')) : { data: [] }
  const bulletEx = new Set((bx || []).map(x => x.id))

  pairs.forEach(({ client: { id } }, i) => {
    const mine = (rows, k = 'client_id') => rows.filter(r => r[k] === id)
    const logs = mine(workouts), food = {}
    const byDay = {}
    for (const m of mine(meals)) (byDay[String(m.logged_on).slice(0, 10)] ||= []).push(m)
    for (const [d, ms] of Object.entries(byDay)) food[d] = totalsOf(ms).p || 0.001     // logged, even if it was all carbs
    const trained = new Set(logs.filter(l => l.session_track !== 'lifestyle').map(logDate).filter(Boolean))
    const filmDays = mine(film).map(f => String(f.logged_date || sentDate(f.created_at)).slice(0, 10))
    const active = new Set([...trained, ...logs.map(logDate).filter(Boolean), ...filmDays, ...mine(msgs, 'sender_id').map(m => sentDate(m.created_at)), ...lifestyleDays(id, { daily, meals, habits, checkins })])
    const bHabits = new Set(mine(habitList).filter(h => isBulletproof(h.name)).map(h => h.id))
    out[id] = {
      schedule: schedules[i], moves: mine(moves), logs, food, trained, active, film: filmDays, shows: mine(events),
      checkins: mine(checkins).map(c => ({ date: sentDate(c.submitted_at), blank: Number(c.blank_count) > 0 })),
      bullet: new Set([...logs.filter(l => bulletEx.has(l.exercise_id)).map(logDate), ...mine(habits).filter(h => bHabits.has(h.habit_id)).map(h => String(h.log_date).slice(0, 10))]),
      hasBullet: bulletDays[id].length > 0 || bHabits.size > 0,
    }
  })
  return out
}

export const onRoadmap = c => (c.role || 'client') === 'client' && c.plan !== 'group' && c.status !== 'exited'

// What earning a phase says to the client. Editable before it goes.
export function earnedMessage(s, name) {
  const first = String(name || '').trim().split(/\s+/)[0]
  const hi = first ? `Yo ${first}, ` : 'Yo, '
  const did = s.items.filter(i => i.state === 'met' && i.kind !== 'max' && i.have != null).slice(0, 2)
    .map(i => (i.kind === 'share' ? `${i.have}% ${{ workouts: 'of your workouts done', protein: 'of days on protein' }[i.key]}` : `${i.have} ${{ checkins: 'check-ins on time', food: 'days of food logged', lifts: 'main lifts up', film: 'form checks in', bullet: 'Bulletproof sessions', shows: 'show weekends planned', calls: 'group calls' }[i.key]}`))
  const proof = did.length ? ` ${did.join(', ')}.` : ''
  const next = PHASES[s.phase.n]
  return next
    ? `${hi}you earned ${s.phase.name} 🔥${proof} ${next.name} is next: ${next.focus.charAt(0).toLowerCase() + next.focus.slice(1)} Send me a new match clip so we can put it next to your first one.`
    : `${hi}you finished the whole thing. Dark Match to Main Event, all four phases 🔥${proof} Send me a new match clip and let's put it next to day one. I'll hit you up about what's next.`
}
