import { describe, it, expect } from 'vitest'
import { isRestDay, splitForWeek } from '../src/lib/dashboard.js'

describe('rest day cards', () => {
  it('recognises rest-day labels', () => {
    for (const l of ['Rest day', 'REST', 'rest', 'Rest Day - 10k steps', 'Off day', 'Off', '  rest day ']) expect(isRestDay({ day_label: l })).toBe(true)
    for (const l of ['Rest-pause Upper', 'Rest pause arms', 'Upper', 'Lower B', 'Restoration flow', 'Full body', 'Offensive power', '', undefined]) expect(isRestDay({ day_label: l })).toBe(false)
  })
  it('a 4-day program with a Rest day card plans 4 sessions, not 5', () => {
    const week = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']
    const blockDays = [
      { id: 'a', day_label: 'Upper', day_number: 1 }, { id: 'b', day_label: 'Lower', day_number: 2 },
      { id: 'r', day_label: 'Rest day', day_number: 3 },
      { id: 'c', day_label: 'Push', day_number: 4 }, { id: 'd', day_label: 'Pull', day_number: 5 },
    ]
    const split = splitForWeek(week, { startDate: '2026-11-30', blockDays })
    expect(split.filter(x => x.sessions.length).length).toBe(4)
  })
})
