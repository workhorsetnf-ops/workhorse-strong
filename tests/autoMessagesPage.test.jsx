// @vitest-environment jsdom
// Update 209 on screen: the Auto messages page previews today's sends and
// turns the whole thing on.
import { test, expect, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { localDateStr } from '../src/lib/weeks'
import { addDays } from '../src/lib/dashboard'

let sb
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) },
  storage: { from: () => loose({}) },
} }))
const callApi = vi.fn(async () => ({ messages: 1, tasks: 0 }))
vi.mock('../src/lib/push', () => ({ callApi: (...a) => callApi(...a) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
import AutoMessages from '../src/pages/coach/AutoMessages'

test('preview shows who gets what; Turn on saves', async () => {
  const today = localDateStr()
  sb = makeSb({
    auto_message_settings: [{ id: 1, enabled: false, triggers: {} }], auto_message_templates: [], auto_message_log: [],
    profiles: [{ id: 'coach', role: 'coach', full_name: 'Anthony Henry' },
      { id: 'p', role: 'client', full_name: 'Paul Lass', status: 'active', plan: 'coaching', compliance_start: addDays(today, -10) }],
    program_assignments: [], workout_logs: [], daily_logs: [], meal_logs: [], habit_logs: [], checkins: [], messages: [], session_moves: [], program_days: [],
  })
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><AutoMessages /></MemoryRouter>) })
  await act(async () => { await new Promise(r => setTimeout(r, 60)) })
  expect(el.textContent).toContain('Off — nothing is sent')
  expect(el.textContent).toContain('Paul Lass')
  expect(el.textContent).toContain('Yo Paul')                      // nothing logged in 10 days -> nudge
  const on = [...el.querySelectorAll('button')].find(b => b.textContent === 'Turn on')
  await act(async () => { on.click(); await new Promise(r => setTimeout(r, 20)) })
  expect(sb.db.auto_message_settings[0].enabled).toBe(true)
  expect(el.textContent).toContain('On — sending every day')
})

test('when it is on, Send now sends today\'s batch right away', async () => {
  const today = localDateStr()
  sb = makeSb({
    auto_message_settings: [{ id: 1, enabled: true, triggers: {} }], auto_message_templates: [], auto_message_log: [],
    profiles: [{ id: 'coach', role: 'coach', full_name: 'Anthony Henry' },
      { id: 'p', role: 'client', full_name: 'Paul Lass', status: 'active', plan: 'coaching', compliance_start: addDays(today, -10) }],
    program_assignments: [], workout_logs: [], daily_logs: [], meal_logs: [], habit_logs: [], checkins: [], messages: [], session_moves: [], program_days: [],
  })
  window.confirm = () => true
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><AutoMessages /></MemoryRouter>) })
  await act(async () => { await new Promise(r => setTimeout(r, 60)) })
  const btn = [...el.querySelectorAll('button')].find(b => b.textContent.startsWith('Send now'))
  expect(btn.textContent).toBe('Send now (1)')
  await act(async () => { btn.click(); await new Promise(r => setTimeout(r, 60)) })
  expect(callApi).toHaveBeenCalledWith('/api/auto-messages', {})
  expect(el.textContent).toContain('Sent 1 message')
})
