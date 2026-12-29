// Form checks filmed from the workout logger (Update 215). Pure helpers shared
// by the client's exercise cards, their past form checks and the coach's page.
import { nameKey } from './prs.js'

export const FORM_BUCKET = 'form-checks'
export const MAX_CLIP_SECONDS = 30
const GRACE_SECONDS = 2                              // a "30 second" clip is often 30.6
export const MAX_CLIP_BYTES = 100 * 1024 * 1024      // matches the bucket limit

// Why a clip can't be sent, or '' if it's fine. seconds 0 = couldn't tell, so let it through.
export function clipProblem({ type, size, seconds, name }) {
  if (!String(type || '').startsWith('video/') && !/\.(mov|mp4|m4v|webm|3gp)$/i.test(name || '')) return 'That’s not a video. Pick or film a clip.'
  if (!size) return 'That video came out empty. Try again.'
  if (seconds > MAX_CLIP_SECONDS + GRACE_SECONDS) return `That clip is ${Math.round(seconds)} seconds. Trim it to ${MAX_CLIP_SECONDS} or less, then pick it again.`
  if (size > MAX_CLIP_BYTES) return `That clip is ${Math.round(size / 1048576)} MB and the limit is 100 MB. Film in 1080p instead of 4K, or trim it shorter.`
  return ''
}

export function clipExt({ type, name }) {
  const fromName = String(name || '').match(/\.([a-z0-9]{2,5})$/i)?.[1]
  if (fromName) return fromName.toLowerCase()
  const t = String(type || '')
  return t.includes('quicktime') ? 'mov' : t.includes('webm') ? 'webm' : 'mp4'
}

const has = v => v !== null && v !== undefined && v !== ''

// "Set 2 · 315 × 3 · RIR 2" with whatever is known
export function tagText(c) {
  const out = []
  if (has(c?.set_number)) out.push(`Set ${c.set_number}`)
  if (has(c?.weight) && has(c?.reps)) out.push(`${c.weight} × ${c.reps}`)
  else if (has(c?.weight)) out.push(String(c.weight))
  else if (has(c?.reps)) out.push(`${c.reps} reps`)
  if (has(c?.rir)) out.push(`RIR ${c.rir}`)
  return out.join(' · ')
}
export const checkName = c => c?.exercise_name || c?.title || 'Form check'

// The day it was filmed (falls back to when it was sent, for older clips)
export function checkDay(c) {
  const d = c?.logged_date ? new Date(c.logged_date + 'T00:00:00') : new Date(c?.created_at)
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

const setKey = r => `${r.client_id}|${r.exercise_id}|${r.set_number}|${r.logged_date}`

// Lay the numbers logged for each set over the clip, so a client who films
// first and logs after (or fixes a typo) still shows the right weight.
export function withSetNumbers(items, logs) {
  const by = new Map((logs || []).map(l => [setKey(l), l]))
  return (items || []).map(c => {
    const l = c.exercise_id && c.set_number ? by.get(setKey(c)) : null
    return l && (has(l.weight) || has(l.reps)) ? { ...c, weight: l.weight, reps: l.reps, rir: l.rir } : c
  })
}

export async function loadSetNumbers(sb, items) {
  const tagged = (items || []).filter(c => c.exercise_id && c.set_number && c.logged_date)
  const uniq = f => [...new Set(tagged.map(f))]
  if (!tagged.length) return items || []
  const logs = []
  const exIds = uniq(c => c.exercise_id), dates = uniq(c => c.logged_date), clients = uniq(c => c.client_id)
  for (let i = 0; i < exIds.length; i += 40) {
    const { data } = await sb.from('workout_logs').select('client_id, exercise_id, set_number, logged_date, weight, reps, rir')
      .in('exercise_id', exIds.slice(i, i + 40)).in('logged_date', dates).in('client_id', clients)
    logs.push(...(data || []))
  }
  return withSetNumbers(items, logs)
}

// Every clip of this lift, newest first. Matched by name, so feedback follows
// the lift into the next block, where the exercise has a new id.
export function checksForExercise(items, name) {
  const k = nameKey(name)
  return k ? (items || []).filter(c => nameKey(c.exercise_name) === k) : []
}

// The most recent thing the coach said about this lift: { check, comment } or null
export function latestFeedback(checks, clientId) {
  let best = null
  for (const check of checks || []) for (const comment of check.comments || []) {
    if (comment.sender_id === clientId) continue
    if (!best || comment.created_at > best.comment.created_at) best = { check, comment }
  }
  return best
}

export const hasUnread = (check, clientId) => (check?.comments || []).some(c => c.sender_id !== clientId && !c.read_at)

// Videos waiting on the coach: not reviewed yet, or the client wrote back and the
// coach hasn't opened it or answered since. The menu badge and the Pending list
// both use this, so they can't disagree (Update 244). Archived clients don't count.
export async function formChecksWaiting(sb, me) {
  const [{ data: fresh }, { data: unread }, { data: clients }] = await Promise.all([
    sb.from('form_checks').select('id, client_id').eq('reviewed', false),
    sb.from('form_check_comments').select('form_check_id, created_at').neq('sender_id', me).is('read_at', null),
    sb.from('profiles').select('id').eq('role', 'client').neq('status', 'exited'),
  ])
  const active = new Set((clients || []).map(c => c.id))
  const replies = new Set(), ids = [...new Set((unread || []).map(c => c.form_check_id))]
  for (let i = 0; i < ids.length; i += 100) {
    const some = ids.slice(i, i + 100)
    const [{ data: checks }, { data: mine }] = await Promise.all([
      sb.from('form_checks').select('id, client_id').in('id', some),
      sb.from('form_check_comments').select('form_check_id, created_at').eq('sender_id', me).in('form_check_id', some),
    ])
    const known = new Set((checks || []).filter(c => active.has(c.client_id)).map(c => c.id))
    for (const c of unread) {
      if (known.has(c.form_check_id) && !(mine || []).some(m => m.form_check_id === c.form_check_id && m.created_at > c.created_at)) replies.add(c.form_check_id)
    }
  }
  const all = new Set([...(fresh || []).filter(c => active.has(c.client_id)).map(c => c.id), ...replies])
  return { replies, count: all.size }
}

// Has the "film this" request been met for this session? Clips still on the phone count.
export const filmedToday = (rows, exerciseId, date) => (rows || []).some(r => r.exercise_id === exerciseId && r.logged_date === date)
