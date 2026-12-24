// Road Warrior mode (Update 216): today's workout, done in a hotel.
//
// The client taps ✈️ Road on a workout and picks what they have:
//   road  hotel gym (dumbbells and a bench)
//   room  no gym at all (bodyweight, a band)
// Every lift that needs a real gym becomes one that doesn't, keeping the same
// sets, reps and effort, and it's logged in the same grid. Where the
// replacement comes from, first match wins:
//   1. the exercise itself, if it already works there
//   2. the swaps on the exercise in the Library (the coach's first, then the
//      AI-filled ones) that need nothing the hotel hasn't got
//   3. the program's home-gym version (Update 210), if that works there
//   4. a standard dumbbell / bodyweight version of the same movement
// If none fits, the exercise stays and says so.
import { normName } from './exmatch.js'
import { alternativesFor } from './swaps.js'
import { eventsOn } from './clientEvents.js'

export const ROAD_KITS = [['road', 'Hotel gym'], ['room', 'No gym']]
export const isRoad = gym => gym === 'road' || gym === 'room'

// ---------- what does an exercise need, judging by its name ----------
const GEAR = /\b(barbell|bb|smith|machine|cable|trap ?bar|hex ?bar|landmine|sled|prowler|ez ?bar|ssb|safety (squat )?bar|t ?bar|hammer strength|ghd|glute ham|rower|rope|plate loaded|pec deck|assault|echo bike)\b/
const DUMBBELL = /\b(db|dbs|dumbbells?|dumbells?|kb|kbs|kettlebells?|goblet)\b/
const BODY = /\b(bodyweight|bw|band|bands|banded|towel|doorway|wall)\b/
// movements that mean a rack, a stack or a bar unless the name says otherwise
const GYM_MOVE = /\b(leg press|hack|pendulum|belt squat|leg extensions?|leg curls?|hamstring curls?|pull ?downs?|push ?downs?|press ?downs?|preacher|back squats?|front squats?|box squats?|deadlifts?|rdls?|sldl|good mornings?|rack pulls?|bench press|bench|military|overhead press|ohp|push press|cleans?|snatch|rows?|pull ?ups?|chin ?ups?|dips?|hanging|captains chair|face ?pulls?|crossovers?|reverse hypers?|back extensions?|hyperextensions?|pull ?throughs?|adductions?|abductions?|box jumps?|med(icine)? balls?|slams?|ab wheel|calf raises?|calves|squats?)\b/
const BODY_MOVE = /\b(push ?ups?|planks?|lunges?|split squats?|step ?ups?|glute bridges?|burpees?|squat jumps?|jump squats?|broad jumps?|pogos?|pogo hops?|bounds?|hops?|skips?|dead ?bugs?|bird ?dogs?|hollow|mountain climbers?|leg raises?|crunch(es)?|sit ?ups?|v ?ups?|russian twists?|sissy squats?|wall sits?|nordics?|air squats?|clamshells?|copenhagens?|bear crawls?|handstands?|inverted rows?)\b/
const DB_MOVE = /\b(curls?|lateral raises?|side raises?|front raises?|rear delts?|reverse fl(y|ys|ies|yes)|fl(y|ys|ies|yes)|skull ?crushers?|kickbacks?|triceps? extensions?|shoulder press|arnold|farmers?|suitcase|carr(y|ies)|hip thrusts?|shrugs?|pullovers?)\b/

// -> 'gym' | 'db' (dumbbells) | 'body' (nothing, or a band) | 'unknown'
export function needs(name) {
  const n = normName(name)
  if (!n) return 'unknown'
  if (GEAR.test(n)) return 'gym'
  if (DUMBBELL.test(n)) return 'db'
  if (BODY.test(n)) return 'body'
  if (/\bsingle leg (rdl|romanian deadlift|deadlift)s?\b/.test(n)) return 'db'
  if (/\b(hanging|pull ?ups?|chin ?ups?|med(icine)? balls?)\b/.test(n)) return 'gym'
  if (BODY_MOVE.test(n)) return 'body'
  if (GYM_MOVE.test(n)) return 'gym'
  if (DB_MOVE.test(n)) return 'db'
  return 'unknown'
}
export function worksAt(name, gym) {
  const k = needs(name)
  return k === 'body' || (gym === 'road' && k === 'db')
}

// ---------- the standard version of a movement ----------
// [what the program says, hotel gym, no gym]. First match wins, so the specific
// ones sit above the general ones. These are Anthony's to edit.
export const STANDARD = [
  [/\b(leg curls?|hamstring curls?|ghd|glute ham|nordics?)\b/, 'DB Hamstring Curl', 'Towel Slide Leg Curl'],
  [/\bleg extensions?\b/, 'Heels-Elevated Goblet Squat', 'Heels-Elevated Bodyweight Squat'],
  [/\b(calf|calves)\b/, 'Single-Leg DB Calf Raise', 'Single-Leg Bodyweight Calf Raise'],
  [/\b(hip thrusts?|glute bridges?)\b/, 'DB Hip Thrust', 'Single-Leg Glute Bridge'],
  [/\b(box jumps?|jumps?)\b/, 'Squat Jump', 'Squat Jump'],
  [/\b(med(icine)? balls?|slams?|throws?)\b/, 'Explosive Push-Up', 'Explosive Push-Up'],
  [/\b(cleans?|snatch|high pulls?)\b(?!.*\b(rdls?|deadlifts?|rows?)\b)/, 'DB Power Clean', 'Squat Jump'],
  [/\b(deadlifts?|rdls?|sldl|good mornings?|rack pulls?|back extensions?|hyperextensions?|reverse hypers?|pull ?throughs?)\b/, 'DB Romanian Deadlift', 'Single-Leg RDL (Bodyweight)'],
  [/\b(adductions?)\b/, 'Copenhagen Plank', 'Copenhagen Plank'],
  [/\b(abductions?)\b/, 'Side-Lying Clamshell', 'Side-Lying Clamshell'],
  [/\b(lunges?|split squats?|step ?ups?)\b/, 'DB Reverse Lunge', 'Reverse Lunge'],
  [/\b(squats?|leg press|hack|pendulum)\b/, 'Goblet Squat', 'Bodyweight Bulgarian Split Squat'],
  [/\b(face ?pulls?|rear delts?|reverse (fly|flys|flies|flyes|pec deck))\b/, 'DB Rear Delt Fly', 'Prone Y-Raise (Bodyweight)'],
  [/\b(fl(y|ys|ies|yes)|pec deck|crossovers?)\b/, 'DB Chest Fly', 'Wide Push-Up'],
  [/\b(lateral raises?|side raises?)\b/, 'DB Lateral Raise', 'Pike Push-Up'],
  [/\bupright rows?\b/, 'DB Upright Row', 'Pike Push-Up'],
  [/\b(pull ?downs?|pull ?ups?|chin ?ups?|chins|pullovers?)\b/, 'DB Pullover', 'Doorway Row'],
  [/\brows?\b/, 'One-Arm DB Row', 'Doorway Row'],
  [/\bincline\b.*\bpress\b/, 'Incline DB Press', 'Feet-Elevated Push-Up'],
  [/\b(dips?|close grip (bench|press).*)\b/, 'Close-Grip DB Press', 'Close-Grip Push-Up'],
  [/\b(overhead press|ohp|shoulder press|military|push press|landmine press|arnold)\b/, 'DB Shoulder Press', 'Pike Push-Up'],
  [/\b(triceps?|skull ?crushers?|push ?downs?|press ?downs?|kickbacks?)\b/, 'DB Overhead Triceps Extension', 'Close-Grip Push-Up'],
  [/\b(bench|chest press|press)\b/, 'DB Bench Press', 'Push-Up'],
  [/\b(curls?|preacher)\b/, 'DB Curl', 'Towel Curl'],
  [/\bshrugs?\b/, 'DB Shrug', null],
  [/\b(crunch(es)?|hanging|leg raises?|knee raises?|ab wheel|captains chair)\b/, 'Lying Leg Raise', 'Lying Leg Raise'],
  [/\b(pallof|farmers?|suitcase|carr(y|ies))\b/, 'DB Suitcase Carry', 'Side Plank'],
]
export function standardFor(name, gym) {
  const n = normName(name)
  const hit = STANDARD.find(([re]) => re.test(n))
  return hit ? (gym === 'room' ? hit[2] : hit[1]) : null
}

// Every replacement that works, best first: [{ id, name }] (id null = not in
// the Library, so no video).
export function roadOptions(ex, gym, library = [], alts = []) {
  const out = [], seen = new Set([normName(ex.name)])
  const add = o => { const k = normName(o?.name); if (k && !seen.has(k)) { seen.add(k); out.push(o) } }
  // coach-picked swaps first, then the AI-filled ones
  const auto = (alts || []).filter(a => a.source === 'auto'), mine = (alts || []).filter(a => a.source !== 'auto')
  for (const set of [mine, auto]) alternativesFor(ex.name, library, set).filter(o => worksAt(o.name, gym)).forEach(add)
  if (ex.alt_name && worksAt(ex.alt_name, gym)) add({ id: ex.alt_library_id || null, name: String(ex.alt_name).trim() })
  const std = standardFor(ex.name, gym)
  if (std) add(library.find(l => normName(l.name) === normName(std)) || { id: null, name: std })
  return out
}

// A % of a barbell max means nothing on hotel dumbbells, so %-based lifts turn
// into "same reps, 2 left in the tank" on the road.
const ROAD_RIR = '2'
export function dropPercent(ex) {
  if (ex.progression_type !== 'percent') return ex
  return {
    ...ex, progression_type: 'rir', rir: ROAD_RIR,
    week_targets: Array.isArray(ex.week_targets) ? ex.week_targets.map(w => (w ? {
      ...w, target: ROAD_RIR,
      ...(Array.isArray(w.setRows) ? { setRows: w.setRows.map(r => ({ ...r, target: ROAD_RIR, rir: undefined })) } : {}),
    } : w)) : ex.week_targets,
  }
}

// The whole workout as it looks on the road. Two lifts never turn into the same
// exercise unless there's nothing else to give them.
export function roadWorkout(exs, gym, { library = [], alts = [] } = {}) {
  if (!isRoad(gym)) return exs
  const label = ROAD_KITS.find(([k]) => k === gym)[1]
  const stays = ex => ex.kind === 'conditioning' || worksAt(ex.name, gym)
  const used = new Set((exs || []).filter(stays).map(ex => normName(ex.name)))
  return (exs || []).map(ex => {
    if (stays(ex)) return ex
    const options = roadOptions(ex, gym, library, alts)
    const pick = options.find(o => !used.has(normName(o.name))) || options[0]
    if (!pick) return { ...ex, roadStuck: true }
    used.add(normName(pick.name))
    const lib = library.find(l => l.id === pick.id) || {}
    return { ...dropPercent(ex), name: pick.name, video_url: lib.video_url || '', icon_url: lib.icon_url || null,
      based_on_lift: ex.based_on_lift || ex.name, gymFrom: ex.name, gymLabel: label, road: gym }
  })
}

// A one-day swap belongs to the version of the workout it was made on: one made
// at the gym (cable row -> machine row) must not come along to the hotel, and
// one made at the hotel must not show at the gym.
export function swapForPlace(swap, shown, base, gym, options) {
  if (!swap) return null
  if (isRoad(gym)) return normName(swap.from_name) === normName(shown.name) ? swap : null
  if (normName(swap.from_name) === normName(base.name) || normName(swap.from_name) === normName(shown.name)) return swap
  const roadNames = ROAD_KITS.map(([g]) => roadWorkout([base], g, options)[0]).filter(x => x.gymFrom).map(x => normName(x.name))
  return roadNames.includes(normName(swap.from_name)) ? null : swap
}

// ---------- which place a workout opens on ----------
// Road Warrior never sticks: next week at home opens on the normal program. It
// only carries to the next workout of the SAME trip on the client's calendar.
// rows: session_gyms. Returns 'road' | 'room' | null (null = not on the road).
export function roadPick(rows, dayId, date, events) {
  const exact = (rows || []).find(r => r.day_id === dayId && r.session_date === date)
  if (exact) return isRoad(exact.gym) ? exact.gym : null
  const trips = eventsOn(events, date)
  if (!trips.length) return null
  const last = (rows || []).filter(r => r.session_date <= date && trips.some(e => r.session_date >= e.start_date && r.session_date <= e.end_date))
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))[0]
  return last && isRoad(last.gym) ? last.gym : null
}
export const homeRows = rows => (rows || []).filter(r => !isRoad(r.gym))

// "Last time" and History compare like with like. On the road, a replaced lift
// only sees sets logged under that same replacement. At the gym, sets logged on
// a road day under another exercise are left out, so 60 lb hotel dumbbells never
// become the suggestion for a barbell.
// rows: session_gyms; dayId: the workout on screen.
export function logsForRoad(logs, shown, gym, rows, dayId) {
  const nameById = Object.fromEntries((shown || []).map(ex => [ex.id, normName(ex.name)]))
  if (isRoad(gym)) {
    const replaced = new Set((shown || []).filter(ex => ex.road).map(ex => ex.id))
    return (logs || []).filter(l => !replaced.has(l.exercise_id) || normName(l.exercise_name) === nameById[l.exercise_id])
  }
  const roadDates = new Set((rows || []).filter(r => r.day_id === dayId && isRoad(r.gym)).map(r => r.session_date))
  if (!roadDates.size) return logs || []
  return (logs || []).filter(l => !roadDates.has(l.logged_date || String(l.logged_at || '').slice(0, 10)) || normName(l.exercise_name) === nameById[l.exercise_id])
}
