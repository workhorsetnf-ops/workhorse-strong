// @vitest-environment jsdom
// Update 198: CoachRx-style check-in cards on Coach Home, with replies saved on the check-in.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'

let sb
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) },
  storage: { from: () => loose({}) },
} }))
const pushed = []
vi.mock('../src/lib/push', () => ({ notifyEvent: (t, x) => pushed.push([t, x]), callApi: async () => ({}) }))
vi.mock('../src/lib/coachBadges', () => ({ coachBadgesChanged: () => {} }))

import CheckinFeedCard, { dueDateFor, needsReply, barGood } from '../src/pages/coach/CheckinFeedCard'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const tick = () => act(async () => { await new Promise(r => setTimeout(r, 20)) })
const typeInto = async (el, v) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const btn = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.trim() === t)

const checkin = {
  id: 'k1', client_id: 'c1', submitted_at: '2026-11-28T15:00:00', weight: 210.4, energy: 8, stress: 2, coach_feedback: '',
  form_responses: [
    { label: 'Sleep quality this week (1-5)', value: '4' },
    { label: 'Biggest win this week?', value: 'Hit every session on the road' },
    { label: 'Anything hurting?', value: 'Left knee after the show Friday' },
  ],
  ai_summary: { reply: 'Huge week on the road, man.' },
}
const client = { id: 'c1', full_name: 'Nero DelRey', checkin_day: 4 }   // Friday
let el
async function mount(c = checkin) {
  sb = makeSb({ checkins: [{ ...c }], messages: [], ai_replies: [] })
  el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><CheckinFeedCard c={sb.db.checkins[0]} client={client} me="coach1" onChanged={() => {}} /></MemoryRouter>) })
}
beforeEach(() => { document.body.innerHTML = ''; pushed.length = 0 })

test('helpers', () => {
  expect(dueDateFor('2026-11-28', 4)).toBe('2026-11-27')      // sent Saturday, due Friday
  expect(dueDateFor('2026-11-26', 4)).toBe('2026-11-27')      // a day early
  expect(dueDateFor('2026-11-28', null)).toBeNull()
  expect(needsReply({ coach_feedback: '  ' })).toBe(true)
  expect(barGood({ label: 'Stress this week', value: 2, max: 10 })).toBeGreaterThan(0.6)
  expect(barGood({ label: 'Energy', value: 2, max: 10 })).toBeLessThan(0.4)
})

test('card: due date, bars for ratings, your own questions as Q&A', async () => {
  await mount()
  expect(el.textContent).toContain('Due Nov 27, 2026 · sent Nov 28, 2026')
  expect(el.textContent).toContain('Needs reply')
  expect(el.querySelector('[data-bar="Energy this week"]')).toBeTruthy()
  expect(el.querySelector('[data-bar="Sleep quality this week (1-5)"]')).toBeTruthy()
  expect(el.textContent).toContain('Biggest win this week?Hit every session on the road')
  expect(el.textContent).toContain('210.4 lb')
})

test('first reply saves on the check-in, marks it done and pushes the client; then follow-ups go to Messages', async () => {
  await mount()
  await act(async () => btn(el, 'Use AI draft').click())
  const box = el.querySelector('[aria-label="Check-in reply"]')
  expect(box.value).toBe('Huge week on the road, man.')
  await typeInto(box, 'Huge week on the road, man. Ice that knee.')
  await act(async () => btn(el, 'Send').click()); await tick()
  expect(sb.db.checkins[0]).toMatchObject({ coach_feedback: 'Huge week on the road, man. Ice that knee.', status: 'done' })
  expect(pushed).toContainEqual(['checkin_reply', { to: 'c1', checkin: 'k1' }])
  expect(sb.db.ai_replies[0]).toMatchObject({ draft: 'Huge week on the road, man.', channel: 'feedback' })

  // remount as replied: shows the reply, follow-up goes to Messages
  document.body.innerHTML = ''
  await mount({ ...checkin, coach_feedback: 'Ice that knee.', status: 'done' })
  expect(el.textContent).toContain('Replied')
  expect(el.querySelector('[data-reply]').textContent).toContain('Ice that knee.')
  await typeInto(el.querySelector('[aria-label="Check-in reply"]'), 'How is the knee today?')
  await act(async () => btn(el, 'Send').click()); await tick()
  expect(sb.db.messages[0]).toMatchObject({ sender_id: 'coach1', recipient_id: 'c1' })
  expect(sb.db.messages[0].body).toContain('How is the knee today?')
  expect(sb.db.checkins[0].coach_feedback).toBe('Ice that knee.')
})
