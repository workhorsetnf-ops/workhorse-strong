// Needs Attention stripe levels
import { test, expect, vi } from 'vitest'
vi.mock('../src/lib/supabase', () => ({ supabase: {} }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({}) }))
import { urgencyColor } from '../src/pages/coach/CoachHome'
test('red only at 14+ days late, orange at 7+ or low compliance, grey otherwise', () => {
  expect(urgencyColor(14, false)).toBe('#E05555')
  expect(urgencyColor(20, true)).toBe('#E05555')
  expect(urgencyColor(7, false)).toBe('var(--orange)')
  expect(urgencyColor(0, true)).toBe('var(--orange)')
  expect(urgencyColor(3, false)).toBe('#4A4A4A')
  expect(urgencyColor(null, false)).toBe('#4A4A4A')
})
