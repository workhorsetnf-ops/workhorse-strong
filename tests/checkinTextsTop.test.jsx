// @vitest-environment jsdom
// Update 242: check-in texts sit at the top of the Dashboard as one line, opened by a tap
import { test, expect, vi, beforeEach } from 'vitest'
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
  rpc: async () => ({ data: [], error: null }), storage: { from: () => loose({}) }, channel: () => loose({ subscribe: () => ({}) }), removeChannel: () => {},
} }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'coach1', role: 'coach' }, inboxId: 'coach1' }) }))
vi.mock('../src/lib/push', () => ({ notifyEvent: () => {}, callApi: async () => ({}) }))
import CoachHome from '../src/pages/coach/CoachHome'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const today = localDateStr(), day = n => (new Date(addDays(today, n) + 'T00:00:00').getDay() + 6) % 7   // 0 = Monday
const who = (id, full_name, more) => ({ id, role: 'client', full_name, status: 'active', plan: '1:1', phone: '(555) 010-0100', start_date: addDays(today, -40), compliance_start: addDays(today, -40), ...more })
const ck = (client_id, n) => ({ id: 'k' + client_id, client_id, submitted_at: addDays(today, n) + 'T12:00:00' })
const tick = () => act(async () => { await new Promise(r => setTimeout(r, 25)) })
const mount = async () => {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={['/coach']}><CoachHome /></MemoryRouter>) })
  for (let i = 0; i < 5; i++) await tick()
  return el
}
beforeEach(() => {
  document.body.innerHTML = ''; localStorage.clear()
  sb = makeSb({
    profiles: [who('a', 'Due Today', { checkin_day: day(0) }), who('b', 'Late Larry', { checkin_day: day(-2) }), who('c', 'Sent Already', { checkin_day: day(0) })],
    checkins: [ck('a', -7), ck('b', -9), ck('c', 0)], messages: [], checkin_texts: [],
  })
})

test('one closed line above Needs Attention: how many, how many late, who', async () => {
  const el = await mount()
  const box = el.querySelector('[aria-label="Check-in texts"]')
  expect(box.compareDocumentPosition(el.querySelector('[aria-label="Needs Attention"]')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(box.textContent).toBe('Check-in texts2 to send1 lateLate, Due')
  expect(box.querySelector('.ck-line').getAttribute('aria-expanded')).toBe('false')
  expect(el.querySelectorAll('[aria-label="Check-in texts"]').length).toBe(1)
  expect(el.querySelector('[aria-label="More"]').textContent).not.toContain('Check-in texts')
})

test('tap to open the list; texting someone takes them off the count', async () => {
  const el = await mount()
  const box = el.querySelector('[aria-label="Check-in texts"]')
  await act(async () => box.querySelector('.ck-line').click())
  const links = [...box.querySelectorAll('a[href^="sms:"]')]
  expect(links.length).toBe(2)
  links.forEach(a => a.addEventListener('click', e => e.preventDefault()))
  await act(async () => links[0].click()); await tick()
  expect(box.querySelector('.ck-line').textContent).toBe('Check-in texts1 to sendDue')
  expect(sb.db.checkin_texts.map(r => r.client_id)).toEqual(['b'])
  await act(async () => box.querySelector('.ck-line').click())
  expect(box.querySelector('a[href^="sms:"]')).toBe(null)
})

test('nobody due: still one quiet line', async () => {
  sb.db.checkins = [ck('a', 0), ck('b', 0), ck('c', 0)]
  const el = await mount()
  expect(el.querySelector('[aria-label="Check-in texts"]').textContent).toBe('Check-in textsNobody due today')
})
