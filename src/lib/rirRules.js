// Anthony's RIR rules, applied the same way across every program.
//
//   Heavy hinge (deadlift, RDL, good morning, rack pull):  2, 2, then 1 for the rest
//   Barbell squat (back, front, safety bar, box, pause):   2, 2, then 1 for the rest
//     -> never to 0 on lifts that could cause injury
//   Everything else:                                       2, 1, 1, then 0 for the rest
//   Plyos / speed / Olympic lifts:                         3-5 reps, far from failure
//                                                          (RIR 4+), max intent
//
// Each new block starts back at RIR 2; block-to-block progress comes from load.
// Sets and reps are kept as written. Per-set work (top set + back-offs) keeps
// its spacing: a back-off written 1 RIR easier than the top set stays 1 easier.
// % based lifts (load prescribed) and conditioning / timed / distance work are
// left alone.
import { setTargets } from './weeks'

export const PLYO_TARGET = '4+'
export const PLYO_REPS = '3-5'

const PLYO = /\b(jumps?|jumping|hops?|bounds?|bounding|plyo\w*|throws?|toss(es)?|slams?|sprints?|pogos?|depth drops?|clap|speed|explosive|chest pass|skaters?|power (clean|snatch|jerk)|hang (clean|snatch)|cleans?|snatch(es)?|split jerks?|push jerks?)\b/i
const NOT_PLYO = /\b(jumping jacks?|jump rope|rope)\b/i
const HINGE = /\b(dead ?lifts?|dls?|rdls?|romanian|stiff[- ]?legg?(ed)?|sldl|good ?mornings?|rack pulls?|block pulls?)\b/i
const SQUAT = /\bsquats?\b/i
const NOT_SQUAT = /\b(split|goblet|hack|bulgarian|sissy|pistol|cossack|lateral|cyclist|landmine|belt|smith|pendulum|leg press|wall|bodyweight|air|jump|jumping|sumo deadlift)\b/i

// 'plyo' | 'hinge' | 'squat' | 'other' | null (null = rules don't apply)
export function classify(ex) {
  if (!ex || ex.kind === 'conditioning') return null
  if ((ex.metric || 'reps') !== 'reps') return null
  const name = String(ex.name || '')
  const plyoName = name.replace(/\b(snatch|clean)[- ]grip\b/gi, '') // snatch-grip RDL is a hinge
  if (PLYO.test(plyoName) && !NOT_PLYO.test(name)) return 'plyo'
  if (ex.progression_type === 'percent') return null
  if (HINGE.test(name)) return 'hinge'
  if (SQUAT.test(name) && !NOT_SQUAT.test(name)) return 'squat'
  return 'other'
}

export const CLASS_LABEL = { plyo: 'Plyo / speed', hinge: 'Heavy hinge', squat: 'Squat', other: 'Other lifts' }

// RIR for absolute week w (1-based) of a block.
export function ruleRir(cls, w) {
  if (cls === 'hinge' || cls === 'squat') return w <= 2 ? 2 : 1
  if (cls === 'other') return w === 1 ? 2 : w <= 3 ? 1 : 0
  return null
}

const mid = t => {
  const m = String(t ?? '').trim().match(/^(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?$/)
  return m ? (Number(m[1]) + Number(m[2] ?? m[1])) / 2 : null
}
const fmt = v => (Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10))

// The week entry to build week w from: that week if it exists, else the
// nearest earlier one, else the exercise's base fields.
function sourceWeek(ex, w) {
  const wts = Array.isArray(ex.week_targets) ? ex.week_targets : []
  for (let k = w - 1; k >= 0; k--) if (wts[k] && Number(wts[k].sets) > 0) return wts[k]
  const first = wts.find(x => x && Number(x.sets) > 0)
  return first || { sets: Number(ex.sets) || 3, reps: ex.reps || '8-12', target: ex.rir ?? '' }
}

// ex: a program_exercises row; weeks: how many weeks the block has.
// Returns null when the rules don't apply, otherwise
// { cls, patch: { week_targets, rir, reps, progression_type }, changed }.
export function applyRules(ex, weeks) {
  const cls = classify(ex)
  if (!cls) return null
  const N = Math.max(1, Number(weeks) || 1)
  const type = cls === 'plyo' ? 'rir' : ex.progression_type || 'rir'
  // RIR -> the target string in this exercise's own scale
  const out = r => (type === 'rpe' ? fmt(Math.min(10, 10 - r)) : fmt(Math.max(0, r)))
  // a written target -> "reps left"
  const left = t => { const m = mid(t); return m === null ? null : type === 'rpe' ? 10 - m : m }

  const week_targets = Array.from({ length: N }, (_, i) => {
    const w = i + 1
    const src = sourceWeek(ex, w)
    const sets = Number(src.sets) || Number(ex.sets) || 3
    if (cls === 'plyo') return { sets, reps: PLYO_REPS, target: PLYO_TARGET }
    const r = ruleRir(cls, w)
    const entry = { sets, reps: String(src.reps ?? ex.reps ?? '8-12'), target: out(r) }
    if (Array.isArray(src.setRows) && src.setRows.length) {
      const rows = setTargets(src, ex)
      const top = left(rows[0]?.target)
      const setRows = rows.map(row => {
        const l = left(row.target)
        const off = top === null || l === null ? 0 : Math.max(0, l - top) // back-offs stay easier, never harder
        return { reps: String(row.reps ?? entry.reps), target: out(r + off) }
      })
      if (setRows.some(x => x.reps !== entry.reps || x.target !== entry.target)) entry.setRows = setRows
    }
    return entry
  })
  const patch = {
    week_targets,
    rir: week_targets[0].target,
    reps: week_targets[0].reps,
    sets: week_targets[0].sets,
    progression_type: type,
  }
  const before = JSON.stringify({ w: normWeeks(ex.week_targets, N), rir: String(ex.rir ?? ''), reps: String(ex.reps ?? ''), t: ex.progression_type || 'rir' })
  const after = JSON.stringify({ w: normWeeks(week_targets, N), rir: patch.rir, reps: patch.reps, t: type })
  return { cls, patch, changed: before !== after }
}

function normWeeks(wts, N) {
  const a = Array.isArray(wts) ? wts : []
  return Array.from({ length: N }, (_, i) => {
    const x = a[i]
    if (!x) return null
    const o = { sets: Number(x.sets) || 0, reps: String(x.reps ?? ''), target: String(x.target ?? '') }
    if (Array.isArray(x.setRows) && x.setRows.length) o.setRows = x.setRows.map(r => ({ reps: String(r.reps ?? ''), target: String(r.target ?? '') }))
    return o
  })
}

// Convenience for insert paths: the row with the rules applied (or as is).
export function withRules(row, weeks) {
  const r = applyRules(row, weeks)
  return r ? { ...row, ...r.patch } : row
}

// Every exercise in every block that the rules would change, for the preview.
// -> [{ program, block, day, ex, cls, patch }]
export function rulesChanges({ programs, blocks, days, exercises }) {
  const blockBy = Object.fromEntries(blocks.map(b => [b.id, b]))
  const progBy = Object.fromEntries(programs.map(p => [p.id, p]))
  const dayBy = Object.fromEntries(days.filter(d => (d.track || 'exercise') === 'exercise').map(d => [d.id, d]))
  const out = []
  for (const ex of exercises) {
    const day = dayBy[ex.day_id]; if (!day) continue
    const block = blockBy[day.block_id]; if (!block) continue
    const program = progBy[block.program_id]; if (!program) continue
    const r = applyRules(ex, Number(block.weeks) || 4)
    if (r?.changed) out.push({ program, block, day, ex, cls: r.cls, patch: r.patch })
  }
  const pos = id => blockBy[id]?.position ?? 0
  return out.sort((a, b) => String(a.program.name).localeCompare(String(b.program.name)) || pos(a.block.id) - pos(b.block.id) ||
    (a.day.day_number - b.day.day_number) || (a.ex.position ?? 0) - (b.ex.position ?? 0))
}
