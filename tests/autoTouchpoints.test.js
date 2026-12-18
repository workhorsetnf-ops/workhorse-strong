// Update 211: check-in-day reminders and adherence-based touchpoints for 1:1
// clients (never group members), on top of the Update 209 auto messages.
import { test, expect, vi } from 'vitest'
import { makeSb } from './helpers/fakeSupabase.js'
import { addDays } from '../src/lib/dashboard.js'
import { decideClient, touchpointEvery, DEFAULT_TEMPLATES, TRIGGERS } from '../src/lib/autoMessages.js'
import { loadLastWeekScores } from '../src/lib/weekScore.js'
import { runAutoMessages } from '../api/auto-messages.js'

const T = '2026-12-09'   // a Wednesday; last completed week is Mon 30 Nov - Sun 6 Dec

test('touchpoint cadence follows last week\'s Scorecard', () => {
  expect(touchpointEvery(100)).toBe(7)
  expect(touchpointEvery(75)).toBe(7)
  expect(touchpointEvery(74)).toBe(3)
  expect(touchpointEvery(50)).toBe(3)
  expect(touchpointEvery(49)).toBe(2)
  expect(touchpointEvery(0)).toBe(2)
  expect(touchpointEvery(null)).toBe(3)            // no score yet
  expect(DEFAULT_TEMPLATES.filter(t => TRIGGERS[t.trigger].kind === 'touch').every(t => t.body.includes('{name}'))).toBe(true)
})

const fact = (over = {}) => ({
  client: { id: 'c', full_name: 'Kenny Garcia', plan: 'coaching' }, paused: false, coachMessaged: false, wins: {}, reminder: null,
  touch: { score: 80, every: 7, lastCoach: null },
  triggers: { checkin: { active: false }, missed: { active: false }, lifestyle: { active: false } }, ...over,
})
const sent = (trigger, daysAgo, extra = {}) => ({ trigger, rung: 1, sent_on: addDays(T, -daysAgo), ...extra })

test('touchpoint: due after N quiet days; any message (auto or yours) resets the gap', () => {
  expect(decideClient(fact(), [], { today: T }).message.trigger).toBe('touchpoint')                 // never contacted
  expect(decideClient(fact(), [sent('touchpoint', 6)], { today: T }).message).toBe(null)
  expect(decideClient(fact(), [sent('touchpoint', 7)], { today: T }).message.trigger).toBe('touchpoint')
  expect(decideClient(fact(), [sent('touchpoint', 9), sent('missed', 2)], { today: T }).message).toBe(null)   // a nudge counts as contact
  expect(decideClient(fact({ touch: { score: 80, every: 7, lastCoach: addDays(T, -3) } }), [], { today: T }).message).toBe(null)
  const low = fact({ touch: { score: 30, every: 2, lastCoach: null } })
  expect(decideClient(low, [sent('touchpoint', 1)], { today: T }).message).toBe(null)
  expect(decideClient(low, [sent('touchpoint', 2)], { today: T }).message.body).toContain('Kenny')
  expect(decideClient(fact(), [], { today: T, enabled: { touchpoint: false } }).message).toBe(null)
  // a rung-3 "reach out yourself" task counts as contact (the coach is on it)
  expect(decideClient(fact(), [{ trigger: 'missed', rung: 3, sent_on: addDays(T, -1) }, sent('missed', 9)], { today: T }).message).toBe(null)
  expect(decideClient(fact(), [{ trigger: 'missed', rung: 3, sent_on: addDays(T, -7) }], { today: T }).message.trigger).toBe('touchpoint')
})

test('low adherence keeps getting touchpoints after the ladder runs out', () => {
  const slipping = fact({
    touch: { score: 20, every: 2, lastCoach: null },
    triggers: { checkin: { active: false }, missed: { active: false }, lifestyle: { active: true, days: 9, episodeStart: addDays(T, -10) } },
  })
  const ladderDone = [sent('lifestyle', 8), { trigger: 'lifestyle', rung: 2, sent_on: addDays(T, -6) }, { trigger: 'lifestyle', rung: 3, sent_on: addDays(T, -4) }]
  expect(decideClient(slipping, ladderDone, { today: T }).message.trigger).toBe('touchpoint')
  // ...but not on the day the "reach out yourself" task lands
  const taskDay = [sent('lifestyle', 4), { trigger: 'lifestyle', rung: 2, sent_on: addDays(T, -2) }]
  const d = decideClient(slipping, taskDay, { today: T })
  expect(d.task).toBeTruthy()
  expect(d.message).toBe(null)
})

test('check-in reminder: first priority, once per due date, never to group members', () => {
  const day = fact({ reminder: { ref: `checkin:${T}` },
    triggers: { checkin: { active: false }, missed: { active: true, days: 3, episodeStart: addDays(T, -5) }, lifestyle: { active: false } } })
  const d = decideClient(day, [], { today: T })
  expect(d.message).toMatchObject({ trigger: 'checkin_reminder', ref: `checkin:${T}` })
  expect(d.message.body).toContain('Kenny')
  expect(decideClient(day, [], { today: T, enabled: { checkin_reminder: false } }).message.trigger).toBe('missed')
  expect(decideClient(day, [{ trigger: 'checkin_reminder', ref: `checkin:${T}`, rung: 1, sent_on: addDays(T, -1) }], { today: T }).message.trigger).toBe('missed')

  const grp = { client: { id: 'g', full_name: 'Gia Group', plan: 'group' } }
  expect(decideClient(fact({ ...grp, reminder: { ref: `checkin:${T}` } }), [], { today: T }).message).toBe(null)
  expect(decideClient(fact({ ...grp }), [], { today: T }).message).toBe(null)
  // existing guardrails still apply
  expect(decideClient(fact({ reminder: { ref: 'x' }, coachMessaged: true }), [], { today: T }).message).toBe(null)
  expect(decideClient(fact({ reminder: { ref: 'x' }, paused: true }), [], { today: T }).message).toBe(null)
})

test('shout-outs still beat a touchpoint', () => {
  const win = fact({ wins: { streak: { streak: 7, ref: 'streak:x:7' } } })
  expect(decideClient(win, [], { today: T }).message.trigger).toBe('streak')
})

// ---------- end to end ----------
const range = (from, to) => { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out }

function world() {
  const start = addDays(T, -30)
  const cl = (id, name, extra = {}) => ({ id, role: 'client', full_name: name, status: 'active', plan: 'coaching', compliance_start: start, start_date: start, ...extra })
  // every client logs weight, sleep and recovery every day so nobody is "slipping"
  const logDays = range(addDays(T, -20), addDays(T, 5))
  const ids = ['hi', 'rem', 'nod', 'grp', 'lo']
  const daily = []
  for (const c of ids) for (const d of logDays) {
    if (c === 'lo' && d >= '2026-11-30' && d <= '2026-12-06') continue      // 'lo' skipped last week entirely
    daily.push({ id: `${c}-${d}`, client_id: c, log_date: d, weight: 200, sleep_hours: 7, readiness: 4 })
  }
  const meals = range('2026-11-30', '2026-12-06').map(d => ({ id: 'm' + d, client_id: 'hi', logged_on: d }))
  const ck = (id, client, d) => ({ id, client_id: client, submitted_at: d + 'T15:00:00' })
  return makeSb({
    auto_message_settings: [{ id: 1, enabled: true, triggers: {} }],
    auto_message_templates: [], coach_tasks: [], reminder_prefs: [], push_subscriptions: [],
    auto_message_log: [{ id: 'l1', client_id: 'hi', trigger: 'touchpoint', rung: 1, sent_on: addDays(T, -5) }],
    profiles: [
      { id: 'coach', role: 'coach', full_name: 'Anthony Henry', created_at: '2026-01-01' },
      cl('hi', 'Hank High', { checkin_day: 4, checkin_frequency: 'weekly' }),   // Friday check-ins, on it
      cl('rem', 'Rita Remind', { checkin_day: 2, checkin_frequency: 'weekly' }), // Wednesday = today
      cl('nod', 'Ned NoDay', { checkin_day: null, checkin_frequency: 'weekly' }),
      cl('grp', 'Gia Group', { plan: 'group' }),
      cl('lo', 'Lou Low', { checkin_day: 4, checkin_frequency: 'weekly' }),
    ],
    program_assignments: [], program_blocks: [], program_days: [], program_rotations: [], session_moves: [],
    workout_logs: [], daily_logs: daily, meal_logs: meals, habit_logs: [], client_habits: [],
    checkins: [ck('c1', 'hi', '2026-12-04'), ck('c2', 'rem', '2026-12-02'), ck('c3', 'nod', '2026-12-04'), ck('c4', 'lo', '2026-11-27'), ck('c5', 'lo', '2026-12-04')],
    messages: [],
  })
}

test('last week\'s score is the Scorecard number', async () => {
  const sb = world()
  const scores = await loadLastWeekScores(sb, sb.db.profiles.filter(p => p.role === 'client' && p.plan !== 'group'), T)
  expect(scores.hi).toBe(100)                  // check-in + food every day + sleep + weigh-ins
  expect(scores.lo).toBeLessThan(50)           // nothing logged last week but the check-in
})

test('daily job: reminder on check-in day, Friday fallback, cadence by score, no group members', async () => {
  const sb = world()
  const push = vi.fn(async () => ({ sent: 1 }))
  const at = d => Date.parse(d + 'T16:00:00')
  const to = id => sb.db.messages.filter(m => m.recipient_id === id)
  const logOf = id => sb.db.auto_message_log.filter(r => r.client_id === id).map(r => r.trigger)

  await runAutoMessages(sb, T, at(T), push)                         // Wednesday
  expect(logOf('rem')).toEqual(['checkin_reminder'])                // Wednesday check-in day
  expect(to('rem')[0].body).toContain('Rita')
  expect(logOf('hi')).toEqual(['touchpoint'])                       // 100 last week, touched 5 days ago: not yet
  expect(logOf('lo')).toEqual(['touchpoint'])                       // under 50, never contacted: touchpoint now
  expect(logOf('nod')).toEqual(['touchpoint'])                      // 50-74 -> every 3 days, never contacted
  expect(to('grp').length).toBe(0)                                  // group member: nothing

  await runAutoMessages(sb, T, at(T) + 3600e3, push)               // cron twice: no repeats
  expect(to('rem').length).toBe(1)
  sb.db.checkins.push({ id: 'c6', client_id: 'rem', submitted_at: T + 'T20:00:00' })   // the reminder worked

  const FRI = addDays(T, 2)
  await runAutoMessages(sb, FRI, at(FRI), push)
  expect(logOf('nod')).toEqual(['touchpoint', 'checkin_reminder'])  // no check-in day: reminded Friday
  expect(logOf('hi')).toEqual(['touchpoint', 'checkin_reminder'])   // Friday is his day too
  expect(logOf('lo')).toEqual(['touchpoint', 'checkin_reminder'])
  expect(logOf('rem')).toEqual(['checkin_reminder'])                // 50-74 -> 3 days; only 2 since
  sb.db.checkins.push({ id: 'c7', client_id: 'hi', submitted_at: FRI + 'T18:00:00' })

  const SAT = addDays(T, 3)
  await runAutoMessages(sb, SAT, at(SAT), push)
  expect(logOf('rem')).toEqual(['checkin_reminder', 'touchpoint'])  // 3 quiet days
  expect(logOf('hi')).toEqual(['touchpoint', 'checkin_reminder'])   // reminder yesterday counts as contact
  expect(to('grp').length).toBe(0)
})
