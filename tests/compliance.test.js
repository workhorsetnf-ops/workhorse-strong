import { test, expect, describe, it } from 'vitest'
import { complianceStart, countedDays, pctSince } from '../src/lib/compliance'
import { compliancePct, foodPct } from '../src/lib/coachRoster'
import { dateRange } from '../src/lib/clientRx'

test('compliance start: explicit date wins, else later of start date / added', () => {
  expect(complianceStart({ compliance_start: '2026-12-01', start_date: '2026-08-01' })).toBe('2026-12-01')
  expect(complianceStart({ start_date: '2026-09-10', created_at: '2026-08-01T15:00:00Z' })).toBe('2026-09-10')
  expect(complianceStart({ created_at: '2026-10-05T15:00:00Z' })).toBe('2026-10-05')
  expect(complianceStart({})).toBeNull()
})

test('days before the start are ignored, not missed', () => {
  const today = '2026-12-10'
  const dates = dateRange(today, 30)
  // trained every day since Dec 1, nothing before (they weren't on the app yet)
  const hits = new Set(dates.filter(d => d >= '2026-12-01'))
  expect(pctSince(hits, dates, null)).toBe(33)          // the old, wrong number
  expect(pctSince(hits, dates, '2026-12-01')).toBe(100)
  expect(countedDays(dates, '2026-12-01')).toBe(10)
  expect(pctSince(hits, dates, '2026-12-11')).toBeNull() // hasn't started yet -> "–"
})

test('Clients table exercise + food compliance respect the start', () => {
  const today = '2026-12-10'
  const counts = {}
  for (const d of dateRange(today, 30)) counts[d] = 1      // a session every day
  const logged = new Set(dateRange(today, 10))              // logged Dec 1-10 only
  expect(compliancePct(counts, logged, today, 30)).toBe(33)
  expect(compliancePct(counts, logged, today, 30, '2026-12-01')).toBe(100)
  expect(compliancePct(counts, logged, '2026-11-30', 7, '2026-12-01')).toBeNull()
  expect(foodPct(logged, today, 30, '2026-12-01')).toBe(100)
})

// Paused clients have nothing due (status "Paused" or program week mode Paused)
import { onPause, programPaused } from '../src/lib/compliance.js'
describe('onPause', () => {
  const a = (client_id, week_mode) => ({ client_id, week_mode })
  it('status paused counts, with or without a program', () => {
    expect(onPause({ id: 'x', status: 'paused' }, [])).toBe(true)
    expect(onPause({ id: 'x', status: 'paused' }, [a('x', 'auto')])).toBe(true)
  })
  it('a paused program counts', () => {
    expect(onPause({ id: 'x', status: 'active' }, [a('x', 'paused')])).toBe(true)
    expect(programPaused('x', [a('x', 'paused'), a('y', 'auto')])).toBe(true)
  })
  it('active client on a running program, or no program, is not paused', () => {
    expect(onPause({ id: 'x', status: 'active' }, [a('x', 'auto')])).toBe(false)
    expect(onPause({ id: 'x' }, [])).toBe(false)
    expect(onPause({ id: 'x' }, [a('y', 'paused')])).toBe(false)
    expect(onPause(null, [])).toBe(false)
  })
})

test('Clients table exercise compliance counts sessions done on a different day', () => {
  const today = '2026-12-12'  // Saturday
  const counts = { '2026-12-07': 1, '2026-12-09': 1, '2026-12-11': 1 }      // Mon / Wed / Fri
  const logged = new Set(['2026-12-08', '2026-12-10', '2026-12-12'])       // trained Tue / Thu / Sat instead
  expect(compliancePct(counts, logged, today, 7)).toBe(100)
  expect(compliancePct(counts, new Set(['2026-12-08']), today, 7)).toBe(33)
  expect(compliancePct(counts, new Set(['2026-12-06', '2026-12-08', '2026-12-10', '2026-12-12']), today, 7)).toBe(100) // capped
})
