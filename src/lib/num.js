// Turns whatever a client typed into a number, or null if it isn't one.
//
// Why this exists: phones set to a comma-decimal region (most of Europe,
// Latin America, etc.) show "," instead of "." on the decimal keypad, so a
// client types "158,7". Number("158,7") is NaN, and the old code quietly
// saved that as empty while still showing "Saved ✓".
//
// Rules:
//   "158.7" / "158,7"   -> 158.7   (one comma = decimal point)
//   "1,250" / "10,500"  -> 1250 / 10500  (comma + exactly 3 digits = thousands)
//   "1,250.5"           -> 1250.5  (both present: commas are thousands)
//   " 158 lbs"          -> null    (anything else non-numeric stays invalid)
export function toNum(v) {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  let s = String(v).trim().replace(/\s+/g, '')
  if (s === '') return null
  if (s.includes(',') && s.includes('.')) s = s.replace(/,/g, '')
  else if (/^-?\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '')
  else if ((s.match(/,/g) || []).length === 1) s = s.replace(',', '.')
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}
