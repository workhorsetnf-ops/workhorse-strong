// Uprising programs that keep going on their own (Update 229).
//
// A group program is a 6-week cycle (e.g. Wave 1 + Wave 2, 3 weeks each).
// Members on automatic weeks roll from block to block by themselves, but only
// into blocks that exist. When the furthest-along member is within 2 weeks of
// the last block, the whole last cycle is copied on as the next one, exactly as
// written (same sets, reps, RIR/RPE, notes, swaps): progress comes from load.
// The coach can edit the new blocks before anyone reaches them, or add his own
// first, in which case nothing is copied.
import { programEnd } from './programEnd.js'

export const CYCLE_WEEKS = 6
export const BUILD_WITHIN_DAYS = 14

const weeksOf = b => Number(b.weeks) || 4
const inOrder = blocks => [...(blocks || [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
const PREFIX = /^Cycle \d+ · /

// The blocks that make up the last full cycle: from the end back to 6 weeks.
export function lastCycle(blocks) {
  const out = []; let w = 0
  for (const b of inOrder(blocks).reverse()) { if (w >= CYCLE_WEEKS) break; out.unshift(b); w += weeksOf(b) }
  return out
}
export const totalWeeks = blocks => (blocks || []).reduce((s, b) => s + weeksOf(b), 0)
export const nextCycleNumber = blocks => Math.max(1, Math.round(totalWeeks(blocks) / CYCLE_WEEKS)) + 1
export const cycleBlockName = (name, n) => `Cycle ${n} · ${String(name || 'Block').replace(PREFIX, '')}`

// Group programs whose furthest-along paying member runs out within 14 days.
// -> [{ program, blocks, daysLeft, members }]
export function cyclesDue({ tracks, programs, blocks, assignments, members }, today) {
  const sold = new Set((tracks || []).filter(t => t.group_offer).flatMap(t => [t.program_id, t.program_3day_id]).filter(Boolean))
  const paying = new Set((members || []).filter(m => m.plan === 'group' && ['active', 'past_due'].includes(m.group_status) && !['paused', 'exited'].includes(m.status)).map(m => m.id))
  const out = []
  for (const program of (programs || []).filter(p => sold.has(p.id))) {
    const mine = inOrder((blocks || []).filter(b => b.program_id === program.id))
    const asg = (assignments || []).filter(a => a.program_id === program.id && paying.has(a.client_id))
    const left = asg.map(a => programEnd(a, mine, today)?.daysLeft).filter(d => d !== undefined && d !== null)
    if (!mine.length || !left.length) continue
    const daysLeft = Math.min(...left)
    if (daysLeft <= BUILD_WITHIN_DAYS) out.push({ program, blocks: mine, daysLeft, members: asg.length })
  }
  return out
}

const must = ({ data, error }) => { if (error) throw new Error(error.message); return data || [] }
const strip = ({ created_at, ...r }) => r

// Copy the last cycle onto the end of the program. All or nothing: if any step
// fails the new blocks are removed (days and exercises go with them).
export async function addNextCycle(sb, program, uuid = () => crypto.randomUUID()) {
  // read the blocks fresh, so a block added a moment ago is seen
  const blocks = inOrder(must(await sb.from('program_blocks').select('*').eq('program_id', program.id)))
  const src = lastCycle(blocks)
  const ids = src.map(b => b.id)
  const days = must(await sb.from('program_days').select('*').in('block_id', ids)).filter(d => !d.client_id && !d.on_date)
  if (src.some(b => !days.some(d => d.block_id === b.id))) throw new Error('the last cycle has an empty block')
  const rots = must(await sb.from('program_rotations').select('*').in('block_id', ids))
  const exs = must(await sb.from('program_exercises').select('*').in('day_id', days.map(d => d.id)))
  if (!exs.length) throw new Error('the last cycle has no exercises')
  if (exs.length >= 1000) throw new Error('the last cycle is too big to copy safely')   // Supabase returns 1,000 rows at most

  const n = nextCycleNumber(blocks)
  const top = Math.max(...blocks.map(b => b.position ?? 0))
  const map = new Map([...src, ...rots, ...days].map(r => [r.id, uuid()]))
  const newBlocks = src.map((b, i) => ({ ...strip(b), id: map.get(b.id), name: cycleBlockName(b.name, n), position: top + 1 + i }))
  try {
    must(await sb.from('program_blocks').insert(newBlocks))
    if (rots.length) must(await sb.from('program_rotations').insert(rots.map(r => ({ ...strip(r), id: map.get(r.id), block_id: map.get(r.block_id) }))))
    must(await sb.from('program_days').insert(days.map(d => ({ ...strip(d), id: map.get(d.id), block_id: map.get(d.block_id), ...(d.rotation_id ? { rotation_id: map.get(d.rotation_id) || null } : {}) }))))
    must(await sb.from('program_exercises').insert(exs.map(e => ({ ...strip(e), id: uuid(), day_id: map.get(e.day_id) }))))
  } catch (e) {
    await sb.from('program_blocks').delete().in('id', newBlocks.map(b => b.id))
    throw e
  }
  await sb.from('programs').update({ weeks: totalWeeks(blocks) + totalWeeks(newBlocks) }).eq('id', program.id)
  return { cycle: n, blocks: newBlocks }
}
