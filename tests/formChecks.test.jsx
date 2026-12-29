// @vitest-environment jsdom
// Update 215: form checks filmed from the workout logger.
import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { clipProblem, tagText, withSetNumbers, checksForExercise, latestFeedback, filmedToday } from '../src/lib/formChecks'

let sb, profile, up
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) },
  rpc: async () => ({ data: null, error: null }),
  auth: { getSession: async () => ({ data: { session: null } }) },
  storage: { from: () => ({ upload: (...a) => up(...a), createSignedUrl: async p => ({ data: { signedUrl: 'https://x/' + p } }) }) },
  channel: () => loose({ subscribe: () => ({}) }), removeChannel: () => {},
} }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile, inboxId: 'coach' }) }))
const notified = []
vi.mock('../src/lib/push', () => ({ callApi: async () => ({}), badgesChanged: () => {}, notifyEvent: (...a) => notified.push(a) }))
vi.mock('../src/lib/media', async o => ({ ...(await o()), videoSeconds: async f => f.secs ?? 12 }))
import ClientTraining from '../src/pages/client/ClientTraining'
import CoachFormChecks from '../src/pages/coach/CoachFormChecks'
import { supabase } from '../src/lib/supabase'
import { loadCoachBadges } from '../src/lib/coachBadges'
import { addClip, getClips, flush, retryClips, removeClip } from '../src/lib/formCheckQueue'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {}

const clip = (secs = 12) => Object.assign(new File(['video'], 'IMG_1.MOV', { type: 'video/quicktime' }), { secs })
const TODAY = '2026-12-22'
const me = { id: 'me', role: 'client', full_name: 'Brian P' }
const squat = { id: 'x1', day_id: 'd1', letter: 'A', name: 'Back Squat', sets: 3, reps: '5', rir: '2', position: 0, week_targets: [] }
const world = (ex = {}, extra = {}) => makeSb({
  profiles: [{ id: 'me', full_name: 'Brian P', role: 'client', status: 'active' }],
  program_assignments: [{ id: 'as1', client_id: 'me', program_id: 'p1', week_mode: 'auto', start_date: '2026-12-21', current_week: 1, programs: { id: 'p1', name: 'P', weeks: 4 } }],
  program_blocks: [{ id: 'b1', program_id: 'p1', name: 'B', weeks: 4, position: 0 }],
  program_days: [{ id: 'd1', block_id: 'b1', day_number: 2, day_label: 'Lower', position: 0, track: 'exercise' }],
  program_exercises: [{ ...squat, ...ex }],
  workout_logs: [{ client_id: 'me', exercise_id: 'x1', exercise_name: 'Back Squat', set_number: 1, weight: 315, reps: 5, rir: 2, logged_date: TODAY, logged_at: TODAY + 'T12:00:00Z' }],
  form_checks: [], form_check_comments: [], ...extra,
})
const tick = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const byText = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.includes(t))
const click = async b => { await act(async () => b.click()); await tick() }
async function mount(node) {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[{ pathname: '/app/training', state: { targetDayId: 'd1' } }]}>{node}</MemoryRouter>) })
  for (let i = 0; i < 6; i++) await tick()
  return el
}
async function mountWorkout() {
  const el = await mount(<ClientTraining />)
  await click(byText(el, 'Start workout') || byText(el, 'Continue workout')); await tick()
  return el
}
async function pick(el, file) {
  const inp = el.querySelector('input[type=file]')
  Object.defineProperty(inp, 'files', { value: [file], configurable: true })
  await act(async () => inp.dispatchEvent(new Event('change', { bubbles: true }))); await tick()
}
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(TODAY + 'T12:00:00'))
  document.body.innerHTML = ''; localStorage.clear(); notified.length = 0
  profile = me; up = vi.fn(async () => ({ error: null }))
  for (const c of [...getClips()]) await removeClip(c.id)
})
afterEach(() => vi.useRealTimers())

test('clips over 30 seconds, too big, or not a video are refused with a reason', () => {
  const ok = { type: 'video/mp4', size: 1e6, seconds: 30.6 }
  expect(clipProblem(ok)).toBe('')
  expect(clipProblem({ ...ok, seconds: 0 })).toBe('')          // couldn't read the length
  expect(clipProblem({ ...ok, seconds: 48 })).toContain('48 seconds')
  expect(clipProblem({ ...ok, size: 200 * 1048576 })).toContain('200 MB')
  expect(clipProblem({ ...ok, type: 'image/png' })).toContain('not a video')
  expect(clipProblem({ ...ok, type: '', name: 'a.MOV' })).toBe('')
})
test('tags show what is known, and logged numbers replace the copy on the clip', () => {
  expect(tagText({ set_number: 2, weight: 315, reps: 3, rir: 0 })).toBe('Set 2 · 315 × 3 · RIR 0')
  expect(tagText({ title: 'Old clip' })).toBe('')
  const c = { client_id: 'me', exercise_id: 'x1', set_number: 2, logged_date: TODAY, weight: null }
  const log = { client_id: 'me', exercise_id: 'x1', set_number: 2, logged_date: TODAY, weight: 225, reps: 8, rir: 1 }
  expect(tagText(withSetNumbers([c], [log])[0])).toBe('Set 2 · 225 × 8 · RIR 1')
  expect(withSetNumbers([c], [{ ...log, client_id: 'other' }])[0]).toBe(c)
})
test('feedback follows the lift by name into a new block', () => {
  const items = [{ id: 1, exercise_id: 'old', exercise_name: 'Back squat', comments: [{ sender_id: 'coach', body: 'Brace', created_at: '1' }, { sender_id: 'me', body: 'ok', created_at: '2' }] }, { id: 2, exercise_name: 'Bench', comments: [] }]
  const mine = checksForExercise(items, 'Back Squat')
  expect(mine).toHaveLength(1)
  expect(latestFeedback(mine, 'me').comment.body).toBe('Brace')
  expect(filmedToday([{ exercise_id: 'x1', logged_date: TODAY }], 'x1', TODAY)).toBe(true)
})

const info = { client_id: 'me', exercise_id: 'x1', exercise_name: 'Back Squat', set_number: 1, logged_date: TODAY, weight: '315', reps: '5', rir: '' }
test('no signal: the clip stays, then sends once on retry', async () => {
  sb = world(); up = vi.fn(async () => ({ error: { message: 'Failed to fetch' } }))
  await addClip(supabase, clip(), info); await flush()
  expect(getClips()).toHaveLength(1); expect(sb.db.form_checks).toHaveLength(0)
  up = vi.fn(async () => ({ error: null }))
  await retryClips()
  expect(getClips()).toHaveLength(0); expect(sb.db.form_checks).toHaveLength(1)
  expect(sb.db.form_checks[0]).toMatchObject({ exercise_id: 'x1', set_number: 1, weight: 315, reps: 5, rir: null })
  expect(up.mock.calls[0][0]).toMatch(/^me\/.+\.mov$/)
})
test('the video made it up but the answer was lost: no second copy', async () => {
  sb = world(); up = vi.fn(async () => { throw new Error('network') })
  await addClip(supabase, clip(), info); await flush()
  sb.db.form_checks.push({ id: 'f', video_path: getClips()[0].path })
  up = vi.fn(async () => ({ error: { statusCode: '409', message: 'The resource already exists' } }))
  await retryClips()
  expect(getClips()).toHaveLength(0); expect(sb.db.form_checks).toHaveLength(1)
})
test('too big for the server: says so and stops retrying', async () => {
  sb = world(); up = vi.fn(async () => ({ error: { statusCode: '413', message: 'too large' } }))
  await addClip(supabase, clip(), info); await flush(); await flush()
  expect(getClips()[0].fatal).toBe(true); expect(up).toHaveBeenCalledTimes(1)
})

test('client films from the exercise, defaults to the last ticked set, and it lands tagged', async () => {
  sb = world({ film_request: true })
  const el = await mountWorkout()
  expect(el.textContent).toContain('Film a set for your coach')
  await pick(el, clip(48)); expect(el.textContent).toContain('That clip is 48 seconds')
  await pick(el, clip()); expect(el.textContent).toContain('Set 1 · 315 × 5 · RIR 2')
  await click(byText(el, 'Send to coach')); await act(async () => { await flush() }); await tick()
  expect(sb.db.form_checks[0]).toMatchObject({ client_id: 'me', exercise_name: 'Back Squat', set_number: 1, weight: 315, logged_date: TODAY })
  expect(el.textContent).not.toContain('Film a set for your coach')      // request met for today
  expect(el.textContent).toContain('1 past clip')
})
test('a slow upload never blocks logging', async () => {
  sb = world(); let done; up = vi.fn(() => new Promise(r => { done = r }))
  const el = await mountWorkout()
  await pick(el, clip()); await click(byText(el, 'Send to coach'))
  expect(el.textContent).toContain('Sending… keep logging')
  const w = el.querySelector('[aria-label="Back Squat set 2 weight"]')
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(w, '325'); w.dispatchEvent(new Event('input', { bubbles: true })) })
  await tick(1000)
  expect(sb.db.workout_logs.find(l => l.set_number === 2)?.weight).toBe(325)
  await act(async () => { done({ error: null }); await flush() })
})
test('coach feedback on a lift shows on that exercise and is marked read when opened', async () => {
  sb = world({}, {
    form_checks: [{ id: 'f1', client_id: 'me', exercise_id: 'oldblock', exercise_name: 'Back Squat', set_number: 2, logged_date: '2026-12-15', weight: 305, reps: 5, video_path: 'me/a.mov', reviewed: true, created_at: '2026-12-15T12:00:00Z' }],
    form_check_comments: [{ id: 'c1', form_check_id: 'f1', sender_id: 'coach', body: 'Sit back more', read_at: null, created_at: '2026-12-15T13:00:00Z' }],
  })
  const el = await mountWorkout()
  expect(el.textContent).toContain('NEW'); expect(el.textContent).toContain('Sit back more')
  await click(byText(el, 'Sit back more')); await tick()
  expect(sb.db.form_check_comments[0].read_at).toBeTruthy()
  expect(el.querySelector('video')).toBeTruthy()
})
test('group members get no form check button', async () => {
  profile = { ...me, plan: 'group' }; sb = world({ film_request: true })
  const el = await mountWorkout()
  expect(el.querySelector('[data-form-check]')).toBeNull()
})
test('coach page shows the logged numbers and a reply notifies the client', async () => {
  sb = world({}, { form_checks: [{ id: 'f1', client_id: 'me', exercise_id: 'x1', exercise_name: 'Back Squat', set_number: 1, logged_date: TODAY, weight: null, video_path: 'me/a.mov', reviewed: false, created_at: TODAY + 'T12:00:00Z' }] })
  const el = await mount(<CoachFormChecks />)
  expect(el.textContent).toContain('Set 1 · 315 × 5 · RIR 2')
  await act(async () => [...el.querySelectorAll('strong')].find(x => x.textContent === 'Brian P').click()); await tick()
  const inp = el.querySelector('input[placeholder^="Leave feedback"]')
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, 'Great depth'); inp.dispatchEvent(new Event('input', { bubbles: true })) })
  await click(byText(el, 'Send'))
  expect(notified[0]).toEqual(['form_check_reply', { to: 'me', id: 'f1' }])
  expect(sb.db.form_checks[0].reviewed).toBe(true)
})

// Update 244: the badge said 1 while Pending said "Nothing here."
const seen = { id: 'f1', client_id: 'me', exercise_name: 'Back Squat', video_path: 'me/a.mov', reviewed: true, created_at: TODAY + 'T09:00:00Z' }
const said = (id, sender_id, hour, form_check_id = 'f1') => ({ id, form_check_id, sender_id, body: 'msg ' + id, read_at: null, created_at: `${TODAY}T${hour}:00:00Z` })
test('a client reply on a reviewed video shows in Pending, matches the badge, and clears once opened', async () => {
  sb = world({}, { form_checks: [seen], form_check_comments: [said('c1', 'coach', 10), said('c2', 'me', 11)] })
  expect((await loadCoachBadges('coach')).formChecks).toBe(1)
  const el = await mount(<CoachFormChecks />)
  expect(el.textContent).toContain('New reply')
  const row = () => [...el.querySelectorAll('strong')].find(x => x.textContent === 'Brian P')
  await click(row()); expect(el.textContent).toContain('msg c2')
  expect((await loadCoachBadges('coach')).formChecks).toBe(0)
  await click(row()); await tick()
  expect(el.textContent).toContain('Nothing here.')
})
test('answered replies and archived clients never hold the badge on', async () => {
  sb = world({}, { form_checks: [seen], form_check_comments: [said('c2', 'me', 11), said('c3', 'coach', 12)] })
  expect((await loadCoachBadges('coach')).formChecks).toBe(0)
  sb = world({}, { form_checks: [{ ...seen, reviewed: false }], form_check_comments: [said('c2', 'me', 11)] })
  expect((await loadCoachBadges('coach')).formChecks).toBe(1)          // one video, counted once
  sb.db.profiles[0].status = 'exited'
  expect((await loadCoachBadges('coach')).formChecks).toBe(0)
})
