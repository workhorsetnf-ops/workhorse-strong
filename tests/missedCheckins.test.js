// Update 252: two missed check-ins in a row turns a client red
import { test, expect, vi } from 'vitest'
vi.mock('../src/lib/supabase', () => ({ supabase: {} }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({}) }))
import { missedCheckins as m, missedText } from '../src/lib/missedCheckins'
import { attentionTags, urgencyColor } from '../src/pages/coach/CoachHome'

// Friday Jan 1 2027; Monday check-ins (due Dec 14, 21, 28)
const w = { checkinDay: 0, frequency: 'weekly', today: '2027-01-01', startDate: '2026-10-05' }

test('counts due dates gone by since their last check-in', () => {
  expect(m({ ...w, lastCheckin: '2026-12-28' })).toBe(0)
  expect(m({ ...w, lastCheckin: '2026-12-21' })).toBe(1)
  expect(m({ ...w, lastCheckin: '2026-12-14' })).toBe(2)
  expect(m({ ...w, lastCheckin: '2026-12-15' })).toBe(2)     // a day late doesn't change it
})
test('due today is not missed until tomorrow', () => {
  expect(m({ ...w, lastCheckin: '2026-12-21', today: '2026-12-28' })).toBe(0)
  expect(m({ ...w, lastCheckin: '2026-12-21', today: '2026-12-29' })).toBe(1)
  expect(m({ ...w, lastCheckin: '2026-12-14', today: '2026-12-28' })).toBe(1)
})
test('follows their frequency', () => {
  expect(m({ ...w, frequency: 'biweekly', lastCheckin: '2026-12-07' })).toBe(1)
  expect(m({ ...w, frequency: 'monthly', lastCheckin: '2026-12-07' })).toBe(0)
  expect(m({ ...w, frequency: 'monthly', lastCheckin: '2026-10-05' })).toBe(3)
})
test('works with no fixed day, and with no dates at all', () => {
  expect(m({ ...w, checkinDay: null, lastCheckin: '2026-12-15' })).toBe(2)
  expect(m({ frequency: 'weekly', today: w.today })).toBe(0)
  expect(m({ frequency: 'weekly', today: w.today, since: '2026-12-01' })).toBe(0)   // no schedule: never flagged
})
test('pauses and anything before their compliance start never count', () => {
  expect(m({ ...w, lastCheckin: '2026-11-02', paused: true })).toBe(0)
  expect(m({ ...w, lastCheckin: '2026-10-05', since: '2026-12-22' })).toBe(1)
  expect(m({ ...w, lastCheckin: '2026-10-05', since: '2027-01-01' })).toBe(0)
})
test('never checked in: from their first due date', () => {
  expect(m({ ...w, lastCheckin: null, startDate: '2026-12-14' })).toBe(2)     // due 21st and 28th
  expect(m({ ...w, lastCheckin: null, startDate: '2026-12-28' })).toBe(0)     // first one still to come
  expect(m({ ...w, lastCheckin: null, startDate: '2025-01-06', since: '2026-12-22' })).toBe(1)
})
test('the Dashboard shows it first, in red, and keeps days late behind it', () => {
  const s = { checkin: true, checkinLateDays: 11, missedCheckins: 2, compliancePct: null }
  const { top, rest } = attentionTags(s)
  expect(top).toEqual([{ kind: 'late', tab: 'checkins', text: 'Missed 2 check-ins in a row' }])
  expect(rest.map(t => t.text)).toEqual(['Check-in 11 days late'])
  expect(attentionTags({ ...s, missedCheckins: 1 }).top[0].text).toBe('Check-in 11 days late')
  expect(urgencyColor(11, false, 2)).toBe('#E05555')
  expect(urgencyColor(4, false, 1)).toBe('#4A4A4A')
  expect(missedText(3)).toBe('Missed 3 check-ins in a row')
})
