import { describe, it, expect } from 'vitest'
import { dayStatus, calorieOk, weekTable } from '../src/lib/foodlog'
import { targetsFrom } from '../src/lib/mealplan'

const T = (phase, kcal = 2200, p = 200) => ({ kcal, p, c: 200, f: 60, phase })
const day = (kcal, p) => ({ items: 1, kcal, p })

describe('cut leeway (Update 212)', () => {
  it('a cut 200-300 under with protein close is on target', () => {
    expect(dayStatus(day(1900, 195), T('cut'))).toBe('ON TARGET')   // exactly 300 under
    expect(dayStatus(day(2000, 190), T('cut'))).toBe('ON TARGET')   // 200 under, protein 95%
  })
  it('a cut more than 300 under is off', () => {
    expect(dayStatus(day(1899, 200), T('cut'))).toBe('OFF')
    expect(dayStatus(day(1500, 200), T('cut'))).toBe('OFF')
  })
  it('a cut inside the leeway but short on protein is off', () => {
    expect(dayStatus(day(1950, 180), T('cut'))).toBe('OFF')
  })
  it('going over on a cut keeps the 5% rule', () => {
    expect(dayStatus(day(2310, 200), T('cut'))).toBe('ON TARGET')
    expect(dayStatus(day(2320, 200), T('cut'))).toBe('OFF')
  })
  it('other phases keep the 5% rule both ways', () => {
    for (const ph of ['build', 'recomp', 'maintain', null]) {
      expect(dayStatus(day(2000, 200), T(ph))).toBe('OFF')
      expect(dayStatus(day(2090, 200), T(ph))).toBe('ON TARGET')
    }
  })
  it('a very high cut target never gets less room than 5%', () => {
    expect(calorieOk(7000 - 340, T('cut', 7000))).toBe(true)
  })
  it('targetsFrom carries the phase through to the week table', () => {
    const t = targetsFrom({ protein_g: 200, carbs_g: 200, fat_g: 60, calories: 2200, phase: 'cut' }, null)
    expect(t.phase).toBe('cut')
    const logs = [{ logged_on: '2026-12-07', protein_g: 200, carbs_g: 150, fat_g: 50 }]   // 1850 kcal: 350 under
    const logs2 = [{ logged_on: '2026-12-07', protein_g: 200, carbs_g: 175, fat_g: 50 }]  // 1950 kcal: 250 under
    expect(weekTable(logs, ['2026-12-07'], t).onTarget).toBe(0)
    expect(weekTable(logs2, ['2026-12-07'], t).onTarget).toBe(1)
  })
})
