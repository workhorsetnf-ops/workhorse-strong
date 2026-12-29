// Strength trend and protein per pound behind the weekly review drafts (Update 243).
import { test, expect } from 'vitest'
import { strengthTrend } from '../src/lib/strength'
import { checkinFacts } from '../src/lib/aiCheckin'

const W = ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']
const logs = (ws, rir = null, lifts = ['Bench Press', 'Back Squat', 'Barbell Row']) => ws.flatMap((w, i) => (w ? lifts.map(n => ({ exercise_name: n, weight: w, reps: 5, rir: rir ? rir[i] : null, logged_date: W[i] })) : []))

test('counts down weeks in a row, up to the reviewed week', () => {
  expect(strengthTrend(logs([200, 200, 190, 180, 170]), W[4]).downInARow).toBe(3)
  expect(strengthTrend(logs([200, 190, 180, 170, 175]), W[4]).downInARow).toBe(0)
})
test('small dips, and easier weeks with reps in reserve logged, are not a slide', () => {
  expect(strengthTrend(logs([200, 199, 198, 197, 196]), W[4]).downInARow).toBe(0)
  expect(strengthTrend(logs([200, 200, 200, 200, 187], [0, 0, 0, 0, 3]), W[4]).downInARow).toBe(0)
})
test('a skipped week compares with the last week trained; too little data says so', () => {
  const t = strengthTrend(logs([200, 200, 200, null, 180]), W[4])
  expect(t.weeks.map(w => w.verdict)).toEqual(['holding', 'holding', 'not enough data', 'down']); expect(t.downInARow).toBe(1)
  expect(strengthTrend([], W[4])).toBe(null)
  expect(strengthTrend(logs([200, 200, 200, 200, 150], null, ['Bench Press']), W[4])).toBe(null)
})
test('facts carry protein per pound, the 0.8 line, strength and last week\'s sessions', () => {
  const review = { training: { done: 3, donePrev: 2, planned: 4 }, nutrition: { targets: {}, avgP: 150 }, body: { weight: 200, steps: null }, strength: { weeks: [], downInARow: 2 } }
  const f = checkinFacts({ profile: { full_name: 'Al B' }, review, weekStart: W[4] })
  expect(f.nutrition.protein_g_per_lb).toBe(0.75); expect(f.nutrition.protein_floor_g).toBe(160)
  expect(f.strength.weeks_down_in_a_row).toBe(2); expect(f.training.sessions_done_last_week).toBe(2)
  const none = checkinFacts({ profile: {}, review: { ...review, body: { weight: null, steps: null }, strength: null }, weekStart: W[4] })
  expect(none.nutrition.protein_g_per_lb).toBe(null); expect(none.strength).toBe(null)
})
