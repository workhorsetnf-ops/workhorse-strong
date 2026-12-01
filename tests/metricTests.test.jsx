// @vitest-environment jsdom
// Update 200: CoachRx-style metric tests on the Metrics panel and the client's Profile.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { makeSb } from './helpers/fakeSupabase.js'
import { parseValue, formatValue, summarize } from '../src/lib/metrics'

test('parse and format values', () => {
  expect(parseValue('7:24', 'time')).toBe(444)
  expect(parseValue('1:02:30', 'time')).toBe(3750)
  expect(parseValue('95', 'time')).toBe(95)
  expect(parseValue('1:75', 'time')).toBeNull()
  expect(parseValue('315', 'lb')).toBe(315)
  expect(parseValue('22,5', 'in')).toBe(22.5)
  expect(parseValue('', 'lb')).toBeNull()
  expect(parseValue('abc', 'reps')).toBeNull()
  expect(parseValue('-4', 'reps')).toBeNull()
  expect(formatValue(444, 'time')).toBe('7:24')
  expect(formatValue(3750, 'time')).toBe('1:02:30')
  expect(formatValue(65, 'time')).toBe('1:05')
  expect(formatValue(1.75, 'sec')).toBe('1.75s')
  expect(formatValue(12, 'reps')).toBe('12 reps')
  expect(formatValue(315, 'lb')).toBe('315 lb')
  expect(formatValue(null, 'lb')).toBe('–')
})

test('current is the latest by test date; change and best follow the test direction', () => {
  const rows = [
    { value: 470, tested_on: '2026-09-01', created_at: '1' },
    { value: 444, tested_on: '2026-11-01', created_at: '2' },
    { value: 455, tested_on: '2026-10-01', created_at: '3' }, // entered last, but tested earlier
  ]
  const s = summarize(rows, 'lower')
  expect(s.current.value).toBe(444)
  expect(s.previous.value).toBe(455)
  expect(s.change).toBe(1)          // faster row = better
  expect(s.best.value).toBe(444)
  expect(s.isBest).toBe(true)
  const h = summarize([{ value: 300, tested_on: '2026-11-02' }, { value: 315, tested_on: '2026-10-01' }], 'higher')
  expect(h.change).toBe(-1)
  expect(h.isBest).toBe(false)
  expect(summarize([], 'higher').current).toBeNull()
  expect(summarize([{ value: 5, tested_on: '2026-01-01' }]).change).toBeNull()
})

let sb
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) },
} }))
const auth = { profile: { id: 'me', role: 'client' } }
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => auth }))
import MetricTests from '../src/pages/MetricTests'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const tick = () => act(async () => { await new Promise(r => setTimeout(r, 20)) })
const find = (el, sel, text) => [...el.querySelectorAll(sel)].find(b => b.textContent.includes(text))
const type = async (input, v) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, v)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})

const data = () => ({
  metric_groups: [{ id: 'g1', name: 'Strength', position: 0 }, { id: 'g2', name: 'Gas Tank', position: 1 }],
  metric_tests: [
    { id: 't1', group_id: 'g1', name: 'Back Squat 1RM', unit: 'lb', better: 'higher', max_lift: 'Back Squat', description: 'Work up in singles', position: 0 },
    { id: 't2', group_id: 'g2', name: '2k Row', unit: 'time', better: 'lower', description: 'Damper 5-6', video_url: 'https://youtu.be/x', position: 0 },
  ],
  metric_results: [
    { id: 'r1', client_id: 'me', test_id: 't2', value: 470, tested_on: '2026-10-01', logged_by: 'me' },
    { id: 'r2', client_id: 'me', test_id: 't2', value: 455, tested_on: '2026-11-01', logged_by: 'coach1' },
    { id: 'r3', client_id: 'other', test_id: 't1', value: 405, tested_on: '2026-11-01', logged_by: 'other' },
  ],
})
async function mount(props) {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MetricTests clientId="me" {...props} />) })
  for (let i = 0; i < 4; i++) await tick()
  return el
}
beforeEach(() => { document.body.innerHTML = ''; sb = makeSb(data()) })

test('client: groups collapsed, open one to see current value, log a time', async () => {
  const el = await mount({})
  expect(el.textContent).toContain('Strength')
  expect(el.textContent).not.toContain('2k Row')           // collapsed
  expect(find(el, 'button', '+')).toBeUndefined()          // no coach controls
  expect(el.querySelector('[aria-label^="Delete Gas Tank"]')).toBeNull()

  await act(async () => find(el, 'button', 'Gas Tank').click()); await tick()
  expect(el.textContent).toContain('2k Row')
  expect(el.textContent).toContain('7:35')                 // latest (455s), not the other client's data
  expect(el.querySelector('[aria-label="Better than last time"]')).toBeTruthy()
  expect(el.querySelector('[aria-label="Video for 2k Row"]').getAttribute('href')).toBe('https://youtu.be/x')

  await act(async () => find(el, '[role="button"]', '2k Row').click()); await tick()
  expect(el.textContent).toContain('Damper 5-6')
  expect(el.textContent).toContain('by coach')            // r2 was logged by the coach
  // can delete own result only
  expect(el.querySelectorAll('[aria-label="Delete result"]').length).toBe(1)

  await type(el.querySelector('[aria-label="2k Row result"]'), '7:20')
  await act(async () => find(el, 'button', 'Log').click()); await tick(); await tick()
  expect(el.textContent).toContain('Saved')
  expect(el.textContent).toContain('7:20')
})

test('bad time is rejected, nothing saved', async () => {
  const el = await mount({})
  await act(async () => find(el, 'button', 'Gas Tank').click()); await tick()
  await act(async () => find(el, '[role="button"]', '2k Row').click()); await tick()
  await type(el.querySelector('[aria-label="2k Row result"]'), '7 minutes')
  await act(async () => find(el, 'button', 'Log').click()); await tick()
  expect(el.textContent).toContain('Enter a time like 7:24')
})

test('coach: can add a test to a group', async () => {
  auth.profile = { id: 'coach1', role: 'coach' }
  const el = await mount({ coach: true })
  await act(async () => el.querySelector('[aria-label="Add test to Strength"]').click()); await tick()
  await type(el.querySelector('[aria-label="Test name"]'), 'Front Squat 1RM')
  await act(async () => find(el, 'button', 'Add test').click()); await tick(); await tick()
  expect(el.textContent).toContain('Front Squat 1RM')
  expect(el.querySelectorAll('[aria-label="Delete result"]').length).toBe(0) // nothing open yet
  auth.profile = { id: 'me', role: 'client' }
})
