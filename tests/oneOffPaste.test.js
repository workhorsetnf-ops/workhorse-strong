// Paste a one-off workout into a client's day (coach "+ Add New").
import { test, expect } from 'vitest'
import { parseOneOffText } from '../src/lib/parse'

const GARAGE = `=== Garage Gym Full Body ===
Warm-up: 2 rounds, no rest — band pull-aparts x15
A1) Trap Bar Deadlift 4x10 RIR 3 rest 15s | Leave 3 in the tank
A2) Push-Up 4x12-15 rest 15s
A3) Pull-Up 4x6-10 RIR 2 rest 90s
B) 16-min EMOM:
- Min 1: Goblet squat x15
- Min 2: DB push press x10-12
C) Barbell Complex: 4 rounds, bar never touches the floor | Rest 90s between rounds
D1) Hex Bar Farmer Carry 3x45s rest 0s
D2) Hanging Knee Raise 3x12 rest 30s
Cool-down: couch stretch 45s/side`

test('title, warm-up and cool-down come from their lines', () => {
  const p = parseOneOffText(GARAGE)
  expect(p.title).toBe('Garage Gym Full Body')
  expect(p.warmup).toBe('2 rounds, no rest — band pull-aparts x15')
  expect(p.cooldown).toBe('couch stretch 45s/side')
  expect(p.skipped).toEqual([])
})

test('lifts keep sets, reps, RIR, rest and the cue; A1/A2/A3 link into one superset', () => {
  const r = parseOneOffText(GARAGE).rows
  expect(r[0]).toMatchObject({ name: 'Trap Bar Deadlift', kind: 'exercise', sets: 4, reps: '10', target: '3', rest: '15s', notes: 'Leave 3 in the tank', linked: false })
  expect(r[1]).toMatchObject({ name: 'Push-Up', reps: '12-15', linked: true })
  expect(r[2]).toMatchObject({ name: 'Pull-Up', target: '2', rest: '90s', linked: true })
})

test('a name ending in ":" becomes a conditioning box holding the lines under it', () => {
  const r = parseOneOffText(GARAGE).rows
  expect(r[3]).toMatchObject({ name: '16-min EMOM', kind: 'conditioning', description: 'Min 1: Goblet squat x15\nMin 2: DB push press x10-12', linked: false })
  expect(r[4]).toMatchObject({ name: 'Barbell Complex', kind: 'conditioning', description: '4 rounds, bar never touches the floor\nRest 90s between rounds' })
})

test('timed work stays timed; D2 links to D1 but not to the conditioning box before it', () => {
  const r = parseOneOffText(GARAGE).rows
  expect(r[5]).toMatchObject({ name: 'Hex Bar Farmer Carry', metric: 'time', reps: '45s', linked: false })
  expect(r[6]).toMatchObject({ name: 'Hanging Knee Raise', linked: true })
  expect(r).toHaveLength(7)
})

test('plain lines under a conditioning header join it until a lettered or sets-x-reps line', () => {
  const r = parseOneOffText('B) Finisher:\nMin 1: Burpees x10\nMin 2: Bike 12 cal\nPlank 3x30s').rows
  expect(r[0].description).toBe('Min 1: Burpees x10\nMin 2: Bike 12 cal')
  expect(r[1]).toMatchObject({ name: 'Plank', kind: 'exercise', metric: 'time' })
})

test('"Name: 3x10" and "rest 1:30" are still lifts, not conditioning', () => {
  const r = parseOneOffText('Goblet squat: 3x10\nPull-Up 3x6-8 rest 1:30').rows
  expect(r[0]).toMatchObject({ name: 'Goblet squat', kind: 'exercise', sets: 3, reps: '10' })
  expect(r[1]).toMatchObject({ name: 'Pull-Up', kind: 'exercise', rest: '1:30' })
})

test('a pasted block line keeps week 1 only and says so', () => {
  const p = parseOneOffText('Bench Press 2x4-8 RIR 2 rest 90s > RIR 1 > RIR 0')
  expect(p.rows[0]).toMatchObject({ sets: 2, reps: '4-8', target: '2', rest: '90s' })
  expect(p.warnings[0]).toContain('only week 1')
})

test('no sets given falls back to 3 x 8-12; headings like PUSH are ignored; bad lines are reported', () => {
  const p = parseOneOffText('PUSH\nPec Deck\nA) | just a note')
  expect(p.rows).toEqual([expect.objectContaining({ name: 'Pec Deck', sets: 3, reps: '8-12' })])
  expect(p.skipped).toHaveLength(1)
})
