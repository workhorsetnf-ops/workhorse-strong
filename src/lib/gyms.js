// Gym versions (Update 210): one program, two places to train.
// Each program exercise can name what to do instead at the second gym
// (alt_name). The client taps which gym they're at when they open a workout;
// sets, reps, RIR and the weekly progression stay exactly as programmed, only
// the exercise changes. A client's own one-tap swap still sits on top of that.
import { normName } from './exmatch.js'

export const DEFAULT_LABELS = { main: 'Main gym', alt: 'Home gym' }

export function gymLabels(program) {
  return {
    main: String(program?.main_gym_label || '').trim() || DEFAULT_LABELS.main,
    alt: String(program?.alt_gym_label || '').trim() || DEFAULT_LABELS.alt,
  }
}

// Has a second-gym version that is actually a different exercise.
export function hasAlt(ex) {
  const alt = String(ex?.alt_name || '').trim()
  return !!alt && ex?.kind !== 'conditioning' && normName(alt) !== normName(ex?.name)
}

// The toggle only shows on a workout where at least one exercise changes.
export const dayHasGymVersions = exs => (exs || []).some(hasAlt)

// The exercise as it should look at `gym`. Media comes from the library row
// for the home exercise, never the main exercise's video.
export function applyGym(ex, gym, libById = {}, label = DEFAULT_LABELS.alt) {
  if (gym !== 'alt' || !hasAlt(ex)) return ex
  const lib = (ex.alt_library_id && libById[ex.alt_library_id]) || {}
  return {
    ...ex,
    name: String(ex.alt_name).trim(),
    video_url: lib.video_url || '',
    icon_url: lib.icon_url || null,
    notes: String(ex.alt_notes || '').trim() || ex.notes,
    based_on_lift: ex.based_on_lift || ex.name,
    gymFrom: ex.name,
    gymLabel: label,
  }
}

// Which gym a workout opens on: what was picked for this workout on this date,
// otherwise whichever gym the client picked most recently (people tend to stay
// put for a stretch), otherwise the main gym.
// rows: session_gyms for this client, any order.
export function pickGym(rows, dayId, date) {
  const list = rows || []
  const exact = list.find(r => r.day_id === dayId && r.session_date === date)
  if (exact) return exact.gym === 'alt' ? 'alt' : 'main'
  const latest = [...list].sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))[0]
  return latest?.gym === 'alt' ? 'alt' : 'main'
}

// "Last time" and History for an exercise with a home version only count sets
// logged under the exercise now on screen, so a home dumbbell press doesn't
// show last week's barbell bench numbers. Exercises without a home version
// keep every log, exactly as before.
// logs: workout_logs rows with exercise_id + exercise_name.
// shown: the exercises as displayed (after gym + swaps), each with id + name.
// base:  the programmed exercises (to know which ones have a home version).
export function logsForGym(logs, shown, base) {
  const versioned = new Set((base || []).filter(hasAlt).map(ex => ex.id))
  if (!versioned.size) return logs || []
  const nameById = Object.fromEntries((shown || []).map(ex => [ex.id, normName(ex.name)]))
  return (logs || []).filter(l => !versioned.has(l.exercise_id) || normName(l.exercise_name) === nameById[l.exercise_id])
}
