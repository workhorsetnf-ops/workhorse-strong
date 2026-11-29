import { test, expect } from 'vitest'
import { classify, ruleRir, applyRules, withRules, rulesChanges } from '../src/lib/rirRules'

const ex = (name, extra = {}) => ({ id: name, name, sets: 3, reps: '8-12', rir: '2', progression_type: 'rir', metric: 'reps', kind: 'exercise', week_targets: [], ...extra })

test('sorts lifts into the right rule', () => {
  for (const n of ['Conventional Deadlift', 'Trap Bar Deadlift', 'RDL', 'DB Romanian Deadlift', 'Snatch Grip RDL', 'Good Morning', 'Rack Pull', 'Stiff Leg Deadlift'])
    expect(classify(ex(n))).toBe('hinge')
  for (const n of ['Back Squat', 'Front Squat', 'Safety Bar Squat', 'Pause Squat', 'Box Squat', 'Squat'])
    expect(classify(ex(n))).toBe('squat')
  for (const n of ['Box Jump', 'Broad Jumps', 'Med Ball Slam', 'Rotational Med Ball Throw', 'Hang Clean', 'Power Snatch', 'Clap Push-up', 'Lateral Bounds', 'Jump Squat', 'Speed Deadlift', 'Pogo Hops'])
    expect(classify(ex(n))).toBe('plyo')
  for (const n of ['Bulgarian Split Squat', 'Goblet Squat', 'Hack Squat', 'Leg Press', 'Bench Press', 'Lat Pulldown', 'Leg Extension', 'Hip Thrust', 'Smith Machine Squat', 'Belt Squat'])
    expect(classify(ex(n))).toBe('other')
  expect(classify(ex('Bike', { kind: 'conditioning' }))).toBeNull()
  expect(classify(ex('Plank', { metric: 'time' }))).toBeNull()
  expect(classify(ex('Back Squat', { progression_type: 'percent' }))).toBeNull()
  expect(classify(ex('Jumping Jacks'))).toBe('other')
})

test('week-by-week RIR', () => {
  const wave = (c, n) => Array.from({ length: n }, (_, i) => ruleRir(c, i + 1))
  expect(wave('squat', 4)).toEqual([2, 2, 1, 1])
  expect(wave('hinge', 6)).toEqual([2, 2, 1, 1, 1, 1])
  expect(wave('other', 4)).toEqual([2, 1, 1, 0])
  expect(wave('other', 6)).toEqual([2, 1, 1, 0, 0, 0])
  expect(wave('other', 3)).toEqual([2, 1, 1])
})

test('applies to a block, keeping sets and reps', () => {
  const bench = ex('Bench Press', { week_targets: [{ sets: 4, reps: '6-8', target: '1-2' }, { sets: 4, reps: '6-8', target: '1' }, null, { sets: 5, reps: '5-7', target: '1' }] })
  const r = applyRules(bench, 4)
  expect(r.patch.week_targets).toEqual([
    { sets: 4, reps: '6-8', target: '2' }, { sets: 4, reps: '6-8', target: '1' },
    { sets: 4, reps: '6-8', target: '1' }, { sets: 5, reps: '5-7', target: '0' }])
  expect(r.patch.rir).toBe('2'); expect(r.changed).toBe(true)
  expect(applyRules({ ...bench, ...r.patch }, 4).changed).toBe(false)
})

test('RPE lifts get the same wave in RPE', () => {
  const dl = ex('Deadlift', { progression_type: 'rpe', week_targets: [{ sets: 3, reps: '5', target: '7' }] })
  expect(applyRules(dl, 4).patch.week_targets.map(w => w.target)).toEqual(['8', '8', '9', '9'])
})

test('plyos: 3-5 reps, far from failure, every week', () => {
  const r = withRules(ex('Box Jump', { sets: 4, reps: '5', rir: '' }), 3)
  expect(r.week_targets).toEqual([0, 1, 2].map(() => ({ sets: 4, reps: '3-5', target: '4+' })))
  expect(r.reps).toBe('3-5')
})

test('top set + back-offs keep their spacing, never go harder than the top set', () => {
  const sq = ex('Back Squat', { week_targets: [{ sets: 3, reps: '5', target: '2', setRows: [{ reps: '3', target: '2' }, { reps: '5', target: '3' }, { reps: '5', target: '3' }] }] })
  const w = applyRules(sq, 4).patch.week_targets
  expect(w[0].setRows).toEqual([{ reps: '3', target: '2' }, { reps: '5', target: '3' }, { reps: '5', target: '3' }])
  expect(w[3].setRows).toEqual([{ reps: '3', target: '1' }, { reps: '5', target: '2' }, { reps: '5', target: '2' }])
})

test('rulesChanges lists only what would change', () => {
  const good = withRules(ex('Leg Extension', { id: 'g', day_id: 'd1' }), 4)
  const res = rulesChanges({
    programs: [{ id: 'p', name: 'P' }], blocks: [{ id: 'b', program_id: 'p', weeks: 4, position: 0 }],
    days: [{ id: 'd1', block_id: 'b', day_number: 1, track: 'exercise' }],
    exercises: [good, ex('Deadlift', { id: 'x', day_id: 'd1' }), ex('Bike', { id: 'c', day_id: 'd1', kind: 'conditioning' })],
  })
  expect(res.map(r => r.ex.id)).toEqual(['x'])
})
