// @vitest-environment jsdom
// Update 220: phase checkpoints. The scoring has to be fair: these are the rules
// clients are held to.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { RULES, score, owedCheckins, quietRuns, liftProgress, isMainLift, isBulletproof, nextMonday, windowOf, offDay, loadCheckpointData, progressText, weekText, earnedMessage, sentDate } from '../src/lib/checkpoints'
import { addDays } from '../src/lib/dashboard'
import { runCheckpoints } from '../api/_checkpoints.js'

let sb
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: { from: t => sb.from(t), rpc: (...a) => sb.rpc(...a), storage: { from: () => loose({}) } } }))
const auth = { inboxId: 'coach', profile: null }
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../src/lib/push', () => ({ notifyEvent: vi.fn() }))
import CoachCheckpoints from '../src/pages/coach/CoachCheckpoints'
import PhaseCard from '../src/pages/client/PhaseCard'
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const S = '2026-12-28', D = n => addDays(S, n)      // a Monday; D(0)..D(41) = the six weeks
const client = { id: 'c', role: 'client', full_name: 'Kenny Garcia', status: 'active', plan: 'coaching', checkin_day: 0, checkin_frequency: 'weekly', protein_g: 200 }
const days = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => D(a + i))
const facts = o => ({ schedule: null, moves: [], logs: [], food: {}, trained: new Set(), active: new Set(), film: [], shows: [], checkins: [], bullet: new Set(), hasBullet: true, ...o })
const row = o => ({ id: 'r', client_id: 'c', phase: 1, started_on: S, status: 'active', off_days: [], marks: {}, passed: [], retries: 0, retry_from: null, ...o })
const item = (s, k) => s.items.find(i => i.key === k)
const how = (c, sent, today = D(60), ds = days(0, 41)) => owedCheckins({ ...client, ...c }, sent.map(x => (typeof x === 'number' ? { date: D(x), blank: false } : x)), ds, today).map(o => o.how)

test('the rules are the ones agreed', () => {
  expect(Object.values(RULES).map(rs => rs.map(r => [r.key, r.need]))).toEqual([
    [['checkins', 5], ['workouts', 80], ['quiet', 0]], [['food', 36], ['protein', 80], ['shows', 2]],
    [['lifts', 3], ['workouts', 90], ['film', 15], ['bullet', 10]], [['checkins', 6], ['workouts', 90], ['food', 36], ['calls', 4], ['nudges', 1]]])
})

test('check-ins: on time, late, blank, missed, still to come', () => {
  expect(how({}, [-7, 0, 7, 14, 21, 28, 35])).toEqual(Array(6).fill('ok'))
  expect(how({}, [-7, 0, 8, 14, 21, 28, 35])).toEqual(['ok', 'late', 'ok', 'ok', 'ok', 'ok'])       // a day late, then back on schedule
  expect(how({}, [-7, 0, 14, 21, 28, 35])).toEqual(['ok', 'missed', 'ok', 'ok', 'ok', 'ok'])        // a skipped week costs one, not two
  expect(how({}, [-7, 0, { date: D(7), blank: true }, 14], D(15))).toEqual(['ok', 'blank', 'ok', 'pending', 'pending', 'pending'])
  expect(how({}, [])).toEqual(Array(6).fill('missed'))
  expect(how({}, [], D(0))).toEqual(Array(6).fill('pending'))                                       // due today isn't late yet
  expect(how({ checkin_frequency: 'biweekly' }, [-14, 0, 14, 28])).toEqual(['ok', 'ok', 'ok'])
  expect(how({ checkin_day: null }, [-3, 4, 11, 18, 25, 32, 39])).toEqual(Array(6).fill('ok'))      // no day set: Fridays
  expect(sentDate('2026-12-29T06:30:00Z')).toBe('2026-12-28')                                       // 10:30pm in LA on the due day
})

test('check-ins needed scale to what they owe', () => {
  const s = (freq, sent, phase = 1) => item(score(row({ phase }), { ...client, checkin_frequency: freq }, facts({ checkins: sent.map(n => ({ date: D(n) })) }), D(43)), 'checkins')
  expect(s('weekly', [-7, 0, 7, 14, 21, 28])).toMatchObject({ have: 5, need: 5, of: 6, met: true })
  expect(s('weekly', [-7, 0, 7, 14, 21])).toMatchObject({ have: 4, met: false })
  expect(s('weekly', [-7, 0, 7, 14, 21, 28], 4)).toMatchObject({ need: 6, met: false })
  expect(s('biweekly', [-14, 0, 14, 28])).toMatchObject({ have: 3, need: 3, of: 3, met: true })
})

test('going quiet: 3 days, unless they messaged or it was a pause', () => {
  expect(quietRuns(days(0, 6), new Set([D(0), D(3), D(6)]))).toEqual([])
  expect(quietRuns(days(0, 6), new Set([D(0), D(4)]))).toEqual([{ from: D(1), to: D(3), days: 3 }])
  expect(quietRuns([D(0), D(1), D(9), D(10)], new Set())).toEqual([])                              // a pause in between breaks it
  const s = score(row(), client, facts({ active: new Set([D(0)]) }), D(3))
  expect(item(s, 'quiet')).toMatchObject({ have: 0, met: true })                                    // today isn't over
})

test('food and protein', () => {
  const food = Object.fromEntries(days(0, 35).map((d, i) => [d, i < 29 ? 190 : 100]))
  const s = score(row({ phase: 2 }), client, facts({ food }), D(42))
  expect(item(s, 'food')).toMatchObject({ have: 36, met: true }); expect(item(s, 'protein')).toMatchObject({ have: 81, met: true })   // 190 of 200 is close enough
  expect(item(score(row({ phase: 2 }), { ...client, protein_g: 0 }, facts({ food }), D(42)), 'protein')).toMatchObject({ have: null, met: false })
})

test('lifts: main ones, real improvement', () => {
  const L = (name, d, w, r) => ({ exercise_name: name, logged_date: D(d), weight: w, reps: r })
  const up = logs => liftProgress(logs).filter(l => l.up).map(l => l.name)
  expect(up([L('Back Squat', 0, 300, 5), L('Back Squat', 7, 300, 7), L('Bench Press', 0, 200, 5), L('Bench Press', 30, 200, 5), L('Weighted Pull-Up', 0, 0, 8), L('Weighted Pull-Up', 30, 0, 10), L('Cable Curl', 0, 30, 10), L('Cable Curl', 30, 60, 10)])).toEqual(['Back Squat', 'Weighted Pull-Up'])
  expect(up([L('RDL', 0, 300, 5)])).toEqual([]); expect(up([L('RDL', 0, 225, 8), L('RDL', 7, 275, 8), L('RDL', 14, 225, 5), L('RDL', 21, 225, 5)])).toEqual([])   // slid back down
  expect(['Leg Press', 'Trap Bar Deadlift', 'DB Row', 'Lat Pulldown', 'Romanian Deadlift'].every(isMainLift)).toBe(true)
  expect(['Triceps Pressdown', 'Calf Press', 'Pallof Press', 'Box Jump', 'Leg Curl', 'Face Pull'].some(isMainLift)).toBe(false)
  expect(['Bulletproof', 'BULLET PROOF A', 'Bullet-proof'].every(isBulletproof)).toBe(true)
})

test('pauses move the end back and never count', () => {
  const r = row({ off_days: days(7, 13) })
  const w = windowOf(r, offDay(r, client, null), D(45)); expect(w).toMatchObject({ end: D(48), over: false }); expect(w.days).toHaveLength(42)
  const prog = { week_mode: 'auto', pauses: [{ from: D(7), to: D(14) }] }
  expect(windowOf(row(), offDay(row(), client, prog), D(45)).end).toBe(D(48))
  const on = { ...client, status: 'paused', status_changed_at: D(10) + 'T15:00:00Z' }
  expect(windowOf(row(), offDay(row(), on, null), D(60))).toMatchObject({ end: null, over: false, day: 10 })
})

test('two more weeks: only what was missed, scaled, and earned stays earned', () => {
  const r = row({ phase: 3, passed: ['lifts', 'workouts'], retries: 1, retry_from: D(43) })
  const s = score(r, client, facts({ film: [44, 45, 46, 50, 51].map(D), bullet: new Set([D(3), D(44), D(47)]) }), D(52))
  expect(s.win).toMatchObject({ end: D(56), retry: true, over: false }); expect(weekText(s)).toBe('Extra week 2 of 2')
  expect(item(s, 'lifts')).toMatchObject({ met: true, state: 'kept' })
  expect(item(s, 'film')).toMatchObject({ have: 5, need: 5, met: true }); expect(item(s, 'bullet')).toMatchObject({ have: 2, need: 3, met: false })   // old ones don't carry in
  const shows = score(row({ phase: 2, passed: ['food'], retries: 1, retry_from: D(43), marks: { shows: { n: 2 } } }), client, facts({}), D(44))
  expect(item(shows, 'shows')).toMatchObject({ have: 2, need: 2, met: true })                       // show weekends add up
})

test('coach marks, and ready only when time is up and everything is met', () => {
  const all = { quiet: { state: 'pass' }, checkins: { state: 'pass' }, workouts: { state: 'na' } }
  expect(score(row({ marks: all }), client, facts({}), D(20))).toMatchObject({ met: 3, ready: false })
  const s = score(row({ marks: all }), client, facts({}), D(42)); expect(s.ready).toBe(true); expect(weekText(s)).toBe('6 weeks are up'); expect(progressText(item(s, 'workouts'))).toBe('Doesn’t apply')
  expect(weekText(score(row(), client, facts({}), D(-3)))).toBe('Starts Dec 28')
  expect(score(row({ phase: 4, marks: { nudges: { n: 2 }, calls: { n: 4 } } }), client, facts({}), D(10)).items.filter(i => i.hand).map(i => i.met)).toEqual([true, false])
  expect(nextMonday(S)).toBe(S); expect(nextMonday(D(1))).toBe(D(7))
  expect(earnedMessage(s, 'Kenny Garcia')).toContain('Yo Kenny, you earned The Lock-Up'); expect(earnedMessage(score(row({ phase: 4 }), client, facts({}), D(42)), '')).toContain('all four phases')
})

const base = (extra = {}) => ({
  profiles: [{ id: 'coach', role: 'coach', full_name: 'Anthony' }, client],
  program_assignments: [{ id: 'a', client_id: 'c', program_id: 'p', week_mode: 'auto', start_date: S }],
  program_blocks: [{ id: 'b', program_id: 'p', weeks: 6, position: 0 }],
  program_days: [[1, 'Upper'], [3, 'Lower'], [6, 'Bulletproof']].map(([n, l]) => ({ id: 'd' + n, block_id: 'b', day_number: n, day_label: l, position: 0, track: 'exercise' })),
  program_exercises: [1, 3, 6].map(n => ({ id: 'x' + n, day_id: 'd' + n, name: 'Back Squat' })),
  client_checkpoints: [], coach_tasks: [], messages: [], ...extra,
})
const log = (n, x) => ({ id: `w${n}${x}`, client_id: 'c', exercise_id: x, exercise_name: 'Back Squat', weight: 100, reps: 5, logged_date: D(n), logged_at: D(n) + 'T17:00:00Z', session_track: 'exercise' })

test('from the database: workouts on another day count, Bulletproof is recognised, other people are not mixed in', async () => {
  const s = makeSb(base({ workout_logs: [log(0, 'x1'), log(3, 'x3'), log(5, 'x6'), { ...log(1, 'x1'), id: 'other', client_id: 'zz' }],
    messages: [{ id: 'm', sender_id: 'c', recipient_id: 'coach', created_at: D(8) + 'T17:00:00Z' }], form_checks: [{ id: 'f', client_id: 'c', logged_date: D(0), created_at: D(0) + 'T18:00:00Z' }] }))
  const r = row({ phase: 3 }), d = await loadCheckpointData(s, [{ row: r, client }], D(6)), sc = score(r, client, d.c, D(6))
  expect(item(sc, 'workouts')).toMatchObject({ have: 100, note: '3 of 3 so far' })
  expect(item(sc, 'bullet').have).toBe(1); expect(item(sc, 'film').have).toBe(1); expect(d.c.active.has(D(8))).toBe(true)
})

test('morning job: silent until started, then starts new clients, writes down pauses, one task when time is up', async () => {
  let s = makeSb(base()); expect(await runCheckpoints(s, D(0))).toEqual({ started: 0, paused: 0, tasks: 0 }); expect(s.db.client_checkpoints).toHaveLength(0)
  s = makeSb(base({ client_checkpoints: [row()], profiles: [{ id: 'coach', role: 'coach' }, client, { ...client, id: 'new', full_name: 'New Guy' }, { ...client, id: 'grp', plan: 'group' }, { ...client, id: 'gone', status: 'exited' }, { ...client, id: 'pz', status: 'paused', status_changed_at: D(2) + 'T12:00:00Z' }] }))
  s.db.client_checkpoints.push(row({ id: 'rp', client_id: 'pz' }))
  expect(await runCheckpoints(s, D(4))).toEqual({ started: 1, paused: 1, tasks: 0 })
  expect(s.db.client_checkpoints.find(r => r.client_id === 'new')).toMatchObject({ phase: 1, started_on: D(7) })
  expect(s.db.client_checkpoints.find(r => r.id === 'rp').off_days).toEqual([D(2), D(3), D(4)])
  expect((await runCheckpoints(s, D(42))).tasks).toBe(1); expect(s.db.coach_tasks[0].title).toContain('Kenny Garcia finished The Lock-Up')
  expect((await runCheckpoints(s, D(43))).tasks).toBe(0)
})

// ---------- screens ----------
const tick = () => act(async () => { await new Promise(r => setTimeout(r, 25)) })
const btn = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(t))
const click = async (el, t) => { expect(btn(el, t), t).toBeTruthy(); await act(async () => btn(el, t).click()); await tick() }
async function mount(node) { const el = document.createElement('div'); document.body.appendChild(el); await act(async () => { createRoot(el).render(<MemoryRouter>{node}</MemoryRouter>) }); for (let i = 0; i < 4; i++) await tick(); return el }
const today = () => { const d = new Date(); return addDays(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, 0) }
beforeEach(() => { document.body.innerHTML = ''; window.confirm = () => true })

test('coach: start everyone, count by hand, earn it, message goes out', async () => {
  const db = base({ profiles: [{ id: 'coach', role: 'coach' }, client, { ...client, id: 'g', full_name: 'Group Guy', plan: 'group' }] }); sb = makeSb(db)
  const rpc = vi.fn(async () => ({ error: null })); sb.rpc = rpc
  let el = await mount(<CoachCheckpoints />)
  expect(el.textContent).not.toContain('Group Guy')
  await click(el, 'Start Kenny Garcia in The Lock-Up'); expect(sb.db.client_checkpoints[0]).toMatchObject({ client_id: 'c', phase: 1 })
  Object.assign(sb.db.client_checkpoints[0], { phase: 4, started_on: addDays(today(), -50), marks: {}, passed: ['checkins', 'workouts', 'food'], off_days: [], retries: 0, status: 'active' })
  document.body.innerHTML = ''; el = await mount(<CoachCheckpoints />)
  expect(el.textContent).toContain('1 waiting on you')
  await act(async () => el.querySelector('[data-client] > button').click())
  for (let i = 0; i < 4; i++) await act(async () => el.querySelector('[aria-label^="One more: Group calls"]').click())
  await tick(); expect(sb.db.client_checkpoints[0].marks.calls.n).toBe(4); expect(el.textContent).toContain('5 of 5')
  await click(el, 'Earned it'); await click(el, 'Finish the roadmap')
  expect(rpc.mock.calls[0][0]).toBe('checkpoint_earn'); expect(sb.db.messages[0]).toMatchObject({ sender_id: 'coach', recipient_id: 'c' }); expect(sb.db.coach_tasks[0].title).toContain('renewal')
})

test('coach: two more weeks keeps what was earned', async () => {
  sb = makeSb(base({ client_checkpoints: [row({ phase: 4, started_on: addDays(today(), -50), passed: ['checkins', 'workouts', 'food'], marks: { calls: { n: 2 } } })] }))
  const el = await mount(<CoachCheckpoints />); await act(async () => el.querySelector('[data-client] > button').click()); await click(el, '2 more weeks')
  expect(sb.db.client_checkpoints[0]).toMatchObject({ retries: 1, retry_from: today(), passed: ['checkins', 'workouts', 'food', 'nudges'], marks: {} })
})

test('client: sees their phase; nothing before it starts or for group members', async () => {
  sb = makeSb(base({ client_checkpoints: [row({ started_on: addDays(today(), -3) })] }))
  expect((await mount(<PhaseCard profile={client} />)).textContent).toContain('to earn The Heat')
  expect((await mount(<PhaseCard profile={client} compact />)).textContent).toContain('Week 1 of 6')
  expect((await mount(<PhaseCard profile={{ ...client, plan: 'group' }} />)).textContent).toBe('')
  sb = makeSb(base()); expect((await mount(<PhaseCard profile={client} />)).textContent).toBe('')
})
