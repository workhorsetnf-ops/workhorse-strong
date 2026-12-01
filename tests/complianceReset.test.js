// Update 205: everything counts from the compliance start (Dec 1 for everyone).
import { test, expect } from 'vitest'
import { dueSince, daysSinceCounted } from '../src/lib/compliance'
import { sessionStreak, dateRange } from '../src/lib/clientRx'
import { exerciseDue } from '../src/lib/coachRoster'

const START = '2026-12-01', TODAY = '2026-12-01'

test('streak stops at the start: a long November streak shows 0 on Dec 1', () => {
  const dates = dateRange(TODAY, 30)
  const counts = Object.fromEntries(dates.map(d => [d, 1]))
  const logged = new Set(dates.filter(d => d < TODAY))          // trained every day in November
  expect(sessionStreak(dates, TODAY, counts, logged)).toBe(29)   // old behaviour
  expect(sessionStreak(dates, TODAY, counts, logged, START)).toBe(0)
  const d3 = dateRange('2026-12-03', 30)
  expect(sessionStreak(d3, '2026-12-03', Object.fromEntries(d3.map(d => [d, 1])), new Set(['2026-11-30', '2026-12-01', '2026-12-02']), START)).toBe(2)
})
test('a November miss is not "exercise due last Tuesday"', () => {
  expect(exerciseDue({ '2026-11-24': 1, '2026-12-03': 1 }, new Set(), TODAY)).toEqual({ date: '2026-11-24', late: true })
  expect(exerciseDue({ '2026-11-24': 1, '2026-12-03': 1 }, new Set(), TODAY, START)).toEqual({ date: '2026-12-03', late: false })
})
test('check-in due dates before the start move to the first check-in day after it', () => {
  expect(dueSince('2026-11-15', START, 6)).toBe('2026-12-06')     // Sunday check-ins
  expect(dueSince('2026-11-15', START, 1)).toBe('2026-12-01')     // Tuesday: today
  expect(dueSince('2026-11-15', START, null)).toBe(START)
  expect(dueSince('2026-12-10', START, 6)).toBe('2026-12-10')     // after the start: untouched
})
test('due flags count days from the later of last activity and the start', () => {
  expect(daysSinceCounted('2026-11-10', START, '2026-12-01')).toBe(0)
  expect(daysSinceCounted('2026-11-10', START, '2026-12-04')).toBe(3)
  expect(daysSinceCounted('2026-12-02', START, '2026-12-04')).toBe(2)
  expect(daysSinceCounted(null, null, '2026-12-04')).toBe(Infinity)
})
