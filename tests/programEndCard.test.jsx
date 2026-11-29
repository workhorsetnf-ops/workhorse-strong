// @vitest-environment jsdom
// Coach Home "Programs ending soon" card (Update 186).
import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { localDateStr } from '../src/lib/weeks'
import { addDaysStr } from '../src/lib/programEnd'

let sb
vi.mock('../src/lib/supabase', () => ({ supabase: { from: (...a) => sb.from(...a) } }))
import ProgramsEndingCard from '../src/pages/coach/ProgramsEndingCard'
globalThis.IS_REACT_ACT_ENVIRONMENT = true

async function mount() {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><ProgramsEndingCard /></MemoryRouter>) })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  return el
}
const blocks = [{ id: 'b1', program_id: 'p', weeks: 4, position: 0 }]
const prof = (id, full_name, extra = {}) => ({ id, full_name, role: 'client', status: 'active', ...extra })

test('lists clients ending within 2 weeks, soonest first; hides the rest', async () => {
  const today = localDateStr()
  sb = makeSb({
    program_assignments: [
      { id: 'A', client_id: 'a', program_id: 'p', current_block_id: 'b1', current_week: 4 },                       // this Sunday
      { id: 'B', client_id: 'b', program_id: 'p', current_block_id: 'b1', current_week: 1 },                       // weeks away
      { id: 'C', client_id: 'c', program_id: 'p', week_mode: 'auto', start_date: addDaysStr(today, -60) },         // ended
      { id: 'D', client_id: 'd', program_id: 'p', current_block_id: 'b1', current_week: 4 },                       // paused
    ],
    profiles: [prof('a', 'Izzy Q'), prof('b', 'Nero D'), prof('c', 'Paul R'), prof('d', 'Dee P', { status: 'paused' })],
    program_blocks: blocks, programs: [{ id: 'p', name: 'Full Body x3' }],
  })
  const el = await mount()
  const t = el.textContent
  assert.match(t, /Programs ending soon/)
  assert.ok(t.indexOf('Paul R') < t.indexOf('Izzy Q'))
  assert.match(t, /Ended \d+ days ago/)
  assert.ok(!t.includes('Nero D') && !t.includes('Dee P'))
  assert.match(t, /Manual weeks/)
})

test('nothing close -> card hidden', async () => {
  sb = makeSb({ program_assignments: [{ id: 'B', client_id: 'b', program_id: 'p', current_block_id: 'b1', current_week: 1 }], profiles: [prof('b', 'Nero D')], program_blocks: blocks, programs: [] })
  const el = await mount()
  assert.equal(el.textContent, '')
})

test('next block is drafted: Approve builds it with the RIR rules (load-only)', async () => {
  const today = localDateStr()
  sb = makeSb({
    program_assignments: [{ id: 'A', client_id: 'a', program_id: 'p', current_block_id: 'b1', current_week: 4 }],
    profiles: [prof('a', 'Izzy Q')],
    program_blocks: [{ id: 'b1', program_id: 'p', name: 'Block 1', weeks: 4, position: 0 }],
    programs: [{ id: 'p', name: 'Full Body x3', weeks: 4 }],
    program_days: [{ id: 'd1', program_id: 'p', block_id: 'b1', day_label: 'Day A', day_number: 1, track: 'exercise', position: 0 }],
    program_rotations: [], exercise_block_swaps: [], exercise_library: [],
    program_exercises: [
      { id: 'e1', day_id: 'd1', name: 'Trap Bar Deadlift', sets: 3, reps: '5', rir: '0', progression_type: 'rir', metric: 'reps', kind: 'exercise', position: 0,
        week_targets: [1, 0, 0, 0].map(t => ({ sets: 3, reps: '5', target: String(t) })) },
      { id: 'e2', day_id: 'd1', name: 'DB Bench Press', sets: 3, reps: '8-12', rir: '0', progression_type: 'rir', metric: 'reps', kind: 'exercise', position: 1,
        week_targets: [0, 0, 0, 0].map(() => ({ sets: 3, reps: '8-12', target: '0' })) },
      { id: 'e3', day_id: 'd1', name: 'Box Jump', sets: 4, reps: '6', rir: '2', progression_type: 'rir', metric: 'reps', kind: 'exercise', position: 2, week_targets: [] },
    ],
  })
  const el = await mount()
  assert.match(el.textContent, /Next blocks drafted/)
  assert.match(el.textContent, /Block 2, 4 wk from Block 1/)
  window.confirm = () => true
  const btn = [...el.querySelectorAll('button')].find(b => b.textContent === 'Approve')
  await act(async () => { btn.click() })
  await act(async () => { await new Promise(r => setTimeout(r, 20)) })
  const nb = sb.db.program_blocks.find(b => b.name === 'Block 2')
  assert.ok(nb, 'new block created')
  assert.equal(nb.position, 1)
  const nd = sb.db.program_days.find(d => d.block_id === nb.id)
  const ex = n => sb.db.program_exercises.find(e => e.day_id === nd.id && e.name === n)
  assert.deepEqual(ex('Trap Bar Deadlift').week_targets.map(w => w.target), ['2', '2', '1', '1'])
  assert.deepEqual(ex('DB Bench Press').week_targets.map(w => w.target), ['2', '1', '1', '0'])
  assert.deepEqual(ex('Box Jump').week_targets[0], { sets: 4, reps: '3-5', target: '4+' })
  assert.equal(sb.db.programs[0].weeks, 8)
  // manual-week client rolls on automatically
  assert.equal(sb.db.program_assignments[0].week_mode, 'auto')
  assert.match(el.textContent, /Block 2 built/)
  void today
})
