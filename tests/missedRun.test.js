// Update 204: "Missed workouts Nx in a row" and coach rest days.
import { test, expect } from 'vitest'
import { missedInARow } from '../src/lib/coachRoster'
import { withMoves, skippedOn } from '../src/lib/conditioning'

const T = '2026-12-02' // Wednesday
const counts = { '2026-11-30': 1, '2026-11-28': 1, '2026-11-26': 1, '2026-11-24': 1 }

test('counts scheduled misses back from yesterday, skipping rest days', () => {
  expect(missedInARow(counts, new Set(['2026-11-24']), T)).toBe(3)
  expect(missedInARow(counts, new Set(['2026-11-28']), T)).toBe(1)
})
test('any training day ends the run, even an unscheduled one; training today clears it', () => {
  expect(missedInARow(counts, new Set(['2026-11-27']), T)).toBe(2)
  expect(missedInARow(counts, new Set([T]), T)).toBe(0)
})
test('nothing before their compliance start counts', () => {
  expect(missedInARow(counts, new Set(), T, '2026-11-27')).toBe(2)
})
test('a rest day removes the session and does not move it anywhere', () => {
  const upper = { id: 'd3', day_label: 'Upper' }
  const moves = [{ day_id: 'd3', from_date: T, to_date: T, skipped: true }]
  expect(withMoves(T, [upper], () => [upper], moves)).toEqual([])
  expect(skippedOn(T, [upper], moves)).toEqual([upper])
  expect(withMoves(T, [upper], () => [upper], [])).toEqual([upper])
})
