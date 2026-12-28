// Update 236: Needs Attention rows show the most serious tag per area
import { test, expect, vi } from 'vitest'
vi.mock('../src/lib/supabase', () => ({ supabase: {} }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({}) }))
import { attentionTags } from '../src/pages/coach/CoachHome'
const text = l => l.map(t => t.text)

test('eight tags become four, worst first in each area', () => {
  const { top, rest } = attentionTags({ exercise: true, lifestyle: true, checkin: true, consult: true, checkinLateDays: 14, missedRun: 10, compliancePct: 20 }, { missed: 10, low: true })
  expect(text(top)).toEqual(['Missed workouts 10x in a row', 'Missed lifestyle 10x in a row', 'Check-in 14 days late', 'Consult due'])
  expect(text(rest)).toEqual(['<50% exercise compliance', 'Exercise due', '<50% lifestyle compliance', 'Lifestyle due'])
})
test('low compliance outranks plain due; one tag per area leaves nothing folded', () => {
  expect(text(attentionTags({ exercise: true, compliancePct: 49 }).top)).toEqual(['<50% exercise compliance'])
  const { top, rest } = attentionTags({ exercise: true, lifestyle: true, checkin: true, compliancePct: null, missedRun: 1 }, { missed: 1 })
  expect(text(top)).toEqual(['Exercise due', 'Lifestyle due', 'Check-in due']); expect(rest).toEqual([])
})
test('late check-ins keep their wording, lock and colour', () => {
  expect(attentionTags({ checkin: true, checkinLateDays: 1, compliancePct: null }, {}, true).top).toEqual([{ kind: 'late', tab: 'checkins', text: 'Check-in 1 day late · 🔒 locked' }])
  expect(text(attentionTags({ compliancePct: null }, { missed: 28 }).top)).toEqual(['Missed lifestyle 28+x in a row'])
})
