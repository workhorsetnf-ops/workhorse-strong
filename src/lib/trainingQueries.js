// The questions the Train page asks the database (Update 218). They live here
// so warmWorkouts() can ask EXACTLY the same ones ahead of time: the saved
// copies used with no signal are looked up by the request itself.
import { resolveAssignment } from './weeks.js'
import { loadProgramSchedule } from './conditioning.js'

export const assignmentQ = (sb, clientId) => sb.from('program_assignments')
  .select('*, programs(id, name, notes, weeks, main_gym_label, alt_gym_label)').eq('client_id', clientId).maybeSingle()
export const blocksQ = (sb, programId) => sb.from('program_blocks').select('*').eq('program_id', programId).order('position')
export const blockDaysQ = (sb, blockId) => sb.from('program_days').select('*').eq('block_id', blockId).order('day_number').order('position')
export const blockRotationsQ = (sb, blockId) => sb.from('program_rotations').select('*').eq('block_id', blockId).order('position')
export const exercisesQ = (sb, dayId) => sb.from('program_exercises').select('*').eq('day_id', dayId).order('position')
export const exerciseLogsQ = (sb, clientId, ids) => sb.from('workout_logs')
  .select('exercise_id, exercise_name, set_number, weight, reps, rir, logged_date, logged_at')
  .eq('client_id', clientId).in('exercise_id', ids).order('logged_at', { ascending: false }).limit(600)
export const maxesQ = (sb, clientId) => sb.from('client_maxes').select('*').eq('client_id', clientId)
export const movesQ = (sb, clientId) => sb.from('session_moves').select('*').eq('client_id', clientId)
export const libraryQ = sb => sb.from('exercise_library').select('id, name, video_url, icon_url')
export const alternativesQ = sb => sb.from('exercise_alternatives').select('*')
export const blockSwapsQ = (sb, clientId) => sb.from('exercise_block_swaps').select('*').eq('client_id', clientId)

const EVERY_H = 6
// Load every workout of the current block once in a while, in the background,
// so any of them opens with no signal, not just the ones already looked at.
export async function warmWorkouts(sb, clientId, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  const k = 'ws-warmed:' + clientId
  try { if (now - Number(storage.getItem(k) || 0) < EVERY_H * 36e5) return false } catch { return false }
  const { data: a, error } = await assignmentQ(sb, clientId)
  if (error || !a) return false
  const { data: blocks } = await blocksQ(sb, a.program_id)
  const block = resolveAssignment(a, blocks || []).block
  await Promise.all([loadProgramSchedule(sb, clientId), maxesQ(sb, clientId), movesQ(sb, clientId), libraryQ(sb), alternativesQ(sb), blockSwapsQ(sb, clientId)])
  if (block) {
    const [{ data: days }] = await Promise.all([blockDaysQ(sb, block.id), blockRotationsQ(sb, block.id)])
    for (const d of days || []) {   // one at a time: this must never slow down what's on screen
      const { data: exs } = await exercisesQ(sb, d.id)
      const ids = (exs || []).map(e => e.id)
      if (ids.length) await exerciseLogsQ(sb, clientId, ids)
    }
  }
  try { storage.setItem(k, String(now)) } catch { /* will just run again */ }
  return true
}
