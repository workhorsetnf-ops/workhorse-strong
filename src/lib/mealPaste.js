// Paste a whole meal plan (Update 250).
//
// Turns a typed or pasted plan into meals and foods, matches each food to the
// food library, and (optionally) re-balances the grams to the client's macros.
// Same rule as the program paste: nothing is guessed. A food that isn't clearly
// in the library, or has no weight, comes back flagged for the coach to settle.
import { fromFood, scaleToTargets, sumMacros, planStatus } from './mealplan.js'

const NUM = '(?:\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+(?:[.,]\\d+)?|\\.\\d+)'
const UNIT = '(?:grams?|gr|g|kilograms?|kilos?|kg|ounces?|oz|pounds?|lbs?)'
const WEIGHT = new RegExp(`(?<![\\d/.,])(${NUM})\\s*(${UNIT})(?![a-z])\\.?`, 'gi')
const RANGE = new RegExp(`(?<![\\d/])${NUM}\\s*(?:${UNIT})?\\s*(?:-|–|—|to)\\s*${NUM}\\s*${UNIT}(?![a-z])`, 'i')
const HOUSE = `(?:about\\s+|approx\\.?\\s+|~\\s*)?${NUM}\\s*(?:x\\s*)?(?:(?:extra\\s+large|large|medium|small|heaping|level|whole)\\s+)?(?:cups?|tbsps?|tablespoons?|tsps?|teaspoons?|scoops?|slices?|pieces?|cans?|servings?|handfuls?|ml|large|medium|small|eggs?|fillets?|breasts?|packets?|bars?|cakes?)`
const HOUSE_LEAD = new RegExp(`^(${HOUSE})(?![a-z])\\s*(?:of\\s+)?`, 'i')
const STATE_ONLY = /^(cooked|raw|uncooked|dry|grilled|baked|boiled|roasted|steamed)$/i
const N = '(\\d+(?:[.,]\\d+)?)'
const SEP = '\\s*g?\\s*[,|/·•;]?\\s*'
const MACROS_A = new RegExp(`[(\\[]?\\s*(?<![a-z])P(?:ro|rotein)?\\s*[:=]?\\s*${N}${SEP}C(?:arbs?|arbohydrates?)?\\s*[:=]?\\s*${N}${SEP}F(?:ats?)?\\s*[:=]?\\s*${N}\\s*g?(?![a-z\\d])\\s*[)\\]]?`, 'i')
const MACROS_B = new RegExp(`[(\\[]?\\s*(?<![\\d.])${N}\\s*g?\\s*P(?:ro|rotein)?(?![a-z])\\s*[,|/·•;]?\\s*${N}\\s*g?\\s*C(?:arbs?|arbohydrates?)?(?![a-z])\\s*[,|/·•;]?\\s*${N}\\s*g?\\s*F(?:ats?)?(?![a-z])\\s*[)\\]]?`, 'i')
const KCAL = /[([]?\s*~?\d[\d,.]*\s*(?:k?cals?|calories)\b\s*[)\]]?/gi

const MEAL_WORD = '(?:(?:meal|snack|shake)\\s*#?\\s*\\d+|(?:(?:early|late|mid)[\\s-]*)?(?:(?:morning|afternoon|evening|night|bedtime|am|pm)[\\s-]+)?(?:breakfast|brunch|lunch|dinner|supper|dessert|snacks?|meal)|(?:pre|post|intra)[\\s-]*(?:workout|training|match|show|bed)(?:\\s+(?:meal|snack|shake))?|first\\s+meal|last\\s+meal)'
const HEADING = new RegExp(`^(${MEAL_WORD})(?=$|\\s*[:(\\[|@–—-]|\\s+\\d|\\s+at\\s)(.*)$`, 'i')
const DAY = /^(?:day\s*\d+|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b\s*(?:[:–—(-].*)?$/i
const OFF = /^(?:cooking\s+|prep(?:aration)?\s+|meal\s+prep\s+)?(?:instructions?|directions?|method|steps|preparation|how\s+to\s+\w+)\b[^\d]*$|^(?:cooking|meal\s+prep|prep)\s*:|^(?:weekly\s+)?(?:shopping|grocery)\s+list\b|^plan\s+overview\b|^(?:supplements?|hydration|notes|tips|guidelines)\s*:?$/i
const SUMMARY = /^(?:(?:meal|snack|daily|total|target|plan)\b.*\b(?:macro\w*|totals?)\b|total\b|target\b|daily\s+targets?\b|\(target\b|macros?\s*:|(?:protein|carbs?|carbohydrates?|fats?|fiber|calories|kcal)\s*[:=]\s*[\d~])/i
const FILLER = /^(?:ingredients?\b[^\d]*|would you like\b.*|enjoy\b.*|[-–—_=*\s]+)$/i
const NO_MACROS = /negligible|to taste|\b(?:seasonings?|zero[- ]cal\w*|cooking spray)\b/i
const SWAP = /^(?:swaps?|subs?|substitut\w*|alternat\w*)\b/i

const num = s => {
  const t = String(s).trim()
  const mixed = t.match(/^(?:(\d+)\s+)?(\d+)\/(\d+)$/)
  if (mixed) return Number(mixed[1] || 0) + Number(mixed[2]) / Number(mixed[3])
  return Number(t.replace(',', '.'))
}
const toGrams = (n, unit) => {
  const u = unit.toLowerCase()
  const k = u.startsWith('k') ? 1000 : u.startsWith('o') ? 28.3495 : u.startsWith('p') || u.startsWith('l') ? 453.592 : 1
  return k === 1 ? Math.round(n * 10) / 10 : Math.round(n * k)
}
const FRACTIONS = { '½': '1/2', '¼': '1/4', '¾': '3/4', '⅓': '1/3', '⅔': '2/3' }
const clean = raw => raw
  .replace(/[½¼¾⅓⅔]/g, (c, i, s) => (/\d/.test(s[i - 1] || '') ? ' ' : '') + FRACTIONS[c])
  .replace(/\*\*|__|`/g, '').replace(/[\t\u00a0]+/g, ' ').trim()
const tidy = s => s.replace(/\(\s*[,;]?\s*\)|\[\s*\]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s,:;=@|~–—-]+|[\s,:;=@|~–—-]+$/g, '').trim()
const balance = s => { // drop a bracket whose partner was cut away
  let t = s
  if ((t.match(/\(/g) || []).length > (t.match(/\)/g) || []).length) t = t.replace(/\((?=[^(]*$)/, ' ')
  if ((t.match(/\)/g) || []).length > (t.match(/\(/g) || []).length) t = t.replace(/\)/, ' ')
  return tidy(t)
}
const weightsIn = s => [...s.matchAll(WEIGHT)]
const cap = s => s.charAt(0).toUpperCase() + s.slice(1)

// Pull "(P: 62g, C: 0g, F: 7g)" or "62P / 0C / 7F" off a line.
export function takeMacros(line) {
  const text = line.replace(KCAL, ' ')
  const m = text.match(MACROS_A) || text.match(MACROS_B)
  if (!m) return { text, macros: null }
  return { text: text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length), macros: { p: num(m[1]), c: num(m[2]), f: num(m[3]) } }
}

// One food line -> { name, grams, note, amountNote, macros, why }
export function parseFoodLine(raw) {
  const { text, macros } = takeMacros(clean(raw))
  let body = text, note = '', amountNote = ''
  const range = body.match(RANGE)
  let grams = null, name = '', why = ''
  if (range) {
    name = balance(body.replace(range[0], ' '))
    why = `"${range[0].trim()}" is a range`
  } else {
    const ws = weightsIn(body)
    const w = ws.find(x => /^g/i.test(x[2])) || ws[0]
    if (w) {
      grams = toGrams(num(w[1]), w[2])
      // a second way of saying the same amount: "8 oz (227g) chicken"
      let pre = body.slice(0, w.index), post = body.slice(w.index + w[0].length)
      for (const o of ws) if (o !== w) { pre = pre.replace(o[0], ' '); post = post.replace(o[0], ' ') }
      const lead = tidy(pre).match(HOUSE_LEAD)
      if (lead) { amountNote = lead[1]; pre = tidy(pre).slice(lead[0].length) }
      pre = balance(pre)
      if (/[a-z]/i.test(pre)) {
        name = pre
        const rest = balance(post).replace(/^\((.*)\)$/, '$1').trim()
        if (STATE_ONLY.test(rest)) name += ` (${rest.toLowerCase()})`
        else if (new RegExp(`^${HOUSE}$`, 'i').test(rest)) amountNote = rest
        else note = rest
      } else {
        const parts = balance(post).split(/\s+[-–—]+\s+/)
        name = parts.shift(); note = parts.join(' - ')
      }
    } else {
      const parts = tidy(body).split(/\s+[-–—]+\s+/)
      name = parts.shift(); note = parts.join(' - ')
      const lead = name.match(HOUSE_LEAD)
      if (lead) { amountNote = lead[1]; if (/[a-z]/i.test(name.slice(lead[0].length))) name = name.slice(lead[0].length) }
      const count = name.match(/^(\d+)\s+(?=[a-z])/i)   // "2 eggs", "3 rice cakes"
      if (count) { if (!amountNote) amountNote = name; name = name.slice(count[0].length) }
      why = amountNote ? `"${amountNote}" isn't a weight` : 'no weight'
    }
  }
  if (grams != null && !(grams > 0)) { grams = null; why = 'no weight' }
  return { raw: raw.trim(), name: cap(balance(name)), grams, note: tidy(note), amountNote: tidy(amountNote), macros, why }
}

// "oats 80g + whey 35g" or "oats 80g, whey 35g" on one line -> separate foods.
function splitFoods(line) {
  if (weightsIn(takeMacros(line).text).length < 2) return [line]
  for (const sep of [/\s+\+\s+/, /\s*;\s*/, /\s*,\s*(?![^(]*\))/]) {
    const parts = line.split(sep)
    if (parts.length > 1 && parts.every(p => weightsIn(takeMacros(p).text).length > 0 && /[a-z]{3}/i.test(p.replace(WEIGHT, '')))) return parts
  }
  return [line]
}

// Whole plan -> { meals: [{ label, swap, items }], skipped: [{ raw, why }] }
export function parseMealPlan(text) {
  const meals = [], skipped = []
  const seen = new Map()
  let meal = null, off = false, sub = null, days = 0
  const skip = (raw, why) => skipped.push({ raw: raw.trim(), why })
  const newMeal = label => { meal = { label, swap: '', items: [] }; meals.push(meal); off = false; sub = null }
  const addSwap = (m, t) => { const s = tidy(t); if (s) m.swap = m.swap ? `${m.swap} / ${s}` : `Swap: ${s}` }
  const closeSub = () => { if (sub?.foods.length) addSwap(sub.meal, sub.foods.join(' + ')); sub = null }
  const addFoods = line => {
    for (const part of splitFoods(line)) {
      const it = parseFoodLine(part)
      if (!it.name) { skip(part, 'no food name'); continue }
      if (sub) { sub.foods.push(`${it.name}${it.grams ? ` ${it.grams} g` : it.amountNote ? ` ${it.amountNote}` : ''}`); continue }
      if (!meal) newMeal('Meal 1')
      // stable key, so a fix made in the preview survives edits to other lines
      const n = (seen.get(it.raw) || 0) + 1; seen.set(it.raw, n)
      meal.items.push({ ...it, key: `${it.raw}#${n}` })
    }
  }

  for (const rawLine of String(text || '').split(/\r?\n/)) {
    let line = clean(rawLine)
    if (!line) continue
    if (line.startsWith('|')) { // a table: overview rows are totals, not foods
      if (!/^\|[\s|:-]*$/.test(line) && !/^\|\s*(?:\||meal|snack|total|food|breakfast|lunch|dinner)/i.test(line)) skip(rawLine, 'table row')
      continue
    }
    line = line.replace(/^#+\s*/, '')
    const listed = /^(?:[*•·‣▪-]\s+|•|\d+[.)]\s+)/.test(line)
    line = line.replace(/^(?:[*•·‣▪-]\s+|•|\d+[.)]\s+)/, '').trim()
    if (!line || FILLER.test(line)) continue

    if (DAY.test(line)) {
      if (++days > 1 && meals.length) { closeSub(); skip(rawLine, 'the app holds one day per client, so only the first day was read'); break }
      continue
    }
    if (OFF.test(line)) { closeSub(); off = true; continue }
    if (SUMMARY.test(line)) continue

    // swap options: on one line, or a heading with its own foods underneath
    if (SWAP.test(line) && !(listed && off)) {
      closeSub()
      const of = line.match(/\bmeal\s*#?\s*(\d+)/i)
      const named = line.split(':')[0].match(/\b(breakfast|lunch|dinner|snack(?:\s*\d+)?)\b/i)
      const target = (of && (meals.find(m => new RegExp(`^meal\\s*#?\\s*${of[1]}\\b`, 'i').test(m.label)) || meals[of[1] - 1]))
        || (named && meals.find(m => m.label.toLowerCase().startsWith(named[1].toLowerCase()))) || meal
      const inline = line.match(/^[^:]*:\s*(.+)$/)
      if (!target) { skip(rawLine, 'swap with no meal above it'); continue }
      if (inline && weightsIn(inline[1]).length) { addSwap(target, inline[1]); off = false } else { sub = { meal: target, foods: [] }; off = false }
      continue
    }

    const h = line.match(HEADING)
    if (h && !(off && listed)) {
      const { text: rest } = takeMacros(h[2])
      const inline = weightsIn(rest).length > 0 && /^\s*[:–—-]/.test(rest)
      if (!weightsIn(rest).length || inline) {
        closeSub()
        const title = tidy(rest)
        newMeal(cap(h[1].trim()) + (inline || !title ? '' : /^[([]/.test(title) ? ` ${title}` : ` - ${title}`))
        if (inline) addFoods(tidy(h[2]))
        continue
      }
    }
    if (off) continue
    if (/^notes?\s*:/i.test(line)) { skip(rawLine, 'note'); continue }
    if (NO_MACROS.test(line) && !weightsIn(takeMacros(line).text).length) { skip(rawLine, 'no weight or macros'); continue }
    // any other "Something:" line is a meal with its own name
    if (!listed && /:$/.test(line) && !/\d/.test(line)) { closeSub(); newMeal(cap(tidy(line))); continue }
    addFoods(line)
  }
  closeSub()
  return { meals: meals.filter(m => m.items.length), skipped }
}

// ---------- library matching ----------
// Words that say how a food was prepared. They never make it a different food
// name, but raw and cooked weights have very different macros, so two that
// disagree are not a match.
const STATE = { cooked: 'cooked', grilled: 'cooked', baked: 'cooked', boiled: 'cooked', roasted: 'cooked', steamed: 'cooked', raw: 'raw', uncooked: 'raw', dry: 'raw', nonfat: 'nonfat', lowfat: 'lowfat' }
const PLAIN = new Set(['fresh', 'frozen', 'boneless', 'skinless', 'organic', 'sliced', 'diced', 'chopped', 'plain', 'of', 'the', 'a', 'and'])
const one = w => (w.length > 3 && /oes$/.test(w) ? w.slice(0, -2) : w.length > 4 && /ies$/.test(w) ? w.slice(0, -3) + 'y' : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w)

export function foodWords(name) {
  const words = String(name || '').toLowerCase().replace(/(?:non|fat|0%)[\s-]*fat(?:[\s-]*free)?|fat[\s-]*free/g, 'nonfat').replace(/low[\s-]*fat/g, 'lowfat')
    .split(/[^a-z0-9/%]+/).filter(Boolean)
  const core = [], state = []
  for (const w of words) { if (STATE[w]) state.push(STATE[w]); else if (!PLAIN.has(w)) core.push(one(w)) }
  return { core: [...new Set(core)].sort(), state: [...new Set(state)].sort() }
}

// -> { food, sure, options }. `food` only when one library food is clearly it;
// `sure` is false when the paste left out how it's weighed (cooked, dry...).
export function matchFood(name, library) {
  const low = String(name || '').trim().toLowerCase()
  const exact = library.find(f => f.name.trim().toLowerCase() === low)
  if (exact) return { food: exact, sure: true, options: [] }
  const q = foodWords(name)
  if (!q.core.length) return { food: null, sure: false, options: [] }
  const rows = library.map(f => {
    const w = foodWords(f.name)
    const both = w.core.filter(x => q.core.includes(x)).length
    const clash = ['cooked', 'raw'].some(s => q.state.includes(s) && w.state.includes(s === 'raw' ? 'cooked' : 'raw')) && !(q.state.includes('raw') && q.state.includes('cooked'))
    return { f, w, clash, score: both / (w.core.length + q.core.length - both) }
  }).filter(r => r.score > 0)
  const same = rows.filter(r => r.score === 1 && !r.clash)
  const twin = same.filter(r => r.w.state.join() === q.state.join())
  if (twin.length === 1) return { food: twin[0].f, sure: true, options: [] }
  if (same.length === 1) return { food: same[0].f, sure: false, options: [] }
  // Plans are weighed uncooked, so an unlabeled "chicken breast" means the raw one.
  const raw = q.state.length ? [] : same.filter(r => r.w.state.join() === 'raw')
  if (raw.length === 1) return { food: raw[0].f, sure: false, options: [] }
  const options = rows.sort((a, b) => b.score - a.score || a.f.name.localeCompare(b.f.name)).filter(r => r.score >= 0.3).slice(0, 4).map(r => r.f)
  return { food: null, sure: false, options }
}

const r1 = n => Math.round(n * 10) / 10

// Settle every food: library match, else the macros pasted on the line.
// fixes: { [key]: { grams?, food?, removed? } } from the preview.
export function resolvePlan(parsed, library, fixes = {}) {
  const lines = []
  parsed.meals.forEach((m, meal) => m.items.forEach(it => {
    const fix = fixes[it.key] || {}
    if (fix.removed) return
    const typed = fix.grams !== undefined
    const grams = typed ? num(fix.grams || 0) : it.grams
    const hit = fix.food ? { food: fix.food, sure: true, options: [] } : matchFood(it.name, library)
    const okGrams = grams > 0
    let macros = null, source = null
    if (hit.food) { macros = fromFood(hit.food); source = fix.food ? 'picked' : hit.sure ? 'library' : 'check' }
    else if (it.macros && it.grams > 0) {
      const per = k => r1((it.macros[k] / it.grams) * 100)
      macros = { food_id: null, food_name: it.name, category: 'Other', protein100: per('p'), carbs100: per('c'), fat100: per('f'), fiber100: 0 }
      source = 'pasted'
    }
    lines.push({
      ...(macros || { food_id: null, food_name: it.name, category: 'Other', protein100: 0, carbs100: 0, fat100: 0, fiber100: 0 }),
      grams: okGrams ? grams : 0, note: it.note, amountNote: typed ? '' : it.amountNote,
      meal, key: it.key, pasted: it.name, source, options: hit.options, why: okGrams ? '' : it.why || 'no weight',
    })
  }))
  return lines
}

export const unsettled = lines => lines.filter(l => !l.source || !(l.grams > 0))

// Re-balance every food's grams to the client's macros (Re-fit's own maths),
// then keep the words around them honest: "2 large" no longer describes a
// weight that moved, and a meal's swap line moves with the meal.
export function fitPlan(meals, lines, targets) {
  const fitted = scaleToTargets(lines, targets).map((l, i) => ({ ...l, was: lines[i].grams, amountNote: Number(l.grams) === Number(lines[i].grams) ? l.amountNote : '' }))
  const swaps = meals.map((m, k) => {
    const before = sumMacros(lines.filter(l => l.meal === k)).kcal, after = sumMacros(fitted.filter(l => l.meal === k)).kcal
    return before > 0 && Math.abs(after / before - 1) > 0.02 ? scaleSwap(m.swap, after / before) : m.swap
  })
  return { lines: fitted, swaps }
}
export function scaleSwap(text, k) {
  return String(text || '').replace(/(?<![\d/.])(\d+(?:\.\d+)?)(\s*)(g|grams?)(?![a-z])/gi, (_, n, sp, u) => {
    const v = Number(n) * k
    return `${v < 30 ? Math.max(1, Math.round(v)) : Math.round(v / 5) * 5}${sp}${u}`
  })
}

export const canFit = t => t.p > 0 && t.c > 0 && t.f > 0
export function onTarget(totals, targets) {
  const s = planStatus(totals, targets)
  return ['p', 'c', 'f'].every(k => s[k] !== 'ADJUST')
}

// Write it. New meals go in first and the old ones come out last, so a dropped
// connection can never leave the client with half a plan or none.
export async function savePlan(sb, clientId, { meals, swaps, lines, replaceIds = [], startAt = 0 }) {
  const fail = (error, what) => { if (error) throw new Error(`${what}: ${error.message}`) }
  const used = meals.map((m, i) => ({ m, i })).filter(({ i }) => lines.some(l => l.meal === i))
  const ids = new Map(used.map(({ i }) => [i, crypto.randomUUID()]))
  const mealRows = used.map(({ m, i }, k) => ({ id: ids.get(i), client_id: clientId, label: m.label, swap: swaps[i] || '', position: startAt + k }))
  const itemRows = used.flatMap(({ i }) => lines.filter(l => l.meal === i).map((l, k) => ({
    meal_id: ids.get(i), client_id: clientId, food_id: l.food_id, food_name: l.food_name, category: l.category, grams: l.grams,
    protein100: l.protein100, carbs100: l.carbs100, fat100: l.fat100, fiber100: l.fiber100,
    note: [l.amountNote, l.note].filter(Boolean).join(' · '), position: k,
  })))
  fail((await sb.from('meal_plans').upsert({ client_id: clientId, updated_at: new Date().toISOString() }, { onConflict: 'client_id' })).error, 'Couldn’t save the plan')
  fail((await sb.from('meal_plan_meals').insert(mealRows)).error, 'Couldn’t save the meals')
  const { error } = await sb.from('meal_plan_items').insert(itemRows)
  if (error) { await sb.from('meal_plan_meals').delete().in('id', mealRows.map(r => r.id)); fail(error, 'Couldn’t save the foods') }
  if (replaceIds.length) fail((await sb.from('meal_plan_meals').delete().in('id', replaceIds)).error, 'The new plan is in, but the old meals couldn’t be removed')
}
