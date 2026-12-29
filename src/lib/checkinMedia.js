// Voice and video replies to a check-in (Update 202).
//
// The coach records straight from the app (phone or computer). The file goes to
// the private 'checkin-replies' bucket under the CLIENT's folder, so the client
// can play it and nobody else can, and it's listed on the check-in itself in
// checkins.feedback_media — it shows under their check-in like a written reply,
// rather than getting lost in Messages.
//
// A voice/video reply on a check-in that has no written reply yet counts as the
// reply: it sets coach_feedback to a short label and marks it done, so every
// "needs reply" badge, the client edit lock and the Check-ins page agree.

export const REPLY_BUCKET = 'checkin-replies'
export const MAX_SECONDS = { audio: 300, video: 180, screen: 300 }   // 5 min voice, 3 min video, 5 min screen
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024          // matches the bucket limit
export const VIDEO_BITRATE = 1_200_000                     // ~27 MB for a full 3 minutes
export const SCREEN_BITRATE = 2_000_000                    // text stays sharp; ~75 MB for a full 5 minutes

export const mediaLabel = kind => (kind === 'video' ? '🎥 Video reply' : '🎙 Voice reply')
export const isMediaLabel = text => ['🎥 Video reply', '🎙 Voice reply'].includes(String(text || '').trim())
export const asList = v => (Array.isArray(v) ? v : [])

// What to write to the check-in when a recording is added.
export function replyPatch(checkin, item) {
  const patch = { feedback_media: [...asList(checkin?.feedback_media), item] }
  if (!String(checkin?.coach_feedback || '').trim()) {
    patch.coach_feedback = mediaLabel(item.kind)
    patch.status = 'done'
  }
  return patch
}

// The best format this browser can record. Safari/iPhone records mp4,
// Chrome/Android/Firefox record webm.
export function pickMimeType(kind, isSupported = t => globalThis.MediaRecorder?.isTypeSupported?.(t)) {
  const options = kind === 'video'
    ? ['video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
  for (const t of options) { try { if (isSupported(t)) return t } catch { /* keep looking */ } }
  return ''
}
export function extFor(mime, kind) {
  const m = String(mime || '')
  if (m.includes('mp4')) return kind === 'audio' ? 'm4a' : 'mp4'
  if (m.includes('ogg')) return 'ogg'
  if (m.includes('quicktime')) return 'mov'
  return 'webm'
}
export const fmtSeconds = s => `${Math.floor((s || 0) / 60)}:${String(Math.round(s || 0) % 60).padStart(2, '0')}`

// Upload one recording into the client's folder. Returns { item } to list on
// whatever it's a reply to (check-in, workout comment, form check), or { error }.
export async function uploadRecording(sb, clientId, name, { blob, kind, mime, seconds, source }) {
  const type = mime || blob?.type || (kind === 'video' ? 'video/webm' : 'audio/webm')
  if (!blob || blob.size < 500) return { error: { message: 'That recording came out empty. Try again.' } }
  if (blob.size > MAX_UPLOAD_BYTES) return { error: { message: `That file is ${Math.round(blob.size / 1048576)} MB. The limit is 100 MB, so keep it shorter.` } }
  const path = `${clientId}/${name}-${Date.now()}.${extFor(type, kind)}`
  const { error: upErr } = await sb.storage.from(REPLY_BUCKET).upload(path, blob, { contentType: type.split(';')[0] })
  if (upErr) return { error: upErr }
  return { item: { kind, path, seconds: Math.round(seconds || 0) || null, at: new Date().toISOString(), ...(source === 'screen' ? { source: 'screen' } : {}) } }
}
export const dropRecording = (sb, item) => { sb.storage.from(REPLY_BUCKET).remove?.([item.path]) }   // don't leave an orphaned file behind

// Attach a recording to the check-in. Reads the check-in fresh first so two
// quick recordings never overwrite each other.
export async function sendReplyMedia(sb, checkin, rec) {
  const { item, error: upErr } = await uploadRecording(sb, checkin.client_id, checkin.id, rec)
  if (upErr) return { error: upErr }
  const { data: fresh } = await sb.from('checkins').select('id, coach_feedback, status, feedback_media').eq('id', checkin.id).maybeSingle()
  const patch = replyPatch(fresh || checkin, item)
  const { error } = await sb.from('checkins').update(patch).eq('id', checkin.id)
  if (error) {
    dropRecording(sb, item)
    return { error }
  }
  return { item, patch }
}
