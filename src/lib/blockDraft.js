// Load a block and build the next one from it. Shared by the full review
// screen (NextBlockBuilder) and the one-tap "Approve" on Coach Home's
// Programs ending card, so both make exactly the same block.
import { findInLibrary, withLibrary } from './parse'
import { nextExercise, nextBlockName, rolloverStart, DEFAULT_STEP } from './nextBlock'
import { mondayOf, localDateStr } from './weeks'
import { blockSwapCarry } from './swaps'

const lifting = d => (d.track || 'exercise') === 'exercise'

// -> { days, exs: {dayId: [ex]}, rots, carry: {exId: {alt_name, reason}} }
export async function loadBlockSource(sb, block, clientIds = []) {
  const [{ data: d, error: de }, { data: r }] = await Promise.all([
    sb.from('program_days').select('*').eq('block_id', block.id).order('day_number').order('position'),
    sb.from('program_rotations').select('*').eq('block_id', block.id).order('position'),
  ])
  if (de) throw new Error(de.message)
  const ids = (d || []).map(x => x.id)
  const { data: e, error: ee } = ids.length ? await sb.from('program_exercises').select('*').in('day_id', ids).order('position') : { data: [] }
  if (ee) throw new Error(ee.message)
  const exs = {}
  for (const x of e || []) (exs[x.day_id] ||= []).push(x)
  // clients who kept a swap all block (no equipment etc.): start the new block with it
  let carry = {}
  const exIds = (e || []).map(x => x.id)
  if (exIds.length && clientIds.length) {
    const { data: bs, error: bse } = await sb.from('exercise_block_swaps').select('*').in('exercise_id', exIds).in('client_id', clientIds)
    carry = bse ? {} : blockSwapCarry(bs, clientIds)
  }
  return { days: d || [], exs, rots: r || [], carry }
}

// exId -> { row } | { error }
export function buildRows(exs, plan, weeks, oldWeeks, step = DEFAULT_STEP) {
  const out = {}
  for (const list of Object.values(exs)) for (const ex of list) out[ex.id] = nextExercise(ex, plan[ex.id] || {}, weeks, oldWeeks, step)
  return out
}

// Starting plan: carried block-long swaps pre-filled as the new name.
export const planFromCarry = carry => Object.fromEntries(Object.entries(carry || {}).map(([id, c]) => [id, { name: c.alt_name }]))

// Writes the new block right after `block`. Returns the new block row.
export async function createNextBlock(sb, { program, block, blocks, src, built, plan = {}, name, weeks, libIndex, manual = [], roll = true }) {
  const { days, exs, rots } = src
  const order = [...blocks].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
  const at = order.findIndex(b => b.id === block.id) + 1
  // make room right after the source block
  for (const b of order.slice(at).reverse()) await sb.from('program_blocks').update({ position: (b.position ?? 0) + 1 }).eq('id', b.id)
  const { data: nb, error: be } = await sb.from('program_blocks').insert({ program_id: program.id, name: (name || '').trim() || nextBlockName(block.name, blocks.length), weeks, position: (block.position ?? 0) + 1 }).select().single()
  if (be || !nb) throw new Error(be?.message || 'Could not create the block')
  const rotMap = {}
  for (const r of rots) {
    const { data: nr } = await sb.from('program_rotations').insert({ block_id: nb.id, name: r.name, position: r.position }).select().single()
    if (nr) rotMap[r.id] = nr.id
  }
  for (const d of days) {
    const { id, block_id, created_at, ...rest } = d
    const { data: nd, error: de } = await sb.from('program_days').insert({ ...rest, block_id: nb.id, rotation_id: d.rotation_id ? rotMap[d.rotation_id] || null : null }).select().single()
    if (de || !nd) throw new Error(de?.message || 'Could not copy a day')
    const rows = (exs[d.id] || []).map(ex => {
      let row = lifting(d) ? built[ex.id].row : { ...ex }
      const p = plan[ex.id] || {}
      const newName = (p.name ?? ex.name).trim()
      if (lifting(d) && newName && newName !== ex.name) {
        row = withLibrary({ ...row, name: newName, video_url: '', icon_url: null, notes: '' }, libIndex ? findInLibrary(libIndex, newName) : null)
      }
      const { id: _i, day_id, created_at: _c, ...copy } = row
      return { ...copy, day_id: nd.id }
    })
    if (rows.length) {
      const { error: ee } = await sb.from('program_exercises').insert(rows)
      if (ee) throw new Error(ee.message)
    }
  }
  const total = order.reduce((s, b) => s + (Number(b.weeks) || 0), 0) + weeks
  await sb.from('programs').update({ weeks: total }).eq('id', program.id)
  // manual-week clients: keep their place, switch to automatic so they roll on
  if (roll && manual.length) {
    const monday = mondayOf(localDateStr())
    for (const a of manual) {
      await sb.from('program_assignments').update({ week_mode: 'auto', start_date: rolloverStart(a, order, monday) }).eq('id', a.id)
    }
  }
  return nb
}
