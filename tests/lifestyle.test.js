import { test, expect } from 'vitest'
import { dailyRowCounts, lifestyleDays, latestDay } from '../src/lib/compliance.js'

test('an Apple Health steps-only row does not count; anything the client entered does', () => {
  expect(dailyRowCounts({ steps: 8737, steps_source: 'shortcut' })).toBe(false)
  expect(dailyRowCounts({ steps: 0, steps_source: 'shortcut' })).toBe(false)
  expect(dailyRowCounts({ steps: 4000, steps_source: null })).toBe(true)          // typed
  expect(dailyRowCounts({ steps: 8000, steps_source: 'shortcut', weight: 180 })).toBe(true)
  expect(dailyRowCounts({ readiness: 3 })).toBe(true)
  expect(dailyRowCounts({ quick_checkin_at: '2026-12-04T12:00:00Z' })).toBe(true)
  expect(dailyRowCounts({})).toBe(false)
})

test('food, habits and check-ins count as lifestyle days', () => {
  const src = {
    daily: [{ client_id: 'p', log_date: '2026-12-03', steps: 8737, steps_source: 'shortcut' }],
    meals: [{ client_id: 'a', logged_on: '2026-12-04' }, { client_id: 'p', logged_on: '2026-11-28' }],
    habits: [{ client_id: 'a', log_date: '2026-12-02' }],
    checkins: [{ client_id: 'a', submitted_at: '2026-12-01T15:00:00Z' }],
  }
  expect([...lifestyleDays('a', src)].sort()).toEqual(['2026-12-01', '2026-12-02', '2026-12-04'])
  // Paul-style: only an auto sync on the 3rd, real food on the 28th
  expect(latestDay(lifestyleDays('p', src))).toBe('2026-11-28')
  expect(latestDay(lifestyleDays('nobody', src))).toBe(null)
})
