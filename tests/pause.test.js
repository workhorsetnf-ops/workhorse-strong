// Update 197: Auto by default, and Pause.
import { test, expect } from 'vitest'
import { resolveAssignment, isPausedOn, pausedWeeksBefore } from '../src/lib/weeks'
import { scheduledSessions } from '../src/lib/conditioning'
import { programEnd } from '../src/lib/programEnd'
import { expectedSessions } from '../src/lib/adherence'

const blocks = [{ id: 'b1', name: 'Block 1', weeks: 4, position: 0 }, { id: 'b2', name: 'Block 2', weeks: 4, position: 1 }]
const days = { b1: [1, 3, 5].map(n => ({ id: 'd' + n, block_id: 'b1', day_number: n, day_label: 'B1 D' + n, position: n })),
  b2: [1, 3, 5].map(n => ({ id: 'e' + n, block_id: 'b2', day_number: n, day_label: 'B2 D' + n, position: n })) }
const base = { week_mode: 'auto', start_date: '2026-11-02', current_block_id: 'b1', current_week: 1 }   // Mon Nov 2 = week 1
const sched = a => ({ assignment: a, blocks, daysByBlock: days, rotationsByBlock: {}, oneOffs: [] })

test('no pauses: plain auto counting', () => {
  expect(resolveAssignment(base, blocks, '2026-11-18')).toMatchObject({ weekInBlock: 3, source: 'auto' })
  expect(pausedWeeksBefore(base, '2026-12-31')).toBe(0)
})

test('while paused: no sessions, the week holds where they paused', () => {
  const a = { ...base, week_mode: 'paused', paused_at: '2026-11-18' }   // paused Wed of week 3
  expect(isPausedOn(a, '2026-11-17')).toBe(false)
  expect(isPausedOn(a, '2026-11-18')).toBe(true)
  expect(scheduledSessions('2026-11-16', sched(a)).map(s => s.day_label)).toEqual(['B1 D1'])   // before the pause: normal
  expect(scheduledSessions('2026-11-20', sched(a))).toEqual([])
  expect(scheduledSessions('2026-12-09', sched(a))).toEqual([])
  const r = resolveAssignment(a, blocks, '2026-12-09')
  expect(r).toMatchObject({ paused: true, block: { id: 'b1' }, weekInBlock: 3 })
  expect(programEnd(a, blocks, '2026-12-09')).toBeNull()            // no "ending soon" while on hold
})

test('after resuming: pause stays in history, they pick up on the week they left', () => {
  // paused Wed Nov 18 (week 3), resumed Wed Dec 2: two Mondays skipped
  const a = { ...base, pauses: [{ from: '2026-11-18', to: '2026-12-02' }] }
  expect(pausedWeeksBefore(a, '2026-12-02')).toBe(2)
  expect(resolveAssignment(a, blocks, '2026-12-02')).toMatchObject({ block: { id: 'b1' }, weekInBlock: 3, source: 'auto' })
  expect(resolveAssignment(a, blocks, '2026-12-07')).toMatchObject({ block: { id: 'b1' }, weekInBlock: 4 })
  expect(resolveAssignment(a, blocks, '2026-12-14')).toMatchObject({ block: { id: 'b2' }, weekInBlock: 1 })
  // days during the old pause still have nothing on them (never "missed")
  expect(scheduledSessions('2026-11-23', sched(a))).toEqual([])
  expect(scheduledSessions('2026-12-04', sched(a)).map(s => s.day_label)).toEqual(['B1 D5'])
  // the program ends two weeks later than it would have
  expect(programEnd(a, blocks, '2026-12-01').endDate).toBe('2027-01-10')
  expect(programEnd(base, blocks, '2026-12-01').endDate).toBe('2026-12-27')
})

test('scorecard: paused weeks expect nothing, and the count skips them', () => {
  const a = { ...base, pauses: [{ from: '2026-11-23', to: '2026-11-30' }] }
  expect(expectedSessions(sched(a), '2026-11-23')).toBeNull()
  expect(expectedSessions(sched(a), '2026-11-30')).toBe(3)
})

test('manual stays manual', () => {
  expect(resolveAssignment({ ...base, week_mode: 'manual', current_block_id: 'b2', current_week: 2 }, blocks, '2026-11-18')).toMatchObject({ block: { id: 'b2' }, weekInBlock: 2, source: 'manual' })
})
