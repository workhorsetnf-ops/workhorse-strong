// Update 229: Uprising rolls on every 6 weeks by itself, and HQ hears about cancellations.
import { test, expect } from 'vitest'
import { runGroupCycles } from '../api/_group-cycles.js'
import handler, { monthlyMembers } from '../api/hq-members.js'
import { cancelsAtPeriodEnd } from '../api/stripe-webhook.js'
import { resolveAssignment } from '../src/lib/weeks.js'
import { makeSb, res } from './helpers/fakeSupabase.js'

const START = '2026-11-30' // a Monday; 6 weeks run out Sunday Jan 10
const db = () => ({
  tracks: [{ id: 't', group_offer: true, program_id: 'p4', program_3day_id: 'p3' }],
  programs: [{ id: 'p4', name: 'Main Event Build', weeks: 6 }, { id: 'p3', name: 'MEB 3-day', weeks: 6 }, { id: 'own', name: '1:1 plan', weeks: 6 }],
  program_blocks: [
    { id: 'w1', program_id: 'p4', name: 'Wave 1 · Derivatives', weeks: 3, position: 0 }, { id: 'w2', program_id: 'p4', name: 'Wave 2 · Top Set', weeks: 3, position: 1 },
    { id: 'x1', program_id: 'p3', name: 'Wave 1', weeks: 3, position: 0 }, { id: 'o1', program_id: 'own', name: 'Block 1', weeks: 6, position: 0 },
  ],
  program_days: [
    { id: 'd1', program_id: 'p4', block_id: 'w1', day_label: 'Upper', day_number: 1 }, { id: 'd2', program_id: 'p4', block_id: 'w2', day_label: 'Upper', day_number: 1, rotation_id: 'r1' },
    { id: 'solo', program_id: 'p4', block_id: 'w2', client_id: 'u1', on_date: '2027-01-02', day_label: 'Extra', day_number: 6 },
  ],
  program_rotations: [{ id: 'r1', block_id: 'w2', name: 'A', position: 0 }],
  program_exercises: [
    { id: 'e1', day_id: 'd1', name: 'Pause Squat', progression_type: 'rpe', week_targets: [{ sets: 3, reps: '8', target: '7' }] },
    { id: 'e2', day_id: 'd2', name: 'Back Squat', notes: 'brace', progression_type: 'rpe', week_targets: [{ sets: 3, reps: '3-5', target: '8', setRows: [{ reps: '3-5', target: '8' }] }] },
  ],
  profiles: [{ id: 'u1', plan: 'group', status: 'active', group_status: 'active' }, { id: 'u2', plan: 'group', status: 'active', group_status: 'active' }, { id: 'gone', plan: 'group', status: 'active', group_status: 'canceled' }, { id: 'c1', plan: 'coaching', status: 'active' }],
  program_assignments: [
    { id: 'a1', client_id: 'u1', program_id: 'p4', week_mode: 'auto', start_date: START, current_week: 1, current_block_id: 'w1' },
    { id: 'a2', client_id: 'u2', program_id: 'p4', week_mode: 'auto', start_date: '2026-12-21', current_week: 1, current_block_id: 'w1' },
    { id: 'a3', client_id: 'gone', program_id: 'p3', week_mode: 'auto', start_date: START }, { id: 'a4', client_id: 'c1', program_id: 'own', week_mode: 'auto', start_date: START },
  ],
})
const mine = sb => sb.db.program_blocks.filter(b => b.program_id === 'p4').sort((a, b) => a.position - b.position)
const at = (sb, d) => { const r = resolveAssignment(sb.db.program_assignments[0], mine(sb), d); return [r.block.name, r.weekInBlock, r.source] }

test('the problem: with no next block, week 7 falls back to week 1', () => {
  expect(at(makeSb(db()), '2027-01-11')).toEqual(['Wave 1 · Derivatives', 1, 'manual-fallback'])
})
test('nothing is added until 2 weeks out, then the whole cycle is, once', async () => {
  const sb = makeSb(db()), sent = []
  const run = d => runGroupCycles(sb, d, { notify: async m => sent.push(m) })
  expect((await run('2026-12-26')).built).toEqual([])
  expect((await run('2026-12-27')).built).toEqual([{ program: 'Main Event Build', cycle: 2, daysLeft: 14 }])
  expect((await run('2026-12-27')).built).toEqual([]); expect((await run('2027-01-10')).built).toEqual([])
  expect(mine(sb).map(b => [b.name, b.weeks])).toEqual([['Wave 1 · Derivatives', 3], ['Wave 2 · Top Set', 3], ['Cycle 2 · Wave 1 · Derivatives', 3], ['Cycle 2 · Wave 2 · Top Set', 3]])
  expect(sb.db.programs.map(p => p.weeks)).toEqual([12, 6, 6]); expect(sent).toHaveLength(1)
  // exact copy, new ids, one member's extra session not copied
  const b4 = mine(sb)[3], days = sb.db.program_days.filter(d => d.block_id === b4.id); expect(days).toHaveLength(1)
  expect(sb.db.program_rotations.find(r => r.id === days[0].rotation_id).block_id).toBe(b4.id)
  const ex = sb.db.program_exercises.find(e => e.day_id === days[0].id), { id, day_id, ...copy } = ex, { id: i0, day_id: d0, ...orig } = sb.db.program_exercises[1]
  expect(copy).toEqual(orig); expect(id).not.toBe(i0)
  // members roll by themselves
  expect(at(sb, '2027-01-10')).toEqual(['Wave 2 · Top Set', 3, 'auto']); expect(at(sb, '2027-01-11')).toEqual(['Cycle 2 · Wave 1 · Derivatives', 1, 'auto'])
})
test('keeps going, cycle after cycle, for a year', async () => {
  const sb = makeSb(db()); const d = new Date(2026, 11, 26)
  for (let i = 0; i < 365; i++) {
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    await runGroupCycles(sb, day); expect(at(sb, day)[2]).toBe('auto'); d.setDate(d.getDate() + 1)
  }
  expect(mine(sb).at(-1).name).toMatch(/^Cycle 1\d · Wave 2 · Top Set$/)
})
test('a block he adds himself is respected; an empty one is flagged, not copied', async () => {
  const own = db(); own.program_blocks.push({ id: 'n', program_id: 'p4', name: 'New', weeks: 6, position: 2 })
  expect((await runGroupCycles(makeSb(own), '2027-01-01')).built).toEqual([])
  const sent = [], sb = makeSb(own), r = await runGroupCycles(sb, '2027-02-15', { notify: async m => sent.push(m) })
  expect(r.failed[0].error).toMatch(/empty block/); expect(sent[0].title).toMatch(/needs its next 6 weeks/); expect(mine(sb)).toHaveLength(3)
})
test('a failure half way leaves nothing behind', async () => {
  const sb = makeSb(db()), bad = { ...sb, from: t => { const q = sb.from(t); return t === 'program_exercises' ? new Proxy(q, { get: (o, k) => (k === 'insert' ? async () => ({ error: { message: 'boom' } }) : o[k]) }) : q } }
  expect((await runGroupCycles(bad, '2027-01-01')).failed[0].error).toBe('boom'); expect(mine(sb)).toHaveLength(2)
})
test('HQ gets monthly members only, with the secret', async () => {
  const sb = makeSb({ profiles: [
    { id: '1', plan: 'group', email: 'A@x.com', full_name: 'A', group_status: 'active', group_cancel_at_period_end: true, group_period_end: '2027-01-04T12:00:00Z' },
    { id: '2', plan: 'group', group_tier: 'w90', email: 'b@x.com', group_status: 'canceled' }, { id: '3', plan: 'group', email: 'c@x.com', group_status: 'pending' }, { id: '4', plan: 'coaching', email: 'd@x.com', group_status: 'canceled' }] })
  const m = await monthlyMembers(sb); expect(m).toHaveLength(1); expect(m[0]).toMatchObject({ email: 'a@x.com', status: 'active', cancelling: true })
  process.env.HQ_SHARED_SECRET = 'x'.repeat(32); const r = res(); await handler({ method: 'POST', headers: { 'x-hq-secret': 'no' } }, r); expect(r.code).toBe(401)
})
test('both ways Stripe says "cancels at the end of the period"', () => {
  expect(cancelsAtPeriodEnd({ cancel_at_period_end: true })).toBe(true)
  expect(cancelsAtPeriodEnd({ cancel_at: 1000, items: { data: [{ current_period_end: 1000 }] } })).toBe(true)
  expect(cancelsAtPeriodEnd({ cancel_at: 9e6, current_period_end: 1000 })).toBe(false); expect(cancelsAtPeriodEnd({ current_period_end: 1000 })).toBe(false)
})
