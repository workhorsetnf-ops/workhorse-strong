// @vitest-environment jsdom
// Update 218: opening the app with no signal.
import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { offlineFetch, keepCopies, graceSession, forgetCopies, saveProfile, savedProfile, isOffline } from '../src/lib/offline'
import { loadPage } from '../src/lib/lazyPage'
import { saveSet, deleteSet, readSent } from '../src/lib/saveQueue'
import { makeSb } from './helpers/fakeSupabase.js'

const jwt = sub => `x.${btoa(JSON.stringify({ sub }))}.y`
const H = (sub, accept = 'application/json') => ({ headers: { Authorization: 'Bearer ' + jwt(sub), Accept: accept } })
const U = 'https://p.supabase.co/rest/v1/program_exercises?day_id=eq.d1'
const ok = (o, status = 200) => new Response(JSON.stringify(o), { status })
const down = () => Promise.reject(new TypeError('Failed to fetch'))
const wait = (ms = 15) => new Promise(r => setTimeout(r, ms))
let stores
beforeEach(() => {
  stores = {}
  globalThis.caches = {
    open: async n => { const m = (stores[n] ||= new Map()); return {
      match: async k => m.get(String(k.url || k))?.clone(), put: async (k, r) => { m.set(String(k), r) }, delete: async k => m.delete(String(k.url || k)), keys: async () => [...m.keys()].map(url => ({ url })) } },
    delete: async n => delete stores[n],
  }
  localStorage.clear(); sessionStorage.clear(); keepCopies(true)
})
afterEach(() => { delete globalThis.caches; vi.restoreAllMocks() })
const offlineNow = v => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(!v)

test('network first; a saved copy only when it fails, per person and per shape', async () => {
  let real = vi.fn(async () => ok([{ id: 1 }]))
  const f = offlineFetch((...a) => real(...a))
  await f(U, H('ann')); await wait()
  real = async () => ok([{ id: 2 }])
  expect(await (await f(U, H('ann'))).json()).toEqual([{ id: 2 }]); await wait()
  real = down
  expect(await (await f(U, H('ann'))).json()).toEqual([{ id: 2 }])
  expect(isOffline()).toBe(true)
  await expect(f(U, H('bob'))).rejects.toThrow()                                        // never someone else's
  await expect(f(U, H('ann', 'application/vnd.pgrst.object+json'))).rejects.toThrow()   // never the wrong shape
  real = async () => ok({ message: 'JWT expired' }, 401)
  expect((await f(U, H('ann'))).status).toBe(200)                                       // signal back, sign-in still renewing
  expect(isOffline()).toBe(false)
  real = async () => ok({ message: 'broken' }, 500)
  expect((await f(U, H('ann'))).status).toBe(500)                                       // real server errors still show
})

test('slow signal uses the copy; private tables and the coach\'s phone keep nothing', async () => {
  let real = async () => ok([1])
  const f = offlineFetch((...a) => real(...a), { slowMs: 20 })
  await f(U, H('ann')); await wait()
  real = () => new Promise(() => {})
  expect(await (await f(U, H('ann'))).json()).toEqual([1])
  real = async () => ok([1])
  await f('https://p.supabase.co/rest/v1/messages?select=*', H('ann'))
  await f('https://p.supabase.co/rest/v1/checkins?select=*', H('ann')); await wait()
  expect(stores['ws-data-v1'].size).toBe(1)
  keepCopies(false); stores = {}
  await f(U, H('coach')); await wait()
  expect(stores['ws-data-v1']?.size || 0).toBe(0)
})

test('writes are never faked, and reads fail fast with no signal', async () => {
  offlineNow(true)
  const f = offlineFetch(down)
  await expect(f(U, { method: 'POST', ...H('ann'), body: '{}' })).rejects.toThrow()
  expect((await f('https://p.supabase.co/rest/v1/messages?select=*', H('ann'))).status).toBe(504)
})

test('no signal keeps them signed in; a refusal from the server does not', async () => {
  const T = 'https://p.supabase.co/auth/v1/token?grant_type=refresh_token'
  localStorage.setItem('sb-p-auth-token', JSON.stringify({ access_token: 'a', refresh_token: 'r1', user: { id: 'ann' }, expires_at: 1 }))
  const body = t => ({ method: 'POST', body: JSON.stringify({ refresh_token: t }) })
  const s = await (await offlineFetch(down)(T, body('r1'))).json()
  expect(s).toMatchObject({ access_token: 'a', refresh_token: 'r1', user: { id: 'ann' } }); expect(s.expires_in).toBeLessThan(100)
  await expect(offlineFetch(down)(T, body('other'))).rejects.toThrow()
  expect((await offlineFetch(async () => ok({ error: 'revoked' }, 400))(T, body('r1'))).status).toBe(400)
  await expect(offlineFetch(down)('https://p.supabase.co/auth/v1/token?grant_type=password', body('r1'))).rejects.toThrow()
  localStorage.clear(); expect(graceSession(localStorage)).toBe(null)
})

test('signing out clears the phone; the coach\'s profile is never reused', async () => {
  saveProfile({ id: 'ann', role: 'client' })
  expect(savedProfile('ann')).toBeTruthy(); expect(savedProfile('bob')).toBe(null)
  stores['ws-data-v1'] = new Map([['x', 1]])
  localStorage.setItem('ws-pending-sets:ann', '[1]')
  await forgetCopies()
  expect(savedProfile('ann')).toBe(null); expect(stores['ws-data-v1']).toBe(undefined)
  expect(localStorage.getItem('ws-pending-sets:ann')).toBe('[1]')                       // unsent sets are never thrown away
  saveProfile({ id: 'c', role: 'coach' }); expect(savedProfile('c')).toBe(null)
})

test('sent sets are remembered for the day, edits and deletes included', async () => {
  const sb = makeSb({ workout_logs: [] })
  const row = { client_id: 'ann', exercise_id: 'x', set_number: 1, logged_date: '2026-12-24', weight: 100, reps: 5 }
  await saveSet(sb, row); await saveSet(sb, { ...row, weight: 105 })
  expect(readSent('ann', '2026-12-24').map(r => r.weight)).toEqual([105])
  expect(readSent('ann', '2026-12-25')).toEqual([])
  await deleteSet(sb, row); expect(readSent('ann', '2026-12-24')).toEqual([])
})

test('a page from before an update reloads once, then gives up', async () => {
  const reload = vi.fn(), bad = async () => { throw new Error('404') }
  loadPage(bad, reload); await wait(); expect(reload).toHaveBeenCalledTimes(1)
  await expect(loadPage(bad, reload)).rejects.toThrow('404'); expect(reload).toHaveBeenCalledTimes(1)
  offlineNow(true)
  expect((await loadPage(bad, reload)).default).toBeTypeOf('function'); expect(reload).toHaveBeenCalledTimes(1)
})
