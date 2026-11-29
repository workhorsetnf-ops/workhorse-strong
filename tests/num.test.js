import { describe, it, expect } from 'vitest'
import { toNum } from '../src/lib/num'
import { summarizeWeek } from '../src/lib/weeks'

describe('toNum — comma-decimal keypads', () => {
  it('reads the exact value from the client video', () => {
    expect(toNum('158,7')).toBe(158.7)
    expect(Number('158,7')).toBeNaN() // the old behaviour that saved nothing
  })
  it('handles dots, whitespace and numbers', () => {
    expect(toNum('158.7')).toBe(158.7)
    expect(toNum(' 7,5 ')).toBe(7.5)
    expect(toNum(158.7)).toBe(158.7)
    expect(toNum('0')).toBe(0)
    expect(toNum(',5')).toBe(0.5)
  })
  it('treats comma + 3 digits as thousands', () => {
    expect(toNum('10,500')).toBe(10500)
    expect(toNum('1,250.5')).toBe(1250.5)
  })
  it('returns null for empty or junk', () => {
    for (const v of ['', '   ', null, undefined, 'abc', '158 lbs', '1,2,3', '1.2.3', NaN]) expect(toNum(v)).toBeNull()
  })
  it('weekly average picks up comma weights', () => {
    const s = summarizeWeek(['2026-11-01', '2026-11-02'], { '2026-11-01': { weight: '158,7' }, '2026-11-02': { weight: '159.3' } })
    expect(s.weight).toBe(159)
  })
})
