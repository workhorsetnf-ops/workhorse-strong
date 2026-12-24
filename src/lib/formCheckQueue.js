// Sends form check clips in the background (Update 215).
//
// Video is big and gym signal is bad, so a clip is stored on the phone first
// (IndexedDB) and uploaded from here, one at a time. Logging sets never waits
// on it. If it fails it stays put and is tried again when signal comes back,
// when the app is reopened, or when the client taps Retry.
//
// Retries can't double-send: each clip keeps one storage path for life, so a
// repeat upload answers "already exists" and a repeat row is found by its path.
import { FORM_BUCKET, clipExt, tagText } from './formChecks.js'

const DB = 'ws-form-checks', STORE = 'clips'
const RETRY_MS = 30000
const TIMEOUT_MS = 5 * 60 * 1000

// ---- storage on the phone (falls back to memory where it's blocked) ----
function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    let open
    try { open = globalThis.indexedDB.open(DB, 1) } catch (e) { return reject(e) }
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'id' })
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction(STORE, mode)
        const req = fn(tx.objectStore(STORE))
        tx.oncomplete = () => { db.close(); resolve(req?.result) }
        tx.onabort = tx.onerror = () => { db.close(); reject(tx.error) }
      } catch (e) { db.close(); reject(e) }
    }
  })
}
const put = rec => idb('readwrite', s => s.put(rec)).then(() => true, () => false)
const drop = id => idb('readwrite', s => s.delete(id)).catch(() => {})
const all = () => idb('readonly', s => s.getAll()).then(r => r || [], () => [])

// ---- what the screens see ----
let clips = []                    // newest last; includes the blob
let sb = null, uid = null, timer = null, running = null
const listeners = new Set()
function set(next) { clips = next; listeners.forEach(f => f()) }
const patch = (id, p) => set(clips.map(c => (c.id === id ? { ...c, ...p } : c)))
export const subscribeClips = f => { listeners.add(f); return () => listeners.delete(f) }
export const getClips = () => clips

const sentEvent = () => { try { window.dispatchEvent(new Event('ws-form-check-sent')) } catch { /* no window */ } }

export async function startQueue(client, userId) {
  sb = client
  if (uid !== userId) { uid = userId; set([]) }
  if (!uid) return
  const saved = (await all()).filter(r => r.client_id === userId)
  if (uid !== userId) return
  const known = new Set(clips.map(c => c.id))
  const add = saved.filter(r => !known.has(r.id)).map(r => ({ ...r, state: 'waiting' }))
  if (add.length) set([...add, ...clips])
  return flush()
}

// info: { client_id, exercise_id, exercise_name, set_number, logged_date, weight, reps, rir, notes }
export async function addClip(client, file, info) {
  sb = client; uid = info.client_id
  const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  const rec = { ...info, id, blob: file, type: file.type || 'video/mp4', path: `${info.client_id}/${id}.${clipExt(file)}`, at: new Date().toISOString() }
  set([...clips, { ...rec, state: 'waiting' }])
  const kept = await put(rec)
  if (!kept) patch(id, { memoryOnly: true })     // only safe while the app stays open; the screen says so
  flush()
  return id
}

export async function removeClip(id) {
  set(clips.filter(c => c.id !== id))
  await drop(id)
}
export function retryClips() {
  set(clips.map(c => (c.fatal ? c : { ...c, error: '' })))
  return flush()
}

export function flush() {
  if (running) return running
  running = run().catch(() => {}).finally(() => {
    running = null
    clearTimeout(timer)
    if (clips.some(c => !c.fatal)) timer = setTimeout(flush, RETRY_MS)
  })
  return running
}

async function run() {
  const tried = new Set()
  for (;;) {
    const c = clips.find(x => !x.fatal && !tried.has(x.id) && x.client_id === uid)
    if (!c) return
    tried.add(c.id)
    patch(c.id, { state: 'sending', error: '' })
    const res = await send(c)
    if (!clips.some(x => x.id === c.id)) continue      // removed while it was sending
    if (res.ok) { await removeClip(c.id); sentEvent() }
    else patch(c.id, { state: 'waiting', error: res.message, fatal: !!res.fatal })
  }
}

const withTimeout = p => {
  let t
  return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('Timed out')), TIMEOUT_MS) })]).finally(() => clearTimeout(t))
}

async function send(c) {
  try {
    const { error: upErr } = await withTimeout(sb.storage.from(FORM_BUCKET).upload(c.path, c.blob, { contentType: c.type }))
    if (upErr) {
      const code = String(upErr.statusCode || upErr.status || ''), msg = String(upErr.message || '')
      if (code === '413' || /maximum allowed size|too large/i.test(msg)) return { fatal: true, message: 'This clip is too big to send. Film in 1080p or trim it shorter.' }
      if (!(code === '409' || /already exists|duplicate/i.test(msg))) return { message: msg || 'Upload failed' }
    }
    // the video is up; if an earlier try also saved the row, we're done
    const { data: there, error: seeErr } = await sb.from('form_checks').select('id').eq('video_path', c.path).limit(1)
    if (seeErr) return { message: seeErr.message }
    if (there?.length) return { ok: true }
    return await saveRow(c)
  } catch (e) {
    return { message: e?.message || 'No signal' }
  }
}

const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null }
async function saveRow(c) {
  const base = { client_id: c.client_id, title: c.exercise_name || 'Form check', notes: c.notes || '', video_path: c.path }
  const tags = { exercise_id: c.exercise_id || null, exercise_name: c.exercise_name || null, set_number: c.set_number || null, logged_date: c.logged_date || null, weight: num(c.weight), reps: num(c.reps), rir: num(c.rir) }
  let { error } = await sb.from('form_checks').insert({ ...base, ...tags })
  // the coach deleted that exercise while the clip was waiting: keep the clip, drop the link
  if (error?.code === '23503') ({ error } = await sb.from('form_checks').insert({ ...base, ...tags, exercise_id: null }))
  // before migration_update215 is run: still send it, with the details in the title
  if (error && (error.code === '42703' || error.code === 'PGRST204')) ({ error } = await sb.from('form_checks').insert({ ...base, title: [base.title, tagText(c)].filter(Boolean).join(' · ') }))
  return error ? { message: error.message } : { ok: true }
}
