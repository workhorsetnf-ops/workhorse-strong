// Metric tests (Update 200): parsing, formatting and "is this better?" for
// test results. Times are stored as seconds and shown as m:ss.
import { toNum } from './num'

export const UNITS = [
  ['lb', 'lb'], ['reps', 'reps'], ['time', 'time (m:ss)'], ['sec', 'seconds'],
  ['cal', 'calories'], ['in', 'inches'], ['ft', 'feet'], ['m', 'metres'], ['bpm', 'bpm'],
]

// What a person typed -> a number to store, or null if it can't be read.
// time: "7:24" -> 444, "1:02:30" -> 3750, "95" -> 95 (plain seconds)
export function parseValue(raw, unit) {
  const s = String(raw ?? '').trim()
  if (!s) return null
  if (unit === 'time') {
    if (/^\d+(:[0-5]?\d){1,2}(\.\d+)?$/.test(s)) {
      return s.split(':').reduce((acc, part) => acc * 60 + Number(part), 0)
    }
    const n = toNum(s)
    return n !== null && n >= 0 ? n : null
  }
  const n = toNum(s)
  return n !== null && n >= 0 ? n : null
}

const trim = n => String(Math.round(Number(n) * 100) / 100)

// A stored number -> what to show. 444 (time) -> "7:24"
export function formatValue(v, unit) {
  if (v === null || v === undefined || v === '') return '–'
  const n = Number(v)
  if (!Number.isFinite(n)) return '–'
  if (unit === 'time') {
    const whole = Math.round(n * 10) / 10
    const h = Math.floor(whole / 3600)
    const m = Math.floor((whole % 3600) / 60)
    const sec = Math.round((whole % 60) * 10) / 10
    const ss = (sec < 10 ? '0' : '') + trim(sec)
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
  }
  if (unit === 'sec') return `${trim(n)}s`
  if (unit === 'reps') return `${trim(n)} reps`
  return `${trim(n)} ${unit}`
}

// newest first: by test date, then by when it was entered
export function sortResults(results) {
  return [...(results || [])].sort((a, b) =>
    String(b.tested_on).localeCompare(String(a.tested_on)) || String(b.created_at || '').localeCompare(String(a.created_at || '')))
}

// Current = most recent result. Best = best ever by the test's direction.
// change: +1 better than the result before it, -1 worse, 0 same, null if no earlier one.
export function summarize(results, better = 'higher') {
  const list = sortResults(results)
  if (!list.length) return { current: null, previous: null, best: null, change: null, count: 0 }
  const current = list[0]
  const previous = list[1] || null
  const pick = better === 'lower' ? Math.min : Math.max
  const bestVal = pick(...list.map(r => Number(r.value)))
  const best = list.find(r => Number(r.value) === bestVal)
  let change = null
  if (previous) {
    const d = Number(current.value) - Number(previous.value)
    change = d === 0 ? 0 : (better === 'lower' ? (d < 0 ? 1 : -1) : (d > 0 ? 1 : -1))
  }
  return { current, previous, best, change, count: list.length, isBest: Number(current.value) === bestVal && list.length > 1 }
}
