// Update 209: automated client messages — the ladder, the guardrails, wins,
// and the daily job end to end against the in-memory database.
import { test, expect, vi } from 'vitest'
import { makeSb } from './helpers/fakeSupabase.js'
import { addDays } from '../src/lib/dashboard.js'
import { mondayOf } from '../src/lib/weeks.js'
import { nextRung, decideClient, fillTemplate, streakEndingYesterday, responded, DEFAULT_TEMPLATES } from '../src/lib/autoMessages.js'
import { runAutoMessages } from '../api/auto-messages.js'

const T = '2026-12-09'   // a Wednesday

test('ladder: nudge, follow-up 2 days later, then a task, then nothing', () => {
  expect(nextRung([], T)).toBe(1)
  expect(nextRung([{ rung: 1, sent_on: addDays(T, -1) }], T)).toBe(null)
  expect(nextRung([{ rung: 1, sent_on: addDays(T, -2) }], T)).toBe(2)
  expect(nextRung([{ rung: 1, sent_on: addDays(T, -4) }, { rung: 2, sent_on: addDays(T, -2) }], T)).toBe(3)
  expect(nextRung([{ rung: 3, sent_on: addDays(T, -5) }], T)).toBe(null)
})

const fact = (over = {}) => ({
  client: { id: 'c', full_name: 'Kenny Garcia' }, paused: false, coachMessaged: false, wins: {},
  triggers: { checkin: { active: false }, missed: { active: false }, lifestyle: { active: false } }, ...over,
})

test('priority, guardrails and shout-outs', () => {
  const both = fact({ triggers: { checkin: { active: true, days: 2, episodeStart: addDays(T, -3) }, missed: { active: true, days: 3, episodeStart: addDays(T, -5) }, lifestyle: { active: false } } })
  const d = decideClient(both, [], { today: T })
  expect(d.message.trigger).toBe('checkin')                               // check-in beats missed workouts
  expect(d.message.body).toContain('Kenny')
  expect(d.message.body).not.toContain('{')
  expect(decideClient(both, [], { today: T, enabled: { checkin: false } }).message.trigger).toBe('missed')
  expect(decideClient(fact({ ...both, paused: true }), [], { today: T }).message).toBe(null)
  expect(decideClient(fact({ ...both, coachMessaged: true }), [], { today: T }).message).toBe(null)
  expect(decideClient(both, [{ trigger: 'streak', rung: 1, sent_on: T }], { today: T }).message).toBe(null)   // one a day

  // a new episode (they trained since the last nudge) starts the ladder over
  const old = [{ trigger: 'missed', rung: 2, sent_on: addDays(T, -10) }]
  const m = fact({ triggers: { checkin: { active: false }, missed: { active: true, days: 2, episodeStart: addDays(T, -3) }, lifestyle: { active: false } } })
  expect(decideClient(m, old, { today: T }).message.rung).toBe(1)

  // wins only when nothing's due, and once per streak
  const win = fact({ wins: { streak: { streak: 7, ref: 'streak:x:7' } } })
  expect(decideClient(win, [], { today: T }).message.body).toContain('7 days')
  expect(decideClient(win, [{ trigger: 'streak', ref: 'streak:x:7', rung: 1, sent_on: addDays(T, -1) }], { today: T }).message).toBe(null)
  expect(decideClient({ ...win, triggers: m.triggers }, [{ trigger: 'missed', rung: 1, sent_on: addDays(T, -1) }], { today: T }).message).toBe(null)
})

test('your own versions are used and take turns', () => {
  const mine = [{ trigger: 'missed', rung: 1, body: 'A {name}' }, { trigger: 'missed', rung: 1, body: 'B {name}' }]
  const m = fact({ triggers: { checkin: { active: false }, missed: { active: true, days: 2, episodeStart: addDays(T, -3) }, lifestyle: { active: false } } })
  expect(decideClient(m, [], { today: T, templates: mine }).message.body).toBe('A Kenny')
  expect(decideClient(m, [{ trigger: 'missed', rung: 1, sent_on: addDays(T, -20) }], { today: T, templates: mine }).message.body).toBe('B Kenny')
  expect(fillTemplate('{name} {days} {streak}', { name: 'Paul Lass', days: 3, streak: 7 })).toBe('Paul 3 7')
  expect(DEFAULT_TEMPLATES.every(t => t.body.includes('{name}'))).toBe(true)
})

test('streaks and "did it work"', () => {
  const days = new Set([1, 2, 3, 4, 5, 6, 7].map(k => addDays(T, -k)))
  expect(streakEndingYesterday(days, T)).toBe(7)
  expect(streakEndingYesterday(days, T, addDays(T, -3))).toBe(3)
  expect(responded({ sent_on: T }, new Set([addDays(T, 1)]))).toBe(true)
  expect(responded({ sent_on: T }, new Set([addDays(T, 2)]))).toBe(false)
})

test('daily job end to end: sends, pushes, no repeats, escalates, respects off/paused/coach', async () => {
  const days = [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: 'd' + n, block_id: 'b1', program_id: 'p1', day_number: n, day_label: 'Day ' + n, position: 0, track: 'exercise' }))
  const start = addDays(T, -20)
  const cl = (id, name, extra = {}) => ({ id, role: 'client', full_name: name, status: 'active', plan: 'coaching', compliance_start: start, ...extra })
  const sb = makeSb({
    auto_message_settings: [{ id: 1, enabled: false, triggers: {} }],
    auto_message_templates: [], auto_message_log: [], coach_tasks: [], reminder_prefs: [], push_subscriptions: [],
    profiles: [
      { id: 'coach', role: 'coach', full_name: 'Anthony Henry', created_at: '2026-01-01' },
      cl('kenny', 'Kenny Garcia'),
      cl('amber', 'Amber Henry', { status: 'paused' }),
      cl('mo', 'Mo Slip'),
      cl('sam', 'Sam Streak'),
    ],
    program_assignments: ['kenny', 'amber', 'mo'].map(c => ({ id: 'a-' + c, client_id: c, program_id: 'p1', week_mode: 'auto', start_date: addDays(mondayOf(T), -21) })),
    program_blocks: [{ id: 'b1', program_id: 'p1', name: 'B1', weeks: 12, position: 0 }],
    program_days: days, program_rotations: [], session_moves: [],
    workout_logs: [
      { id: 'w1', client_id: 'kenny', logged_date: addDays(T, -4), logged_at: addDays(T, -4) + 'T12:00:00', session_track: 'exercise' },
      { id: 'w2', client_id: 'mo', logged_date: addDays(T, -4), logged_at: addDays(T, -4) + 'T12:00:00', session_track: 'exercise' },
    ],
    daily_logs: [],
    meal_logs: [1, 2, 3, 4, 5, 6, 7].map(k => ({ id: 'm' + k, client_id: 'sam', logged_on: addDays(T, -k) }))
      .concat([1, 2, 3].map(k => ({ id: 'k' + k, client_id: 'kenny', logged_on: addDays(T, -k) }))),
    habit_logs: [], checkins: [],
    messages: [{ id: 'hand', sender_id: 'coach', recipient_id: 'mo', body: 'yo', created_at: new Date(Date.parse(T + 'T09:00:00')).toISOString() }],
  })
  const push = vi.fn(async () => ({ sent: 1 }))
  const now = Date.parse(T + 'T16:00:00')

  expect((await runAutoMessages(sb, T, now, push)).skipped).toBe('turned off')
  expect(sb.db.messages.length).toBe(1)

  sb.db.auto_message_settings[0].enabled = true
  const r1 = await runAutoMessages(sb, T, now, push)
  const to = id => sb.db.messages.filter(m => m.recipient_id === id && m.id !== 'hand')
  expect(to('kenny').length).toBe(1)                                   // missed 3 in a row -> nudge
  expect(to('kenny')[0].sender_id).toBe('coach')
  expect(sb.db.auto_message_log.find(r => r.client_id === 'kenny')).toMatchObject({ trigger: 'missed', rung: 1 })
  expect(to('amber').length).toBe(0)                                   // paused
  expect(to('mo').length).toBe(0)                                      // you messaged him this morning
  expect(to('sam')[0].body).toContain('7')                             // 7-day logging streak
  expect(r1.messages).toBe(2)
  expect(push).toHaveBeenCalledTimes(2)
  expect(push.mock.calls[0][2]).toMatchObject({ title: 'Message from Anthony', url: '/app/messages' })

  await runAutoMessages(sb, T, now + 3600e3, push)                     // cron fires twice: no repeats
  expect(to('kenny').length).toBe(1)
  expect(to('sam').length).toBe(1)

  // still not training: follow-up 2 days later, then a task for the coach
  const T2 = addDays(T, 2), T4 = addDays(T, 4)
  sb.db.meal_logs.push({ id: 'k4', client_id: 'kenny', logged_on: addDays(T2, -1) }, { id: 'k5', client_id: 'kenny', logged_on: addDays(T4, -1) })
  await runAutoMessages(sb, T2, Date.parse(T2 + 'T16:00:00'), push)
  expect(sb.db.auto_message_log.filter(r => r.client_id === 'kenny').map(r => r.rung)).toEqual([1, 2])
  await runAutoMessages(sb, T4, Date.parse(T4 + 'T16:00:00'), push)
  expect(sb.db.coach_tasks.length).toBe(1)
  expect(sb.db.coach_tasks[0]).toMatchObject({ due_date: T4 })
  expect(sb.db.coach_tasks[0].title).toContain('Kenny Garcia')
  expect(to('kenny').length).toBe(2)                                   // rung 3 is never a message
})
