// Opening the app with no signal (Update 218).
//
// Three pieces make a workout usable in a basement gym:
//   public/sw.js   keeps the app itself on the phone
//   this file      keeps the client's own program and logs on the phone, and
//                  keeps them signed in while there's no signal
//   saveQueue.js   already holds sets typed offline until they can be sent
//
// The network always goes first. A saved copy is only used when the network
// fails, or takes over SLOW_MS and there is a copy. Only clients' phones keep
// copies (never the coach's, whose pages hold everyone's data), copies are
// filed per signed-in person, and signing out deletes them.

const CACHE = 'ws-data-v1'
const MAX_ENTRIES = 250
export const SLOW_MS = 8000
const PROFILE_KEY = 'ws-offline-profile'

// What Home and Train need. Nothing else is kept: no messages, check-ins,
// photos or bloodwork.
const KEEP = new Set(['program_assignments', 'program_blocks', 'program_days', 'program_rotations', 'program_exercises',
  'client_events', 'client_maxes', 'exercise_library', 'exercise_alternatives', 'exercise_swaps', 'exercise_block_swaps',
  'exercise_missed', 'session_moves', 'session_gyms', 'workout_logs'])

let keeping = false
export const keepCopies = on => { keeping = !!on }

// ---------- is there signal? ----------
let failed = false
const listeners = new Set()
export const isOffline = () => failed || (typeof navigator !== 'undefined' && navigator.onLine === false)
export function onOfflineChange(fn) { listeners.add(fn); return () => listeners.delete(fn) }
function setFailed(v) { if (failed !== v) { failed = v; listeners.forEach(f => f(isOffline())) } }
if (typeof window !== 'undefined') for (const e of ['online', 'offline']) window.addEventListener(e, () => listeners.forEach(f => f(isOffline())))

// ---------- saved copies ----------
const table = url => (String(url).match(/\/rest\/v1\/([a-z_]+)(\?|$)/) || [])[1]
export function userOf(headers) {
  try {
    const t = new Headers(headers).get('authorization').split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(t)).sub || null
  } catch { return null }
}
// The same address can come back as a list or a single row, so Accept is part of the key.
const keyFor = (url, headers) => {
  const who = userOf(headers)
  return who && `https://saved.local/${who}?a=${encodeURIComponent(new Headers(headers).get('accept') || '')}&u=${encodeURIComponent(url)}`
}
const store = async () => { try { return typeof caches === 'undefined' ? null : await caches.open(CACHE) } catch { return null } }
async function save(key, res) {
  const c = await store()
  if (!c) return
  try {
    await c.delete(key)               // re-adding moves it to the newest end
    await c.put(key, res)
    const keys = await c.keys()
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) await c.delete(k)
  } catch { /* storage full or blocked: just no copy */ }
}
async function saved(key) { try { return (await (await store())?.match(key)) || null } catch { return null } }

// ---------- staying signed in ----------
// A sign-in token lasts an hour. With no signal it can't be renewed, and the
// app would show the login page to someone standing in the gym. When the
// renewal can't reach the server at all, the session on the phone is reused for
// a moment and tried again shortly. The server still checks every request, so
// this opens nothing new; a renewal the server REFUSES still signs them out.
const GRACE_S = 93      // the auth library renews 90s early, so it tries again within ~3s
export function graceSession(storage) {
  try {
    const k = Object.keys(storage).find(x => /^sb-.*-auth-token$/.test(x))
    const s = JSON.parse(storage.getItem(k))
    if (!s?.access_token || !s.refresh_token || !s.user) return null
    return { access_token: s.access_token, refresh_token: s.refresh_token, token_type: 'bearer', user: s.user, expires_in: GRACE_S, expires_at: Math.floor(Date.now() / 1000) + GRACE_S }
  } catch { return null }
}

const noSignal = () => new Response(JSON.stringify({ message: 'No signal', code: 'offline' }), { status: 504, headers: { 'Content-Type': 'application/json' } })

// The fetch the Supabase client uses.
export function offlineFetch(realFetch = (...a) => fetch(...a), { slowMs = SLOW_MS } = {}) {
  const net = async (input, init) => {
    try { const r = await realFetch(input, init); setFailed(false); return r } catch (e) {
      if (e?.name !== 'AbortError') setFailed(true)
      throw e
    }
  }
  return async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url
    const method = (init.method || input.method || 'GET').toUpperCase()

    if (method === 'POST' && /\/auth\/v1\/token\?grant_type=refresh_token/.test(url)) {
      try { return await net(input, init) } catch (e) {
        const s = graceSession(globalThis.localStorage)
        // only for the session on this phone, never for some other token
        if (!s || !String(init.body || '').includes(s.refresh_token)) throw e
        return new Response(JSON.stringify(s), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
    }

    const key = method === 'GET' && KEEP.has(table(url)) ? keyFor(url, init.headers || input.headers) : null
    if (!key) {
      // with no signal at all, a read fails now instead of being retried for 7 seconds
      return net(input, init).catch(e => { if (method === 'GET' && table(url) && navigator.onLine === false) return noSignal(); throw e })
    }

    const fresh = net(input, init).then(r => { if (r.ok && keeping) save(key, r.clone()); return r })
    let timer
    const slow = new Promise(done => { timer = setTimeout(async () => { const c = await saved(key); if (c) done(c) }, slowMs) })
    try {
      const r = await Promise.race([fresh, slow])
      fresh.catch(() => {})
      // signal just came back and the reused sign-in hasn't been renewed yet
      if (r.status === 401) return (await saved(key)) || r
      return r
    } catch (e) {
      const c = await saved(key)
      if (c) return c
      if (navigator.onLine === false) return noSignal()
      throw e
    } finally { clearTimeout(timer) }
  }
}

// ---------- the client's own profile ----------
export function saveProfile(p) { try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p)) } catch { /* no copy */ } }
export function savedProfile(uid) {
  try { const p = JSON.parse(localStorage.getItem(PROFILE_KEY)); return p?.id === uid && p.role === 'client' ? p : null } catch { return null }
}
// Signed out: nothing of theirs stays on the phone (sets not sent yet do, or
// they'd be lost; those are filed under their own id).
export async function forgetCopies() {
  keeping = false
  try { localStorage.removeItem(PROFILE_KEY); Object.keys(localStorage).filter(k => /^ws-(sent-sets|warmed)/.test(k)).forEach(k => localStorage.removeItem(k)) } catch { /* fine */ }
  try { await caches.delete(CACHE) } catch { /* not supported */ }
}
