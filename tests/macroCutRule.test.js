// Macro check follows Anthony's cut rule (Update 243).
import { test, expect } from 'vitest'
import { suggestAdjustment, clientNote } from '../src/lib/macroAdjust'

const macros = { p: 180, c: 200, f: 60 }                    // 2060 kcal
const trend = pct => ({ ok: true, avg: 200, perWeek: pct * 2, pct })
const strong = { downInARow: 0, weeks: [{ verdict: 'holding' }] }
const slide = n => ({ downInARow: n, weeks: [{ verdict: 'down' }] })
const go = (pct, o = {}) => suggestAdjustment({ phase: o.phase || 'cut', macros: o.macros || macros, trend: trend(pct), strength: 'strength' in o ? o.strength : strong,
  adherence: { loggedDays: 7, judged: 7, onTarget: 6, avgP: 175, avgKcal: 2040, ...o.ate } })

test('losing fast or undereating is fine while protein and strength hold', () => {
  for (const s of [go(-1.5), go(-1.5, { strength: slide(1) }), go(-1.5, { ate: { avgKcal: 1700, onTarget: 1 } })]) {
    expect(s.kind).toBe('hold'); expect(s.deltaKcal).toBe(0); expect(s.why).toContain('miserable')
  }
})
test('strength down 2 weeks: eat up to target first, then add food, never cut', () => {
  expect(go(-1.5, { strength: slide(2), ate: { avgKcal: 1700, onTarget: 1 } }).title).toBe('Hold: eat up to target')
  expect(go(-1.5, { strength: slide(2) }).kind).toBe('up')
  expect(go(-0.7, { strength: slide(3) }).to.c).toBe(225)
  expect(go(0, { strength: slide(2) }).kind).toBe('hold')
})
test('protein under 0.8 g/lb comes first', () => {
  expect(go(0, { ate: { avgP: 140 } }).title).toBe('Hold: protein first')
  const s = go(-1.5, { macros: { ...macros, p: 140 }, ate: { avgP: 138 } })
  expect(s.kind).toBe('up'); expect(s.to).toEqual({ p: 160, c: 200, f: 60 })
  expect(clientNote(s, 'Al')).toContain('protein 140g → 160g'); expect(clientNote(s, 'Al')).not.toContain('stays')
})
test('everything else works as before', () => {
  expect(go(0).kind).toBe('down'); expect(go(-0.7).kind).toBe('hold')
  expect(go(-1.5, { strength: null }).kind).toBe('up')
  expect(go(0, { phase: 'build', strength: slide(3) }).kind).toBe('up')
  expect(go(-1.5, { ate: { loggedDays: 3 } }).kind).toBe('adherence')
})
