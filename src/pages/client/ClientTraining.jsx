import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { dash, effortText, effortMeaning } from '../../lib/targets'
import { CALL_STYLE } from '../../lib/progression'
import { supabase } from '../../lib/supabase'
import { toNum } from '../../lib/num'
import { resolveAssignment, rotationForWeek, dayShowsInWeek, localDateStr, logDate, mondayOf } from '../../lib/weeks'
import { weekGuide, blockWeeks as weekByWeek } from '../../lib/weekPlan'
import { useAuth } from '../../context/AuthContext'
import RestTimer from '../../lib/RestTimer'
import IntervalTimer from '../../lib/IntervalTimer'
import PlateCalc from '../../lib/PlateCalc'
import TrainingDays from '../../components/TrainingDays'
import { saveSet, deleteSet, flushPending, readPending, readSent, withPending } from '../../lib/saveQueue'
import { isOffline } from '../../lib/offline'
import { assignmentQ, blocksQ, blockDaysQ, blockRotationsQ, exercisesQ, exerciseLogsQ, maxesQ, movesQ, libraryQ, alternativesQ, blockSwapsQ } from '../../lib/trainingQueries'
import { CONDITIONING_COLOR, LIFESTYLE_COLOR, trackColor, programWeekDates, scheduledDate, effectiveDate, loadProgramSchedule, sessionsOnDate, workUnit, UNIT_LABEL, secondsToUnit } from '../../lib/conditioning'
import { awayOn, eventAdvice, eventIcons } from '../../lib/clientEvents'
import { bestOf, prFor, nameKey } from '../../lib/prs'
import SessionFeel, { EffortOptions, saveFeedback } from './SessionFeel'
import SessionThread from '../SessionThread'
import ExerciseFormCheck, { useFormChecks } from './ExerciseFormCheck'
import { isGroup } from './GroupMembership'
import { loadThread } from '../../lib/sessionComments'
import { withLetters, videoLinks, sessionStreak, dateRange } from '../../lib/clientRx'
import { complianceStart } from '../../lib/compliance'
import { alternativesFor, applySwap, activeSwap, scopeForReason, SCOPES, REASONS } from '../../lib/swaps'
import { applyGym, gymLabels, dayHasGymVersions, pickGym, logsForGym } from '../../lib/gyms'
import { ROAD_KITS, isRoad, roadWorkout, roadOptions, roadPick, homeRows, swapForPlace, logsForRoad } from '../../lib/road'
import { addDays as addDaysStr, isRestDay, logTrackOf } from '../../lib/dashboard'
import { Thermometer, Snowflake, X as XIcon, Check as CheckIcon, ChevronDown, History as HistoryIcon, Play, MessageSquare } from 'lucide-react'

function roundTo5(n) { return Math.round(n / 5) * 5 }

function loomEmbed(url) {
  const m = (url || '').match(/loom\.com\/(?:share|embed)\/([a-zA-Z0-9]+)/)
  return m ? `https://www.loom.com/embed/${m[1]}` : null
}

const prefixOf = l => (l || '').replace(/[0-9]/g, '')
const isNumbered = l => /^[A-Z]+\d+$/.test(l || '')
const GROUP_COLORS = ['#FF5500', '#7C5CBF', '#3E8E7E', '#B0533E', '#4A6FA5', '#8E6E3E']

// CoachRx-style blocks (Update 189)
export const RX_BROWN = '#3D1800'   // Workhorse orange, turned right down
const RX_BLOCK = { background: RX_BROWN, border: 'none', borderRadius: 12, padding: '16px 16px' }
const RX_LINK = { display: 'inline-flex', alignItems: 'center', gap: 5, background: 'none', border: 'none', padding: 0, color: 'var(--orange-hot)', fontSize: 15, fontWeight: 600, cursor: 'pointer' }
const RX_PILL = { minHeight: 46, padding: '0 14px', borderRadius: 8, border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, fontSize: 15, fontWeight: 700, letterSpacing: '.03em', cursor: 'pointer' }
const RX_HEAD = { display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, letterSpacing: '.06em', fontSize: 13.5, marginBottom: 6 }
function LetterBadge({ l, size = 40 }) {
  return <span style={{ width: size, height: size, flexShrink: 0, borderRadius: '50%', border: '2px solid var(--orange-hot)', background: 'var(--black)', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: size > 44 ? 17 : 14 }}>{l || '•'}</span>
}

function chunkGroups(list) {
  const out = []
  for (const ex of list) {
    const prev = out[out.length - 1]
    const pfx = prefixOf(ex.letter)
    if (prev && isNumbered(ex.letter) && prev.prefix === pfx && prev.grouped) prev.items.push(ex)
    else out.push({ prefix: pfx, grouped: isNumbered(ex.letter), items: [ex] })
  }
  return out.map(g => ({ ...g, grouped: g.grouped && g.items.length > 1 }))
}

// Local date. toISOString() is UTC, which filed every set logged after 8pm
// Eastern under TOMORROW and threw off "last session" and weekly counts.
const todayStr = () => localDateStr()

// Rows arrive newest first. For each exercise, the first day we meet that isn't
// today (and has a real value) is "last session"; we keep every set from that day.
export function buildLastSession(logs, today) {
  const out = {}
  for (const l of logs) {
    if (!l.weight && !l.reps) continue
    const day = l.logged_date || (l.logged_at || '').slice(0, 10)
    if (!day || day >= today) continue
    const cur = out[l.exercise_id]
    if (!cur) out[l.exercise_id] = { date: day, sets: {} }
    else if (cur.date !== day) continue
    const sets = out[l.exercise_id].sets
    if (!sets[l.set_number]) sets[l.set_number] = { weight: l.weight || '', reps: l.reps || '', rir: l.rir || '' }
  }
  return out
}

// Which date a session's sets belong to (Update 201), so a client can go back
// into a workout and fix what they logged.
//   picked   — a date they tapped on a calendar (may be in the past), or null
//   today    — local today
//   logDates — dates that already have sets logged for this session's exercises
// A tapped past date wins, snapping to the day it was actually logged that week
// if it was done on a different day. Opened normally (no date): today, unless
// nothing is logged today and it was already logged earlier this week, which
// means they're coming back to fix it.
export function pickSessionDate({ picked, today, logDates, addDays }) {
  const dates = [...new Set(logDates || [])].filter(d => d && d <= today).sort()
  const weekOf = d => { const dt = new Date(d + 'T00:00:00'); const mon = addDays(d, -((dt.getDay() + 6) % 7)); return [mon, addDays(mon, 6)] }
  if (picked && picked < today) {
    if (dates.includes(picked)) return picked
    const [mon, sun] = weekOf(picked)
    const near = dates.filter(d => d >= mon && d <= sun)
      .sort((a, b) => Math.abs(Date.parse(a) - Date.parse(picked)) - Math.abs(Date.parse(b) - Date.parse(picked)))
    return near[0] || picked
  }
  if (picked) return today   // tapped today (or a future day) on purpose
  if (dates.includes(today)) return today
  const [mon] = weekOf(today)
  const earlier = dates.filter(d => d >= mon && d < today)
  return earlier.length ? earlier[earlier.length - 1] : today
}

// More weight than last time, or the same weight for more reps.
export function beatLast(cur, last) {
  if (!cur || !last) return false
  const w = toNum(cur.weight) ?? NaN, r = toNum(cur.reps) ?? NaN
  const lw = parseFloat(last.weight), lr = parseFloat(last.reps)
  if (isNaN(w) || isNaN(r) || isNaN(lw) || isNaN(lr)) return false
  return w > lw || (w === lw && r > lr)
}

// Per-set targets for one week: setRows (per-set programming) where present,
// padded from the week's base values and cut to the set count.
export function setTargetsFor(wt, base) {
  const rows = Array.isArray(wt?.setRows) ? wt.setRows : []
  return Array.from({ length: base.sets || 0 }, (_, i) => ({
    reps: rows[i]?.reps ?? base.reps,
    target: rows[i]?.target ?? rows[i]?.rir ?? base.target,
  }))
}

const GRID_COLS = '34px minmax(0, 1fr) 62px 50px 44px 42px'
// Up to `max` most recent sessions before today, per exercise, newest first:
// { exId: [{ date, sets: { [setNumber]: {weight, reps} } }] }
export function buildHistory(logs, today, max = 3) {
  const out = {}
  for (const l of logs) {
    if (!l.weight && !l.reps) continue
    const day = l.logged_date || (l.logged_at || '').slice(0, 10)
    if (!day || day >= today) continue
    const list = out[l.exercise_id] || (out[l.exercise_id] = [])
    let sess = list.find(s => s.date === day)
    if (!sess) {
      if (list.length >= max) continue
      sess = { date: day, sets: {} }
      list.push(sess)
    }
    if (!sess.sets[l.set_number]) sess.sets[l.set_number] = { weight: l.weight || '', reps: l.reps || '' }
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => (a.date < b.date ? 1 : -1))
  return out
}

// The coach types rest however they like: "150s", "90", "2:30", "2 min", "90 sec".
export function parseRest(text) {
  const t = String(text || '').toLowerCase()
  let m = t.match(/(\d+)\s*:\s*(\d{1,2})/)
  if (m) return +m[1] * 60 + +m[2]
  m = t.match(/(\d+(?:\.\d+)?)\s*(?:m\b|min)/)
  if (m) return Math.round(+m[1] * 60)
  m = t.match(/(\d+)/)
  return m ? +m[1] : 0
}

export function fmtClock(s) {
  const m = Math.floor(s / 60), r = s % 60
  return `${m}:${r < 10 ? '0' : ''}${r}`
}

const GRID_COLS_BIG ='32px minmax(0, 1fr) 58px 46px 42px 42px'
// conditioning pieces log one number per round (time or distance), no load or RIR
const GRID_COLS_CARDIO = '34px minmax(0, 1fr) 96px 42px'
const GRID_COLS_CARDIO_BIG = '34px minmax(0, 1fr) 110px 46px'

// The number in a prescribed piece of work, in the unit it's logged in:
// "30s" -> 30, "20 min" -> 20, "1:30" -> 90, "400m" -> 400.
export function workNumber(work, unit) {
  const t = String(work || '').toLowerCase().trim()
  const mm = t.match(/^(\d+):([0-5]\d)$/)
  if (mm) return String(unit === 'min' ? Math.round((+mm[1] * 60 + +mm[2]) / 60) : +mm[1] * 60 + +mm[2])
  const m = t.match(/(\d+(?:\.\d+)?)/)
  return m ? String(Math.round(+m[1])) : ''
}
const cellStyleBig = {
  width: '100%', height: 50, boxSizing: 'border-box', padding: '0 2px', borderRadius: 11,
  fontSize: 17, fontWeight: 700, textAlign: 'center', fontVariantNumeric: 'tabular-nums',
}
const cellStyle = {
  width: '100%', height: 42, boxSizing: 'border-box', padding: '0 4px', borderRadius: 9,
  fontSize: 16, fontWeight: 600, textAlign: 'center', fontVariantNumeric: 'tabular-nums',
}

export default function ClientTraining() {
  const location = useLocation()
  const { profile } = useAuth()
  const [program, setProgram] = useState(null)
  // form checks live on each exercise (Update 215); 1:1 clients only
  const canFilm = !!profile && !isGroup(profile)
  const [formChecks, reloadFormChecks] = useFormChecks(canFilm ? profile.id : null)
  const [allBlocks, setAllBlocks] = useState([])
  const [block, setBlock] = useState(null)
  const [week, setWeek] = useState(1)
  const [startDate, setStartDate] = useState(null)
  const [schedule, setSchedule] = useState(null) // whole program, for the calendar view
  const [dayMap, setDayMap] = useState(null) // client's own training days (Update 164)
  const [daysOpen, setDaysOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(() => !!location.state?.options)   // everything that isn't the workout itself (Update 221)
  const [calMode, setCalMode] = useState(false)
  const [calMonth, setCalMonth] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() } })
  const [rotations, setRotations] = useState([])
  const [moves, setMoves] = useState([]) // session_moves: sessions the client moved within a week
  const [events, setEvents] = useState([]) // shows & travel (Update 146)
  const [eventsReady, setEventsReady] = useState(false)
  const [days, setDays] = useState([])
  const [activeDay, setActiveDay] = useState(null)
  const navigate = useNavigate()
  const autoOpened = useRef(false) // open today's (or the tapped) session once, on arrival
  const [movesReady, setMovesReady] = useState(false)
  const [baseExercises, setExercises] = useState([])
  // exercise swaps (Update 152): coach-approved alternatives and today's swaps
  const [swapLib, setSwapLib] = useState({ library: [], alts: [] })
  const [swaps, setSwaps] = useState({})          // program exercise id -> today's swap row
  const [swapFor, setSwapFor] = useState(null)    // exercise whose swap sheet is open
  const [swapReason, setSwapReason] = useState('taken')
  const [blockSwaps, setBlockSwaps] = useState({}) // program exercise id -> swap kept for the whole block (Update 187)
  const [swapScope, setSwapScope] = useState('day')
  const libById = useMemo(() => Object.fromEntries(swapLib.library.map(l => [l.id, l])), [swapLib])
  // gym versions (Update 210): which gym this workout is at. The gym version
  // goes on first, so a one-tap swap at the home gym swaps the HOME exercise.
  const [gymRows, setGymRows] = useState([])      // session_gyms for this client
  const [gym, setGym] = useState('main')
  // Road Warrior (Update 216) works from the program plus any swap kept for the
  // whole block, so a lift swapped because it hurts stays swapped on the road.
  const onRoad = isRoad(gym)
  const roadBase = ex => applySwap(ex, blockSwaps[ex.id], libById)
  const exercises = useMemo(() => {
    const road = onRoad ? roadWorkout(baseExercises.map(roadBase), gym, swapLib) : null
    return baseExercises.map((ex, i) => {
      const at = road ? road[i] : applyGym(ex, gym, libById, gymLabels(program).alt)
      const today = swapForPlace(swaps[ex.id], at, road ? ex : at, gym, swapLib)
      return applySwap(at, activeSwap(today, road ? null : blockSwaps[ex.id]), libById)
    })
  }, [baseExercises, swaps, blockSwaps, libById, gym, program])
  const [maxes, setMaxes] = useState({})
  const [log, setLog] = useState({})
  const [results, setResults] = useState({})
  // exerciseId -> { date, sets: { [setNumber]: {weight, reps, rir} } } — the most
  // recent session BEFORE today, so each row can show what that set did last time
  const [lastSession, setLastSession] = useState({})
  const [doneSets, setDoneSets] = useState(new Set()) // `${exId}-${setNumber}` the client has ticked off
  const [openComments, setOpenComments] = useState(null)
  const [comments, setComments] = useState({})
  const [commentText, setCommentText] = useState('')
  const [commentCounts, setCommentCounts] = useState({})
  const [flagging, setFlagging] = useState(null)
  const [flagNote, setFlagNote] = useState('')
  const [flaggedIds, setFlaggedIds] = useState(new Set())
  const [saved, setSaved] = useState(false)
  const [savingSets, setSavingSets] = useState(new Set()) // exerciseId-setNumber currently being auto-saved
  const [pendingSets, setPendingSets] = useState(new Set()) // saved on the phone, not on the server yet (Update 165)
  // the date these sets are logged under (Update 201): today, or a past day the
  // client went back into to fix. Every save, swap, missed mark and rating uses it.
  const [sessionDate, setSessionDate] = useState(todayStr)
  const pickedDate = useRef(null)      // a date tapped on a calendar, read once by the loader below
  const loaded = useRef({ ids: [], init: {}, logs: [] })
  const fixingPast = sessionDate < todayStr()

  // debounce timers for auto-save, keyed per set (or per conditioning result)
  const saveTimers = useRef({})
  // personal records (Update 151): earlier bests per exercise, and today's PR sets
  const bestCache = useRef({})
  const [prSets, setPrSets] = useState({})      // key -> label
  const [prToast, setPrToast] = useState(null)
  async function checkPr(key, exerciseName, s) {
    if (!s.weight || !s.reps || !exerciseName) return
    const k = nameKey(exerciseName)
    if (!bestCache.current[k]) {
      const { data } = await supabase.from('workout_logs').select('weight, reps, logged_date, logged_at').eq('client_id', profile.id)
        .ilike('exercise_name', exerciseName).not('weight', 'is', null).limit(3000)
      bestCache.current[k] = bestOf((data || []).filter(r => logDate(r) && logDate(r) < todayStr()))
    }
    const pr = prFor(s, bestCache.current[k])
    setPrSets(m => { const n = { ...m }; if (pr) n[key] = pr.label; else delete n[key]; return n })
    if (pr) { setPrToast(`🏆 New PR · ${exerciseName}: ${pr.label}`); setTimeout(() => setPrToast(t => (t && t.includes(exerciseName) ? null : t)), 4500) }
  }
  // every logging input, keyed `${exId}|${setIndex}|${field}`, so Enter can hop to
  // the next cell the way Tab moves across a spreadsheet row
  const cellRefs = useRef({})

  // ---- focus mode: overview → one exercise (or superset) per screen → done ----
  const [viewMode, setViewModeState] = useState(() => {
    try { return localStorage.getItem('ws_train_view') === 'list' ? 'list' : 'focus' } catch { return 'focus' }
  })
  function setViewMode(v) {
    setViewModeState(v)
    try { localStorage.setItem('ws_train_view', v) } catch { /* not remembered, that's all */ }
  }
  const [screen, setScreen] = useState('overview') // 'overview' | 'focus' | 'done'
  const [step, setStep] = useState(0)
  const [rest, setRest] = useState(null)           // { ends, total, buzzed }
  const [now, setNow] = useState(() => Date.now())
  const [history, setHistory] = useState({})
  const [histOpen, setHistOpen] = useState({})
  const touchStart = useRef(null)
  // Warmup and cooldown are steps of their own in the step-through (Update 190)
  const steps = !exercises.length ? [] : [
    ...(activeDay?.warmup ? [{ kind: 'warmup', items: [] }] : []),
    ...chunkGroups(exercises),
    ...(activeDay?.cooldown ? [{ kind: 'cooldown', items: [] }] : []),
  ]

  // exercises the client marked Missed this session (Update 189) — on screen only, not saved
  const [missed, setMissed] = useState(new Set())
  const [needNumbers, setNeedNumbers] = useState(new Set()) // tapped Completed with nothing to fill in
  const [effortPick, setEffortPick] = useState(null)   // Rate Your Effort (Update 190)
  const [effortMins, setEffortMins] = useState('')
  const [effortErr, setEffortErr] = useState('')
  const [recap, setRecap] = useState(null)              // { total, streak } for "Great session!"
  const [demosOpen, setDemosOpen] = useState(false)
  // a new workout always opens on its overview
  useEffect(() => { setScreen('overview'); setStep(0); setRest(null); setMissed(new Set()) }, [activeDay?.id])
  // what was marked Missed today comes back when the session is reopened (Update 190)
  useEffect(() => {
    if (!profile || !activeDay || !baseExercises.length) return
    supabase.from('exercise_missed').select('exercise_id').eq('client_id', profile.id).eq('missed_date', sessionDate)
      .in('exercise_id', baseExercises.map(e => e.id))
      .then(({ data, error }) => { if (!error) setMissed(new Set((data || []).map(r => r.exercise_id))) })
  }, [activeDay?.id, baseExercises.length, sessionDate])
  // a one-off workout the coach added (Update 190) isn't in any program block: open it by id
  useEffect(() => {
    const t = location.state || {}
    if (!profile || !t.oneOff || !t.targetDayId || activeDay?.id === t.targetDayId) return
    autoOpened.current = true
    supabase.from('program_days').select('*').eq('id', t.targetDayId).maybeSingle()
      .then(({ data }) => { if (data) setActiveDay(data) })
  }, [profile?.id])
  // "Great session!" numbers: every day trained, and the streak of scheduled sessions hit
  useEffect(() => {
    if (screen !== 'done' || !profile) return
    supabase.from('workout_logs').select('logged_date, logged_at, session_track').eq('client_id', profile.id).limit(20000)
      .then(({ data }) => {
        const logged = new Set((data || []).filter(l => l.session_track !== 'lifestyle').map(l => l.logged_date || (l.logged_at ? localDateStr(new Date(l.logged_at)) : null)).filter(Boolean))
        if (!isRestDay(activeDay)) logged.add(todayStr())
        const today = todayStr()
        const dates = dateRange(today, 60)
        const counts = {}
        if (schedule) for (const d of dates) counts[d] = sessionsOnDate(d, schedule, moves).filter(x => (x.track || 'exercise') !== 'lifestyle').length
        setRecap({ total: logged.size, streak: sessionStreak(dates, today, counts, logged, complianceStart(profile)) })
      })
  }, [screen])
  // ...unless it was opened with START WORKOUT on Home (Update 189): straight to step 1, once
  const startedFromHome = useRef(false)
  useEffect(() => {
    const t = location.state || {}
    if (startedFromHome.current || !t.startNow || viewMode !== 'focus' || !activeDay || activeDay.id !== t.targetDayId || !baseExercises.length || !eventsReady) return
    startedFromHome.current = true
    // away today: stop at the overview so they can switch to Road Warrior first (Update 216)
    if (awayOn(events, todayStr()) && !isRoad(gym)) return
    setStep(0); setScreen('focus')
  }, [activeDay?.id, baseExercises.length, eventsReady])

  // tick while a rest is running; buzz once when it hits zero
  useEffect(() => {
    if (!rest || rest.buzzed) return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [rest])
  useEffect(() => {
    if (rest && !rest.buzzed && now >= rest.ends) {
      try { navigator.vibrate?.(300) } catch { /* not supported */ }
      setRest(r => (r ? { ...r, buzzed: true } : r))
    }
  }, [now, rest])

  useEffect(() => {
    if (!profile) return
    assignmentQ(supabase, profile.id)
      .then(async ({ data }) => {
        if (!data) return
        setProgram(data.programs)
        setStartDate(data.start_date || null)
        setDayMap(data.day_map || null)
        const { data: bs } = await blocksQ(supabase, data.program_id)
        setAllBlocks(bs || [])
        // On 'auto' this walks the start date forward on its own; on 'manual' it's
        // whatever the coach last set. Either way one helper decides, so the day
        // tabs and the calendar below can't disagree about what week it is.
        const pos = resolveAssignment(data, bs || [])
        const activeBlock = pos.block
        setWeek(pos.weekInBlock)
        setBlock(activeBlock || null)
        if (activeBlock) {
          const [{ data: d }, { data: r }] = await Promise.all([
            blockDaysQ(supabase, activeBlock.id),
            blockRotationsQ(supabase, activeBlock.id),
          ])
          setDays(d || [])
          setRotations(r || [])
        }
      })
    loadMoves()
    loadEvents()
    loadProgramSchedule(supabase, profile.id).then(setSchedule).catch(() => setSchedule(null))
    maxesQ(supabase, profile.id)
      .then(({ data }) => {
        setMaxes(Object.fromEntries((data || []).map(m => [m.lift_name.toLowerCase(), m.max_weight])))
      })
  }, [profile])

  const blockWeeks = block?.weeks || program?.weeks || 4

  async function loadEvents() {
    if (!profile) return
    const { data, error } = await supabase.from('client_events').select('*').eq('client_id', profile.id)
      .gte('end_date', addDaysStr(localDateStr(), -14)).order('start_date')
    setEvents(error ? [] : data || [])
    setEventsReady(true)
  }

  async function loadMoves() {
    if (!profile) return
    const { data } = await movesQ(supabase, profile.id)
    setMoves(data || [])
    setMovesReady(true)
  }

  // Move a session to another day of this program week.
  // Moving it back to where the program put it just removes the move.
  async function moveSession(day, fromDate, toDate) {
    if (!profile || !fromDate || !toDate) return
    const prev = moves
    const rest = moves.filter(m => !(m.day_id === day.id && m.from_date === fromDate))
    setMoves(toDate === fromDate ? rest : [...rest, { client_id: profile.id, day_id: day.id, from_date: fromDate, to_date: toDate }])
    const row = { client_id: profile.id, day_id: day.id, from_date: fromDate, to_date: toDate }
    let { error } = toDate === fromDate
      ? await supabase.from('session_moves').delete().eq('client_id', profile.id).eq('day_id', day.id).eq('from_date', fromDate)
      // moving it clears a coach's rest day on it (Update 204); before that
      // migration the column doesn't exist, so try again without it
      : await supabase.from('session_moves').upsert({ ...row, skipped: false }, { onConflict: 'client_id,day_id,from_date' })
    if (error && /skipped/.test(error.message || '')) ({ error } = await supabase.from('session_moves').upsert(row, { onConflict: 'client_id,day_id,from_date' }))
    if (error) { setMoves(prev); alert("Couldn't move it: " + error.message) }
  }

  // Which kind of session is open, and what unit a piece on it is logged in.
  // Lifting days always use the normal weight / reps / RIR grid.
  const sessionTrack = activeDay?.track || 'exercise'
  const cardioDay = sessionTrack === 'conditioning'
  const logTrack = logTrackOf(activeDay)   // what each set is saved as: a rest-day card isn't a workout
  function unitFor(ex) {
    if (!cardioDay || ex.kind === 'conditioning') return null
    return workUnit(weekTarget(ex).reps, ex.metric)
  }

  // something has been logged in this session (shows "How did that feel?", Update 169)
  const anyLogged = Object.values(log || {}).some(sets => (sets || []).some(x => x && (x.weight || x.reps))) ||
    Object.values(results || {}).some(v => String(v || '').trim())

  function weekTarget(ex) {
    const wt = Array.isArray(ex.week_targets) ? ex.week_targets[week - 1] : null
    return {
      sets: wt?.sets ?? ex.sets,
      reps: wt?.reps ?? ex.reps,
      target: wt?.target ?? ex.rir,
    }
  }

  function exSetTargets(ex) {
    const wt = Array.isArray(ex.week_targets) ? ex.week_targets[week - 1] : null
    return setTargetsFor(wt, weekTarget(ex))
  }

  // Load for a %-based set, from the client's max on file
  function percentLoad(ex, target) {
    if (ex.progression_type !== 'percent') return ''
    const max = maxes[(ex.based_on_lift || ex.name).toLowerCase()]
    return max && target ? String(roundTo5(max * (+target / 100))) : ''
  }

  // Week-to-week guide (Update 173): what changed from last week, and what to do
  // today judged against what last session was actually aiming for.
  function guideFor(ex) {
    if (ex.kind === 'conditioning' || unitFor(ex)) return null
    return weekGuide(ex, week, lastSession[ex.id], mondayOf(todayStr()))
  }
  // What last session says to do today (add weight / add reps / hold / drop / new plan)
  function progressFor(ex) { return guideFor(ex)?.call || null }

  // What a blank cell should suggest: last session's value for that set, else the program target
  function suggestion(ex, i, field) {
    if (field === 'weight') {
      const pc = progressFor(ex)
      if (pc?.call === 'plan' && pc.weights?.[i]) return String(pc.weights[i])
      const lw = Number(lastSession[ex.id]?.sets?.[i + 1]?.weight) || 0
      // move every set by the same jump the top set gets
      if (pc && (pc.call === 'up' || pc.call === 'drop') && lw) {
        const top = Math.max(...Object.values(lastSession[ex.id].sets).map(x => Number(x.weight) || 0))
        if (top && pc.nextWeight) return String(Math.round((lw * pc.nextWeight / top) / 2.5) * 2.5)
      }
    }
    const last = lastSession[ex.id]?.sets?.[i + 1]
    if (last?.[field]) return String(last[field])
    const t = exSetTargets(ex)[i] || {}
    if (field === 'weight') return percentLoad(ex, t.target)
    if (field === 'reps') return t.reps ? (unitFor(ex) ? workNumber(t.reps, unitFor(ex)) : String(t.reps).split('-')[0]) : ''
    if (field === 'rir') return ex.progression_type === 'percent' ? '' : dash(t.target ?? '')
    return ''
  }

  // Fill a set's EMPTY cells (never overwrites what they typed) with real numbers only:
  // last session's value for that set, or a %-based prescribed load. A rep range
  // alone is never turned into a guessed number. Then save it.
  function fillSet(ex, i, rows) {
    const s = rows[i]
    const last = lastSession[ex.id]?.sets?.[i + 1] || {}
    const t = exSetTargets(ex)[i] || {}
    const filled = {
      // the progression call's load when there is one (up / drop), else last time's
      weight: s.weight || suggestion(ex, i, 'weight') || (last.weight ? String(last.weight) : percentLoad(ex, t.target)),
      reps: s.reps || (last.reps ? String(last.reps) : '') || (unitFor(ex) ? workNumber(t.reps, unitFor(ex)) : ''),
      rir: s.rir || (last.rir ? String(last.rir) : ''),
    }
    if (unitFor(ex)) { filled.weight = s.weight || ''; filled.rir = s.rir || '' }
    autoSaveSet(ex.id, i + 1, filled, ex.name)
    return filled
  }

  function copyLastWeek(ex) {
    const rows = log[ex.id] || []
    const next = rows.map((_, i) => fillSet(ex, i, rows))
    setLog(l => ({ ...l, [ex.id]: next }))
  }

  function toggleDone(ex, i) {
    const key = `${ex.id}-${i + 1}`
    if (doneSets.has(key)) {
      setDoneSets(d => { const n = new Set(d); n.delete(key); return n })
      return
    }
    const rows = log[ex.id] || []
    const filled = fillSet(ex, i, rows)
    setLog(l => ({ ...l, [ex.id]: (l[ex.id] || []).map((s, j) => j === i ? filled : s) }))
    if (filled.weight || filled.reps) {
      setDoneSets(d => new Set(d).add(key))
      maybeStartRest(ex)
    }
  }

  // COMPLETED (Update 189): tick every set not ticked yet, filling blanks the same
  // way a single tick does (today's call, else last time, else the target).
  function completeAll(ex) {
    const rows = log[ex.id] || []
    const next = [...rows]
    const keys = []
    rows.forEach((_, i) => {
      if (doneSets.has(`${ex.id}-${i + 1}`)) return
      const filled = fillSet(ex, i, next)
      next[i] = filled
      if (filled.weight || filled.reps) keys.push(`${ex.id}-${i + 1}`)
    })
    setLog(l => ({ ...l, [ex.id]: next }))
    if (keys.length) setDoneSets(d => { const n = new Set(d); keys.forEach(k => n.add(k)); return n })
    clearMissed(ex)
    setMissed(m => { const n = new Set(m); n.delete(ex.id); return n })
    // a set with no numbers and no history can't be ticked — say so instead of doing nothing
    const left = rows.length - keys.length - rows.filter((_, i) => doneSets.has(`${ex.id}-${i + 1}`)).length
    setNeedNumbers(m => { const n = new Set(m); if (left > 0) n.add(ex.id); else n.delete(ex.id); return n })
  }
  // MISSED: leaves its sets unlogged and records it so the coach sees ✕ (Update 190)
  async function toggleMissed(ex) {
    const on = !missed.has(ex.id)
    setMissed(m => { const n = new Set(m); if (on) n.add(ex.id); else n.delete(ex.id); return n })
    if (!profile) return
    const key = { client_id: profile.id, exercise_id: ex.id, missed_date: sessionDate }
    if (on) await supabase.from('exercise_missed').upsert(key, { onConflict: 'client_id,exercise_id,missed_date' })
    else await supabase.from('exercise_missed').delete().eq('client_id', profile.id).eq('exercise_id', ex.id).eq('missed_date', key.missed_date)
  }
  // ticking it Completed un-misses it
  function clearMissed(ex) {
    if (!missed.has(ex.id) || !profile) return
    supabase.from('exercise_missed').delete().eq('client_id', profile.id).eq('exercise_id', ex.id).eq('missed_date', sessionDate).then(() => {})
  }

  // In focus mode, ticking a set starts the rest timer — but in a superset only
  // the LAST exercise of the round does, so A1 → A2 runs back to back.
  function maybeStartRest(ex) {
    if (viewMode !== 'focus' || screen !== 'focus') return
    const st = steps[step]
    const lastLift = st && [...st.items].reverse().find(e => e.kind !== 'conditioning')
    if (!lastLift || lastLift.id !== ex.id) return
    const secs = parseRest(ex.rest)
    if (secs) { setRest({ ends: Date.now() + secs * 1000, total: secs }); setNow(Date.now()) }
  }

  function goStep(n) {
    if (n >= steps.length) {
      saveWorkout()
      setRest(null)
      setEffortPick(null); setEffortMins(''); setEffortErr('')
      setScreen('effort')
    } else {
      setStep(Math.max(0, n))
      setScreen('focus')
    }
    try { window.scrollTo({ top: 0 }) } catch { /* jsdom etc. */ }
  }

  function exDoneCount(ex) {
    if (ex.kind === 'conditioning') return { done: (results[ex.id] || '').toString().trim() ? 1 : 0, total: 1 }
    const total = (log[ex.id] || []).length
    let done = 0
    for (let i = 1; i <= total; i++) if (doneSets.has(`${ex.id}-${i}`)) done++
    return { done, total }
  }

  // Enter moves weight → reps → RIR → next set's weight → next exercise
  function focusNext(exId, i, field) {
    const keys = []
    for (const ex of exercises) {
      if (ex.kind === 'conditioning') continue
      const order = unitFor(ex) ? ['reps'] : ['weight', 'reps', 'rir']
      ;(log[ex.id] || []).forEach((_, j) => order.forEach(f => keys.push(`${ex.id}|${j}|${f}`)))
    }
    const at = keys.indexOf(`${exId}|${i}|${field}`)
    const nextEl = at >= 0 ? cellRefs.current[keys[at + 1]] : null
    if (nextEl) nextEl.focus()
    else document.activeElement?.blur()
  }

  function targetText(ex) {
    const { sets, reps, target } = weekTarget(ex)
    if (target === '' || target === null || target === undefined) return `${sets} × ${dash(reps)}${ex.rest ? ` · rest ${ex.rest}` : ''}`
    if (ex.progression_type === 'percent') {
      const max = maxes[(ex.based_on_lift || ex.name).toLowerCase()]
      const load = max ? ` → ${roundTo5(max * (+target / 100))} lbs` : ''
      return `${sets} × ${reps} @ ${target}%${load}${ex.rest ? ` · rest ${ex.rest}` : ''}`
    }
    if (ex.progression_type === 'rpe') return `${sets} × ${dash(reps)} @ RPE ${dash(target)}${ex.rest ? ` · rest ${ex.rest}` : ''}`
    return `${sets} × ${dash(reps)} @ RIR ${dash(target)}${ex.rest ? ` · rest ${ex.rest}` : ''}`
  }

  function progressNote(ex) {
    if (activeDay?.client_id) return null   // a one-off workout has no weeks to progress through
    const g = guideFor(ex)
    if (!g) return null
    const pc = g.call
    const st = pc && CALL_STYLE[pc.call]
    const total = block?.weeks || (Array.isArray(ex.week_targets) ? ex.week_targets.length : 0)
    const weeks = total > 1 ? weekByWeek(ex, total) : []
    return (
      <div style={{ margin: '0 0 8px', padding: '8px 10px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--coal)', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 900, letterSpacing: '.06em', color: 'var(--muted)' }}>
            WEEK {week}{total > 1 ? ` OF ${total}` : ''}{g.change ? (g.change.changed ? ' · WHAT CHANGED' : '') : ''}
          </div>
          {g.change ? (
            <>
              <strong style={{ fontSize: 14 }}>{g.change.headline}</strong>
              {g.change.lines.map(l => <div key={l} className="muted" style={{ fontSize: 12.5, lineHeight: 1.4 }}>{l}</div>)}
            </>
          ) : (
            <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.4 }}>
              {week === 1 && total > 1 ? 'First week of the block. Pick weights that land you on the reps at the target effort; next week builds from these.' : 'Hit the reps at the target effort.'}
            </div>
          )}
        </div>
        {pc && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', borderTop: '1px solid var(--line)', paddingTop: 8 }}>
            <span style={{ flexShrink: 0, minWidth: 30, height: 30, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: 13, background: st.bg, color: st.color }}>{st.icon}</span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 900, letterSpacing: '.06em', color: 'var(--muted)' }}>TODAY, BASED ON LAST TIME</div>
              <strong style={{ fontSize: 14 }}>{pc.title}</strong>
              <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.4 }}>{pc.detail}</div>
            </div>
          </div>
        )}
        {weeks.length > 1 && (
          <details>
            <summary className="muted" style={{ fontSize: 12, cursor: 'pointer' }}>See every week of this block</summary>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 6 }}>
              {weeks.map(w => (
                <div key={w.week} style={{ display: 'flex', gap: 8, fontSize: 12.5, fontWeight: w.week === week ? 800 : 500, color: w.week === week ? 'var(--orange-hot)' : w.week < week ? 'var(--muted)' : undefined }}>
                  <span style={{ minWidth: 52 }}>Week {w.week}</span><span>{w.text}</span>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    )
  }

  // One line on what to do today, with the full guide a tap away (Update 223).
  function todayLine(ex) {
    if (ex.kind === 'conditioning') return null
    const g = guideFor(ex)
    const box = effortBox(ex)
    if (!g && !box) return null
    const headline = g?.call?.title || (g?.change?.changed ? g.change.headline : '') || 'What to aim for today'
    return (
      <details data-today style={{ background: RX_BROWN, borderRadius: 10, padding: '11px 14px' }}>
        <summary style={{ fontSize: 15, fontWeight: 700, cursor: 'pointer' }}>{headline}</summary>
        <div style={{ marginTop: 8 }}>{box}{progressNote(ex)}</div>
      </details>
    )
  }

  // The effort target spelled out, so "RIR 1-2" is never a mystery.
  function effortBox(ex) {
    if (ex.kind === 'conditioning') return null
    const type = ex.progression_type || 'rir'
    const sets = exSetTargets(ex)
    const uniq = [...new Set(sets.map(t => String(t.target ?? '')).filter(Boolean))]
    if (!uniq.length) return null
    const label = uniq.length === 1 ? effortText(type, uniq[0]) : `${type === 'rpe' ? 'RPE' : type === 'percent' ? '%' : 'RIR'} ${uniq.map(dash).join(' / ')} (see each set)`
    return (
      <div style={{ margin: '6px 0 8px', border: '1px solid var(--orange)', borderRadius: 10, padding: '8px 10px', background: 'rgba(255,85,0,0.08)' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11, fontWeight: 900, letterSpacing: '.08em', color: 'var(--orange-hot)' }}>TARGET</span>
          <strong style={{ fontSize: 16 }}>{label}</strong>
        </div>
        {uniq.length === 1 && <div style={{ fontSize: 12.5, marginTop: 2 }}>{effortMeaning(type, uniq[0])}</div>}
        {type === 'rir' && (
          <details style={{ marginTop: 4 }}>
            <summary className="muted" style={{ fontSize: 11.5, cursor: 'pointer' }}>What's RIR?</summary>
            <p className="muted" style={{ fontSize: 12, marginTop: 4, lineHeight: 1.45 }}>
              Reps In Reserve: how many more good reps you could have done when you stopped. RIR 2 = you could have done 2 more. RIR 1-2 = finish the set with 1 or 2 left. In the RIR box, log what you actually had left.
            </p>
          </details>
        )}
      </div>
    )
  }

  // If the week moves (calendar jump, or auto mode rolling over) and the day
  // that's open belongs to the other rotation, drop it rather than leaving the
  // client logging a workout that isn't scheduled this week.
  useEffect(() => {
    if (activeDay && !dayShowsInWeek(activeDay, rotations, week)) setActiveDay(null)
  }, [week, rotations])

  // On arrival: open the session tapped on Home or the Calendar, otherwise
  // today's session, so the client lands on what they're meant to do now
  // (Update 162). Only once, and never over a session they already picked.
  useEffect(() => {
    if (autoOpened.current || !movesReady || !block || !days.length || activeDay) return
    const t = location.state || {}
    if (t.targetDayId) {
      autoOpened.current = true
      if (t.targetDate) pickedDate.current = t.targetDate
      if (t.targetBlockId && t.targetBlockId !== block.id) {
        const nb = allBlocks.find(b => b.id === t.targetBlockId)
        if (!nb) return
        setBlock(nb)
        Promise.all([
          supabase.from('program_days').select('*').eq('block_id', nb.id).order('day_number').order('position'),
          supabase.from('program_rotations').select('*').eq('block_id', nb.id).order('position'),
        ]).then(([{ data: nd }, { data: nr }]) => {
          setDays(nd || []); setRotations(nr || [])
          if (t.targetWeek) setWeek(t.targetWeek)
          const d = (nd || []).find(x => x.id === t.targetDayId)
          if (d) setActiveDay(d)
        })
        return
      }
      const d = days.find(x => x.id === t.targetDayId)
      if (t.targetWeek) setWeek(t.targetWeek)
      if (d) { setActiveDay(d); return }
    }
    autoOpened.current = true
    const today = localDateStr()
    const todays = byThisWeek(days.filter(d => (d.track || 'exercise') !== 'lifestyle' && dayShowsInWeek(d, rotations, week) && sessionDateThisWeek(d) === today))
    if (todays.length) setActiveDay(todays.find(d => (d.track || 'exercise') === 'exercise') || todays[0])
  }, [block, days, rotations, week, moves, movesReady])

  useEffect(() => {
    if (!profile) return
    Promise.all([
      libraryQ(supabase),
      alternativesQ(supabase),
    ]).then(([l, a]) => setSwapLib({ library: l.data || [], alts: a.error ? [] : a.data || [] }))
  }, [profile?.id])
  useEffect(() => {
    if (!profile) return
    supabase.from('exercise_swaps').select('*').eq('client_id', profile.id).eq('swap_date', sessionDate)
      .then(({ data, error }) => { if (!error) setSwaps(Object.fromEntries((data || []).map(w => [w.exercise_id, w]))) })
  }, [profile?.id, activeDay?.id, sessionDate])
  useEffect(() => {
    if (!profile) return
    blockSwapsQ(supabase, profile.id)
      .then(({ data, error }) => { if (!error) setBlockSwaps(Object.fromEntries((data || []).map(w => [w.exercise_id, w]))) })
  }, [profile?.id, activeDay?.id])
  useEffect(() => {
    if (!profile) return
    supabase.from('session_gyms').select('day_id, session_date, gym, updated_at').eq('client_id', profile.id)
      .order('updated_at', { ascending: false }).limit(200)
      .then(({ data, error }) => { if (!error) setGymRows(data || []) })
  }, [profile?.id])
  useEffect(() => {
    if (activeDay) setGym(roadPick(gymRows, activeDay.id, sessionDate, events) || homeGym)
  }, [activeDay?.id, sessionDate, gymRows, events])
  // where they train when they're not on the road, and whether this workout can go on the road
  const homeGym = activeDay ? pickGym(homeRows(gymRows), activeDay.id, sessionDate) : 'main'
  const canRoad = !!activeDay && (activeDay.track || 'exercise') === 'exercise' && baseExercises.some(ex => ex.kind !== 'conditioning')
  async function chooseGym(g) {
    if (!activeDay || g === gym) return
    setGym(g)
    const row = { client_id: profile.id, day_id: activeDay.id, session_date: sessionDate, gym: g, updated_at: new Date().toISOString() }
    setGymRows(rows => [row, ...rows.filter(r => !(r.day_id === row.day_id && r.session_date === row.session_date))])
    const { error } = await supabase.from('session_gyms').upsert(row, { onConflict: 'client_id,day_id,session_date' })
    if (error && !/session_gyms/.test(error.message)) console.warn('gym choice not saved:', error.message)
  }
  // "Last time" and History follow the gym: home sets compare to home sets.
  // On the road they compare to road sets, and road sets stay out of gym numbers.
  const shownRef = useRef(null)
  shownRef.current = logs => (onRoad
    ? logsForRoad(logs, exercises, gym, gymRows, activeDay?.id)
    : logsForGym(logsForRoad(logs, exercises, gym, gymRows, activeDay?.id), exercises, baseExercises))
  const gymKey = exercises.map(e => e.id + ':' + e.name).join('|')
  useEffect(() => {
    const { logs } = loaded.current
    if (!logs?.length) return
    const g = shownRef.current(logs)
    setLastSession(buildLastSession(g, sessionDate))
    setHistory(buildHistory(g, sessionDate, 3))
  }, [gymKey, gym, gymRows])
  function roadCard() {
    const stuck = exercises.filter(ex => ex.roadStuck && !ex.swappedFrom)
    const cardio = exercises.some(ex => ex.kind === 'conditioning')
    return (
      <div className="card" style={{ padding: '12px 14px', borderLeft: '3px solid var(--orange)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div>
          <strong style={{ fontSize: 15 }}>✈️ Road Warrior mode</strong>
          <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>Same workout, same sets and effort, with lifts you can do where you are. Log it like normal.</div>
        </div>
        <div role="radiogroup" aria-label="What do you have?" style={{ display: 'flex', background: 'var(--steel)', borderRadius: 10, padding: 3 }}>
          {ROAD_KITS.map(([k, label]) => (
            <button key={k} role="radio" aria-checked={gym === k} onClick={() => chooseGym(k)}
              style={{ flex: 1, padding: '9px 10px', fontSize: 13.5, fontWeight: 800, borderRadius: 8, border: 'none', background: gym === k ? 'var(--orange)' : 'transparent', color: gym === k ? '#000' : 'var(--muted)' }}>{label}</button>
          ))}
        </div>
        <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.45 }}>
          Too light? Lower it slowly, pause at the bottom, and keep going until you hit the target effort, even if that’s more reps.
          {cardio && ' No bike or rower? Use a treadmill, stairs or shadow wrestling for the same work and rest.'}
        </div>
        {stuck.length > 0 && <div style={{ fontSize: 12.5, color: 'var(--orange-hot)' }}>No road version for {stuck.map(ex => ex.name).join(', ')}. Do it if you can, or skip it.</div>}
        <button className="btn-ghost" style={{ alignSelf: 'flex-start', padding: '7px 12px', fontSize: 12.5 }} onClick={() => chooseGym(homeGym)}>Back to my normal workout</button>
      </div>
    )
  }
  function gymToggle() {
    if (onRoad) return canRoad ? roadCard() : null
    if (!dayHasGymVersions(baseExercises)) return null
    const labels = gymLabels(program)
    return (
      <div className="card" style={{ padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13.5, fontWeight: 800 }}>Where are you training?</span>
        <div role="radiogroup" aria-label="Gym" style={{ display: 'flex', background: 'var(--steel)', borderRadius: 10, padding: 3, flex: '1 1 220px' }}>
          {[['main', labels.main], ['alt', labels.alt]].map(([k, label]) => (
            <button key={k} role="radio" aria-checked={gym === k} onClick={() => chooseGym(k)}
              style={{ flex: 1, padding: '9px 10px', fontSize: 13.5, fontWeight: 800, borderRadius: 8, border: 'none', background: gym === k ? 'var(--orange)' : 'transparent', color: gym === k ? '#000' : 'var(--muted)' }}>{label}</button>
          ))}
        </div>
      </div>
    )
  }
  async function doSwap(ex, alt) {
    const from_name = ex.swappedFrom || ex.name
    const base = { client_id: profile.id, exercise_id: ex.id, from_name, alt_library_id: alt.id, alt_name: alt.name, reason: swapReason }
    setSwapFor(null)
    if (swapScope === 'block' && !onRoad) {
      // kept for every session of this exercise until the block ends; replaces any one-day swap today
      setBlockSwaps(m => ({ ...m, [ex.id]: base }))
      setSwaps(m => { const n = { ...m }; delete n[ex.id]; return n })
      const { error } = await supabase.from('exercise_block_swaps').upsert(base, { onConflict: 'client_id,exercise_id' })
      await supabase.from('exercise_swaps').delete().eq('client_id', profile.id).eq('exercise_id', ex.id).eq('swap_date', sessionDate)
      if (error) alert('Swap shows for now but wasn’t saved: ' + error.message)
      return
    }
    const row = { ...base, swap_date: sessionDate }
    setSwaps(m => ({ ...m, [ex.id]: row }))
    const { error } = await supabase.from('exercise_swaps').upsert(row, { onConflict: 'client_id,exercise_id,swap_date' })
    if (error) alert('Swap shows for now but wasn’t saved: ' + error.message)
  }
  // back to the programmed exercise: clears today's swap and any block-long one
  async function undoSwap(ex) {
    if (onRoad) {   // only today's swap: one kept for the block is part of the program they're on
      setSwaps(m => { const n = { ...m }; delete n[ex.id]; return n }); setSwapFor(null)
      await supabase.from('exercise_swaps').delete().eq('client_id', profile.id).eq('exercise_id', ex.id).eq('swap_date', sessionDate)
      return
    }
    const drop = m => { const n = { ...m }; delete n[ex.id]; return n }
    setSwaps(drop); setBlockSwaps(drop); setSwapFor(null)
    await Promise.all([
      supabase.from('exercise_swaps').delete().eq('client_id', profile.id).eq('exercise_id', ex.id).eq('swap_date', sessionDate),
      supabase.from('exercise_block_swaps').delete().eq('client_id', profile.id).eq('exercise_id', ex.id),
    ])
  }
  function openSwap(ex) {
    const reason = ex.swapReason || (onRoad ? 'equipment' : 'taken')
    setSwapReason(reason); setSwapScope(ex.swapScope || scopeForReason(reason)); setSwapFor(ex)
  }
  function swapButton(ex) {
    if (ex.kind === 'conditioning') return null
    return <button onClick={() => openSwap(ex)} className="btn-ghost" style={{ padding: '3px 9px', fontSize: 11, borderColor: ex.swappedFrom ? 'var(--orange)' : undefined }} title="Swap this exercise">⇄ Swap</button>
  }
  function swappedNote(ex) {
    if (ex.road && !ex.swappedFrom) return <div style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 700, width: '100%' }}>✈️ {ex.gymLabel} version of {ex.gymFrom}</div>
    if (ex.gymFrom && !ex.swappedFrom) return <div style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 700, width: '100%' }}>{ex.gymLabel} version · {ex.gymFrom} at {gymLabels(program).main}</div>
    return ex.swappedFrom ? <div style={{ fontSize: 12, color: 'var(--orange-hot)', fontWeight: 700, width: '100%' }}>⇄ Swapped from {ex.swappedFrom} {ex.swapScope === 'block' ? 'for this block' : 'for today'}</div> : null
  }

  useEffect(() => {
    if (!activeDay) return
    exercisesQ(supabase, activeDay.id)
      .then(({ data }) => {
        setExercises((activeDay?.track || 'exercise') === 'lifestyle' ? data || [] : withLetters(data))
        const init = {}
        for (const ex of data || []) {
          const wt = Array.isArray(ex.week_targets) ? ex.week_targets[week - 1] : null
          const sets = wt?.sets ?? ex.sets
          init[ex.id] = Array.from({ length: sets }, () => ({ weight: '', reps: '', rir: '' }))
        }
        setLog(init)
        setResults({})
        setDoneSets(new Set())
        const ids = (data || []).map(ex => ex.id)
        const picked = pickedDate.current
        pickedDate.current = null
        loaded.current = { ids, init, logs: [] }
        if (!ids.length) { setLastSession({}); setHistory({}); setSessionDate(todayStr()); return }

        // Every set ever logged for these exercises, newest first. It gives
        // "last session" / history, and tells us which date this session's sets
        // belong to: a client coming back to fix a workout lands on the day it
        // was logged, not on a blank today (Update 201). Older rows from before
        // logged_date existed fall back to the date part of logged_at.
        exerciseLogsQ(supabase, profile.id, ids)
          .then(({ data: logs }) => {
            loaded.current.logs = logs || []
            const waiting = readPending(profile.id).filter(r => !r._delete && ids.includes(r.exercise_id))
            const date = pickSessionDate({
              picked, today: todayStr(), addDays: addDaysStr,
              logDates: [...(isOffline() ? readSent(profile.id, todayStr()).filter(r => ids.includes(r.exercise_id)).map(r => r.logged_date) : []), ...(logs || []).filter(l => l.weight || l.reps).map(logDate), ...waiting.map(r => r.logged_date)],
            })
            openSessionDate(date)
          })
        if (ids.length) {
          supabase.from('exercise_comments').select('exercise_id').in('exercise_id', ids)
            .then(({ data }) => {
              const counts = {}
              for (const c of data || []) counts[c.exercise_id] = (counts[c.exercise_id] || 0) + 1
              setCommentCounts(counts)
            })
        } else setCommentCounts({})
        if (ids.length) {
          supabase.from('exercise_flags').select('exercise_id').eq('client_id', profile.id).eq('resolved', false).in('exercise_id', ids)
            .then(({ data }) => setFlaggedIds(new Set((data || []).map(f => f.exercise_id))))
        }
      })
  }, [activeDay, week])

  // Show the sets saved for `date` (and anything still waiting on the phone for
  // it), with "last time" / history counted from the day before it.
  function openSessionDate(date) {
    const { ids, init, logs } = loaded.current
    setSessionDate(date)
    setLog(init)
    setResults({})
    setDoneSets(new Set())
    const gymLogs = shownRef.current(logs)
    setLastSession(buildLastSession(gymLogs, date))
    setHistory(buildHistory(gymLogs, date, 3))
    if (!ids.length) return
    supabase.from('workout_logs').select('exercise_id, set_number, weight, reps, rir, result_text')
      .eq('client_id', profile.id).eq('logged_date', date).in('exercise_id', ids)
      .then(({ data: serverLogs }) => {
        if (loaded.current.ids !== ids) return   // they've moved on to another workout
        showSaved(serverLogs)
      })
    // what's on this phone shows right away, without waiting for signal (Update 218)
    showSaved(null)
    function showSaved(serverLogs) {
      // anything still waiting on the phone wins: it's newer (Update 165)
      const waiting = readPending(profile.id).filter(r => r.logged_date === date && ids.includes(r.exercise_id))
      // no signal: sets sent earlier today come from the phone's own copy (Update 218)
      const sent = isOffline() ? readSent(profile.id, date).filter(r => ids.includes(r.exercise_id)) : []
      const dayLogs = withPending(withPending(serverLogs || [], sent), waiting)
      if (!dayLogs?.length) return
      setLog(prev => {
        const next = { ...prev }
        for (const row of dayLogs) {
          if (!next[row.exercise_id]) continue
          const idx = row.set_number - 1
          if (idx < 0) continue
          // a set logged beyond what's programmed (an extra set) still shows, so it can be fixed
          const rows = [...next[row.exercise_id]]
          while (rows.length <= idx) rows.push({ weight: '', reps: '', rir: '' })
          rows[idx] = { weight: row.weight ?? '', reps: row.reps ?? '', rir: row.rir ?? '' }
          next[row.exercise_id] = rows
        }
        return next
      })
      // anything already saved counts as done, so the ticks survive a refresh
      setDoneSets(new Set(dayLogs.filter(r => r.weight || r.reps).map(r => `${r.exercise_id}-${r.set_number}`)))
      const resultsInit = {}
      for (const row of dayLogs) if (row.result_text) resultsInit[row.exercise_id] = row.result_text
      if (Object.keys(resultsInit).length) setResults(r => ({ ...r, ...resultsInit }))
    }
  }

  async function openExerciseComments(exId) {
    if (openComments === exId) { setOpenComments(null); return }
    setOpenComments(exId)
    const { data } = await supabase.from('exercise_comments').select('*').eq('exercise_id', exId).order('created_at')
    setComments(c => ({ ...c, [exId]: data || [] }))
  }

  async function sendExerciseComment(exId) {
    if (!commentText.trim()) return
    const body = commentText.trim()
    setCommentText('')
    await supabase.from('exercise_comments').insert({ exercise_id: exId, author_id: profile.id, body })
    const { data } = await supabase.from('exercise_comments').select('*').eq('exercise_id', exId).order('created_at')
    setComments(c => ({ ...c, [exId]: data || [] }))
    setCommentCounts(c => ({ ...c, [exId]: (c[exId] || 0) + 1 }))
  }

  async function submitFlag(exId) {
    if (!flagNote.trim()) return
    await supabase.from('exercise_flags').insert({ exercise_id: exId, client_id: profile.id, note: flagNote.trim() })
    setFlagNote(''); setFlagging(null)
    setFlaggedIds(f => new Set([...f, exId]))
  }

  // ---- auto-save: each set gets its own debounce timer, keyed so editing
  // Set 2 doesn't reset/cancel a pending save for Set 1 ----
  function autoSaveSet(exId, setNumber, s, exerciseName) {
    const key = `${exId}-${setNumber}`
    const track = logTrack
    const date = sessionDate
    clearTimeout(saveTimers.current[key])
    saveTimers.current[key] = setTimeout(async () => {
      setSavingSets(prev => new Set(prev).add(key))
      // weight AND reps wiped = take the set off the log (fixing a mistake, Update 201)
      const res = (!s.weight && !s.reps)
        ? await deleteSet(supabase, { client_id: profile.id, exercise_id: exId, set_number: setNumber, logged_date: date })
        : await saveSet(supabase, {
          client_id: profile.id, exercise_id: exId, exercise_name: exerciseName,
          set_number: setNumber, weight: toNum(s.weight), reps: toNum(s.reps), rir: toNum(s.rir),
          logged_date: date, session_track: track,
        })
      setSavingSets(prev => { const n = new Set(prev); n.delete(key); return n })
      markPending(key, !res.ok)
      if (!s.weight && !s.reps) {
        setDoneSets(prev => { if (!prev.has(key)) return prev; const n = new Set(prev); n.delete(key); return n })
        setPrSets(m => { if (!(key in m)) return m; const n = { ...m }; delete n[key]; return n })
        return
      }
      // PRs are for today's lifting, not for corrections to an old session
      if (res.ok && track !== 'conditioning' && date === todayStr()) checkPr(key, exerciseName, s).catch(() => {})
    }, 900)
  }

  // the interval timer fills a round's time in for them, unless they typed one
  function fillIfEmpty(exId, i, field, value) {
    setLog(l => {
      const cur = l[exId]?.[i]
      if (!cur || (cur[field] !== undefined && cur[field] !== '' && cur[field] !== null)) return l
      const updated = l[exId].map((s, j) => j === i ? { ...s, [field]: value } : s)
      const ex = exercises.find(e => e.id === exId)
      autoSaveSet(exId, i + 1, updated[i], ex?.name)
      return { ...l, [exId]: updated }
    })
  }

  function updateSet(exId, i, field, value) {
    setLog(l => {
      const updated = l[exId].map((s, j) => j === i ? { ...s, [field]: value } : s)
      const ex = exercises.find(e => e.id === exId)
      autoSaveSet(exId, i + 1, updated[i], ex?.name)
      return { ...l, [exId]: updated }
    })
  }

  function autoSaveResult(exId, value, exerciseName) {
    const key = `result-${exId}`
    const track = logTrack
    const date = sessionDate
    clearTimeout(saveTimers.current[key])
    saveTimers.current[key] = setTimeout(async () => {
      setSavingSets(prev => new Set(prev).add(key))
      const text = (value ?? '').toString().trim()
      const res = !text
        ? await deleteSet(supabase, { client_id: profile.id, exercise_id: exId, set_number: 1, logged_date: date })
        : await saveSet(supabase, {
          client_id: profile.id, exercise_id: exId, exercise_name: exerciseName,
          set_number: 1, result_text: text,
          logged_date: date, session_track: track,
        })
      setSavingSets(prev => { const n = new Set(prev); n.delete(key); return n })
      markPending(`${exId}-1`, !res.ok)
    }, 900)
  }

  function updateResult(exId, value, exerciseName) {
    setResults(r => ({ ...r, [exId]: value }))
    autoSaveResult(exId, value, exerciseName)
  }

  // manual "Save workout" stays as a confirmation/backstop pass — uses the
  // same upsert key so it can never create a duplicate alongside auto-saves
  async function saveWorkout() {
    const rows = []
    for (const ex of exercises) {
      (log[ex.id] || []).forEach((s, i) => {
        if (s.weight || s.reps) rows.push({
          client_id: profile.id, exercise_id: ex.id, exercise_name: ex.name,
          set_number: i + 1, weight: toNum(s.weight), reps: toNum(s.reps), rir: toNum(s.rir),
          logged_date: sessionDate, session_track: logTrack,
        })
      })
    }
    for (const ex of exercises) {
      if (ex.kind === 'conditioning' && (results[ex.id] || '').toString().trim()) {
        rows.push({
          client_id: profile.id, exercise_id: ex.id, exercise_name: ex.name, set_number: 1,
          result_text: results[ex.id].toString().trim(), logged_date: sessionDate, session_track: logTrack,
        })
      }
    }
    if (!rows.length) return
    let failed = 0
    for (const r of rows) {
      const res = await saveSet(supabase, r)
      markPending(`${r.exercise_id}-${r.set_number}`, !res.ok)
      if (!res.ok) failed++
    }
    if (!failed) { setSaved(true); setTimeout(() => setSaved(false), 2500) }
    else alert(`No signal right now. ${failed} set${failed === 1 ? ' is' : 's are'} saved on your phone and will send automatically when you're back online.`)
  }

  // ---- sets waiting on signal (Update 165) ----
  function markPending(key, on) {
    setPendingSets(prev => {
      if (on === prev.has(key)) return prev
      const n = new Set(prev); on ? n.add(key) : n.delete(key); return n
    })
  }
  function syncPendingFromStore() {
    if (!profile) return
    setPendingSets(new Set(readPending(profile.id).map(r => `${r.exercise_id}-${r.set_number}`)))
  }
  async function retryPending() {
    if (!profile) return
    await flushPending(supabase, profile.id)
    syncPendingFromStore()
  }
  // try again when signal comes back, when the app comes to the front, and
  // every 20 seconds while anything is waiting
  useEffect(() => {
    if (!profile) return
    syncPendingFromStore()
    retryPending()
    const onBack = () => { if (document.visibilityState !== 'hidden') retryPending() }
    window.addEventListener('online', onBack)
    document.addEventListener('visibilitychange', onBack)
    return () => { window.removeEventListener('online', onBack); document.removeEventListener('visibilitychange', onBack) }
  }, [profile?.id])
  useEffect(() => {
    if (!pendingSets.size) return
    const t = setInterval(retryPending, 20000)
    return () => clearInterval(t)
  }, [pendingSets.size > 0])

  // ---- pieces shared by the list view and focus mode ----
  function renderComments(ex) {
    return (
      <>
          {openComments === ex.id && (
            <div style={{ background: 'var(--steel)', borderRadius: 8, padding: 10, margin: '6px 0' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 180, overflowY: 'auto' }}>
                {(comments[ex.id] || []).map(c => (
                  <div key={c.id} style={{ fontSize: 12.5 }}>
                    <strong>{c.author_id === profile.id ? 'You' : 'Coach'}: </strong>{c.body}
                    <span className="muted" style={{ fontSize: 10.5, marginLeft: 6 }}>{new Date(c.created_at).toLocaleDateString()}</span>
                  </div>
                ))}
                {(comments[ex.id] || []).length === 0 && <p className="muted" style={{ fontSize: 12 }}>No notes on this exercise yet.</p>}
              </div>
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <input placeholder="Add a note or question…" value={commentText} onChange={e => setCommentText(e.target.value)} onKeyDown={e => e.key === 'Enter' && sendExerciseComment(ex.id)} style={{ padding: '6px 8px', fontSize: 12.5 }} />
                <button className="btn-ghost" style={{ padding: '6px 10px', fontSize: 12 }} onClick={() => sendExerciseComment(ex.id)}>Send</button>
              </div>
            </div>
          )}
      </>
    )
  }

  function renderExtras(ex, opts = {}) {
    return (
      <>
          {flaggedIds.has(ex.id) && flagging !== ex.id && (
            <p style={{ fontSize: 11.5, color: 'var(--red)', margin: '2px 0 0' }}>⚠️ Flagged for your coach — they'll follow up.</p>
          )}
          {flagging === ex.id && (
            <div style={{ background: 'rgba(214,69,69,0.12)', border: '1px solid var(--red)', borderRadius: 8, padding: 10, margin: '6px 0' }}>
              <span className="eyebrow" style={{ fontSize: 10, color: 'var(--red)' }}>What's bothering you?</span>
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <input placeholder="e.g. sharp pinch in left shoulder on the way up" value={flagNote} onChange={e => setFlagNote(e.target.value)} onKeyDown={e => e.key === 'Enter' && submitFlag(ex.id)} style={{ padding: '6px 8px', fontSize: 12.5 }} />
                <button className="btn-ghost" style={{ padding: '6px 10px', fontSize: 12, borderColor: 'var(--red)', color: 'var(--red)' }} onClick={() => submitFlag(ex.id)}>Flag</button>
              </div>
            </div>
          )}
          {!opts.noComments && renderComments(ex)}
      </>
    )
  }

  function renderFormCheck(ex) {
    if (!canFilm || sessionTrack === 'lifestyle') return null
    const sets = ex.kind === 'conditioning' ? [] : (log[ex.id] || [])
    let lastDone = 0
    sets.forEach((_, i) => { if (doneSets.has(`${ex.id}-${i + 1}`)) lastDone = i + 1 })
    // conditioning rounds log time or distance, which isn't "reps" on a clip
    return <ExerciseFormCheck key={`fc-${ex.id}-${sessionDate}`} profile={profile} ex={ex} date={sessionDate} lastDone={lastDone}
      sets={unitFor(ex) ? sets.map(() => ({})) : sets} checks={formChecks} onChanged={reloadFormChecks} />
  }

  function renderConditioning(ex) {
    return (
      <>
          {ex.kind === 'conditioning' && ex.description && (
            <p style={{ fontSize: 13.5, margin: '4px 0 8px', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{ex.description}</p>
          )}
          {ex.kind === 'conditioning' && !ex.tracking_type && (
            <input placeholder="Result (time, rounds, notes)" value={results[ex.id] || ''}
              onChange={e => updateResult(ex.id, e.target.value, ex.name)} style={{ marginTop: 4 }} />
          )}
          {ex.kind === 'conditioning' && ex.tracking_type === 'count' && (
            <input inputMode="numeric" placeholder="Count" value={results[ex.id] || ''}
              onChange={e => updateResult(ex.id, e.target.value, ex.name)} style={{ marginTop: 4 }} />
          )}
          {ex.kind === 'conditioning' && ex.tracking_type === 'time' && (
            <input type="time" value={results[ex.id] || ''}
              onChange={e => updateResult(ex.id, e.target.value, ex.name)} style={{ marginTop: 4 }} />
          )}
          {ex.kind === 'conditioning' && ex.tracking_type === 'yesno' && (
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              {['Yes', 'No'].map(v => (
                <button key={v} type="button" className={results[ex.id] === v ? 'btn' : 'btn-ghost'}
                  style={{ flex: 1, padding: '10px 0', fontSize: 13 }}
                  onClick={() => updateResult(ex.id, v, ex.name)}>{v}</button>
              ))}
            </div>
          )}
          {ex.kind === 'conditioning' && ex.tracking_type === 'scale' && (
            <div style={{ marginTop: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 700, marginBottom: 4 }}>
                <span>Quality</span><span style={{ color: 'var(--orange-hot)' }}>{results[ex.id] || 5}/10</span>
              </div>
              <input type="range" min="1" max="10" value={results[ex.id] || 5}
                onChange={e => updateResult(ex.id, e.target.value, ex.name)}
                style={{ accentColor: 'var(--orange)', padding: 0 }} />
            </div>
          )}
      </>
    )
  }

  // Conditioning pieces: one number per round in the piece's own unit (secs,
  // mins, metres, yards). Ticking an empty round logs what was prescribed, so
  // a client who did exactly the session can tick through it.
  function renderCardioGrid(ex, big = false) {
    const unit = unitFor(ex)
    const rows = log[ex.id] || []
    const targets = exSetTargets(ex)
    const last = lastSession[ex.id]
    const cols = big ? GRID_COLS_CARDIO_BIG : GRID_COLS_CARDIO
    const cStyle = big ? cellStyleBig : cellStyle
    const short = { min: 'min', sec: 's', m: 'm', yd: 'yd' }[unit]
    const anyLast = last && Object.keys(last.sets).length > 0
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
        {ex.metric === 'time' && (
          <IntervalTimer rounds={rows.length || targets.length || 1} work={targets[0]?.reps || ex.reps} rest={ex.rest}
            onRoundDone={(i, secs) => fillIfEmpty(ex.id, i, 'reps', secondsToUnit(secs, unit))} />
        )}
        <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 6, padding: '0 2px 2px', fontSize: 10.5, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--muted)' }}>
          <div>{rows.length > 1 ? 'Rnd' : ''}</div>
          <div>Last</div>
          <div style={{ textAlign: 'center' }}>{UNIT_LABEL[unit]}</div>
          <div />
        </div>
        {rows.map((s, i) => {
          const key = `${ex.id}-${i + 1}`
          const isDone = doneSets.has(key)
          const prev = last?.sets?.[i + 1]
          const t = targets[i] || {}
          const label = `${ex.name} round ${i + 1}`
          return (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: cols, gap: 6, alignItems: 'center', padding: '5px 2px', borderRadius: 10, background: isDone ? 'rgba(74,155,209,0.14)' : 'transparent', transition: 'background 0.2s' }}>
              <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
                <span style={{ fontSize: big ? 17 : 15, fontWeight: 800 }}>{i + 1}</span>
                {t.reps != null && t.reps !== '' && <span className="muted" style={{ fontSize: 10.5, whiteSpace: 'nowrap' }}>{dash(t.reps)}</span>}
              </div>
              <div className="muted" style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {prev?.reps ? `${prev.reps} ${short}` : '—'}
                {savingSets.has(key) ? <div style={{ fontSize: 10 }}>Saving…</div> : pendingSets.has(key) && <div style={{ fontSize: 10, color: 'var(--orange-hot)' }}>Not sent yet</div>}
              </div>
              <input inputMode="numeric" aria-label={`${label} ${UNIT_LABEL[unit].toLowerCase()}`} value={s.reps}
                placeholder={suggestion(ex, i, 'reps')} enterKeyHint="next"
                ref={el => { cellRefs.current[`${ex.id}|${i}|reps`] = el }}
                onChange={e => updateSet(ex.id, i, 'reps', e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); focusNext(ex.id, i, 'reps') } }}
                style={cStyle} />
              <button type="button" onClick={() => toggleDone(ex, i)}
                aria-label={`${isDone ? 'Unmark' : 'Mark'} ${label} done`} aria-pressed={isDone}
                style={{ width: big ? 46 : 42, height: big ? 46 : 42, padding: 0, borderRadius: 23, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, fontWeight: 900, cursor: 'pointer',
                  background: isDone ? CONDITIONING_COLOR : 'transparent', color: isDone ? '#06121B' : 'var(--muted)',
                  border: isDone ? `1px solid ${CONDITIONING_COLOR}` : '1.5px solid #3A3A40' }}>
                ✓
              </button>
            </div>
          )
        })}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', marginTop: 4, flexWrap: 'wrap' }}>
          {anyLast
            ? <button type="button" className="btn-ghost" onClick={() => copyLastWeek(ex)} style={{ padding: '8px 12px', fontSize: 12.5 }}>⧉ Copy last session</button>
            : <span className="muted" style={{ fontSize: 11.5 }}>Tap ✓ if you did it as written — it logs the target for you</span>}
          {!big && ex.metric !== 'time' && <RestTimer restText={ex.rest} />}
        </div>
      </div>
    )
  }

  // The set-by-set logging grid. `big` is the focus-mode size.
  function renderSetGrid(ex, big = false) {
            if (unitFor(ex)) return renderCardioGrid(ex, big)
            const rows = log[ex.id] || []
            const targets = exSetTargets(ex)
            const last = lastSession[ex.id]
            const repsHead = ex.metric === 'time' ? 'Secs' : ex.metric === 'distance' ? 'Dist' : 'Reps'
            const effortHead = ex.progression_type === 'rpe' ? 'RPE' : 'RIR'
            const plateWeight = [...rows].reverse().find(r => r.weight)?.weight || ''
            const anyLast = last && Object.keys(last.sets).length > 0
            const cols = big ? GRID_COLS_BIG : GRID_COLS
            const cStyle = big ? cellStyleBig : cellStyle
            return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
              {ex.metric === 'time' && (
                <IntervalTimer rounds={rows.length || targets.length || 1} work={targets[0]?.reps || ex.reps} rest={ex.rest}
                  onRoundDone={(i, secs) => fillIfEmpty(ex.id, i, 'reps', String(secs))} />
              )}
              <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 6, padding: '0 2px 2px', fontSize: 10.5, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--muted)' }}>
                <div>Set</div>
                <div>Last</div>
                <div style={{ textAlign: 'center' }}>Lbs</div>
                <div style={{ textAlign: 'center' }}>{repsHead}</div>
                <div style={{ textAlign: 'center' }} title={effortHead === 'RIR' ? 'Reps you had left in the tank' : 'How hard it felt, out of 10'}>{effortHead === 'RIR' ? 'RIR left' : effortHead}</div>
                <div />
              </div>
              {rows.map((s, i) => {
                const key = `${ex.id}-${i + 1}`
                const isSaving = savingSets.has(key)
                const isDone = doneSets.has(key)
                const prev = last?.sets?.[i + 1]
                const up = beatLast(s, prev)
                const t = targets[i] || {}
                const label = `${ex.name} set ${i + 1}`
                const cell = field => ({
                  ref: el => { cellRefs.current[`${ex.id}|${i}|${field}`] = el },
                  value: s[field],
                  placeholder: suggestion(ex, i, field),
                  enterKeyHint: 'next',
                  onChange: e => updateSet(ex.id, i, field, e.target.value),
                  onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); focusNext(ex.id, i, field) } },
                  style: cStyle,
                })
                return (
                  <div key={i} style={{ display: 'grid', gridTemplateColumns: cols, gap: 6, alignItems: 'center', padding: '5px 2px', borderRadius: 10, background: isDone ? 'rgba(255,85,0,0.10)' : 'transparent', transition: 'background 0.2s' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
                      <span style={{ fontSize: big ? 17 : 15, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 2 }}>
                        {i + 1}
                        {up && <span title="Beat last time" aria-label="Beat last time" style={{ color: 'var(--orange-hot)', fontSize: 12 }}>▲</span>}
                      </span>
                      {t.reps != null && t.reps !== '' && <span className="muted" style={{ fontSize: 10.5 }}>{dash(t.reps)}</span>}
                      {t.target != null && t.target !== '' && ex.progression_type !== 'percent' && <span style={{ fontSize: 10, fontWeight: 800, color: 'var(--orange-hot)', whiteSpace: 'nowrap' }}>{effortHead} {dash(t.target)}</span>}
                    </div>
                    <div className="muted" style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums', lineHeight: 1.3, whiteSpace: big ? 'normal' : 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {prev ? `${prev.weight || '–'} ×${big ? '\u00a0' : ' '}${prev.reps || '–'}` : '—'}
                      {isSaving && <div style={{ fontSize: 10 }}>Saving…</div>}
                      {!isSaving && pendingSets.has(key) && <div title="Saved on your phone. Sends when you have signal." style={{ fontSize: 10, fontWeight: 800, color: 'var(--orange-hot)' }}>Not sent yet</div>}
                      {!isSaving && prSets[key] && <div title={prSets[key]} style={{ fontSize: 10.5, fontWeight: 900, color: 'var(--orange-hot)' }}>🏆 PR</div>}
                    </div>
                    <input inputMode="decimal" aria-label={`${label} weight`} {...cell('weight')} />
                    <input inputMode="numeric" aria-label={`${label} ${repsHead.toLowerCase()}`} {...cell('reps')} />
                    <input inputMode="decimal" aria-label={`${label} ${effortHead}`} {...cell('rir')} />
                    <button type="button" onClick={() => toggleDone(ex, i)}
                      aria-label={`${isDone ? 'Unmark' : 'Mark'} ${label} done`} aria-pressed={isDone}
                      style={{ width: 42, height: 42, padding: 0, borderRadius: 23, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, fontWeight: 900, cursor: 'pointer',
                        background: isDone ? 'var(--orange)' : 'transparent', color: isDone ? '#140A02' : 'var(--muted)',
                        border: isDone ? '1px solid var(--orange)' : '1.5px solid #3A3A40' }}>
                      ✓
                    </button>
                  </div>
                )
              })}
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', marginTop: 4, flexWrap: 'wrap' }}>
                {anyLast
                  ? <button type="button" className="btn-ghost" onClick={() => copyLastWeek(ex)} style={{ padding: '8px 12px', fontSize: 12.5 }}>⧉ Copy last session</button>
                  : <span className="muted" style={{ fontSize: 11.5 }}>First time logging this one</span>}
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <PlateCalc weight={plateWeight} />
                  {!big && <RestTimer restText={ex.rest} />}
                </div>
              </div>
            </div>
            )
  }

  function renderCard(ex, grouped) {
    return (
        <div className="card" key={ex.id} style={grouped ? { border: 'none', borderRadius: 8 } : undefined}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4, flexWrap: 'wrap', alignItems: 'center' }}>
            {ex.icon_url && <img className="thumb" src={ex.icon_url} alt="" style={{ width: 42, height: 42, borderRadius: 8, objectFit: 'cover', marginRight: -2 }} />}
            <strong style={{ fontSize: 15 }}>{ex.letter && <span style={{ color: 'var(--orange-hot)' }}>{ex.letter}) </span>}{ex.name}</strong>
            {swappedNote(ex)}
            <span style={{ marginLeft: 'auto' }}>{swapButton(ex)}</span>
            <button onClick={() => setFlagging(flagging === ex.id ? null : ex.id)} className="btn-ghost"
              style={{ padding: '3px 9px', fontSize: 11, color: flaggedIds.has(ex.id) ? 'var(--red)' : undefined, borderColor: flaggedIds.has(ex.id) ? 'var(--red)' : undefined }}
              title="Flag pain or discomfort">⚠️</button>
            <button onClick={() => openExerciseComments(ex.id)} className="btn-ghost" style={{ padding: '3px 9px', fontSize: 11 }}>
              💬 {commentCounts[ex.id] > 0 ? commentCounts[ex.id] : ''}
            </button>
            {ex.kind !== 'conditioning' && <span style={{ color: 'var(--orange-hot)', fontSize: 13, fontWeight: 700 }}>{targetText(ex)}</span>}
          </div>
          {effortBox(ex)}
          {progressNote(ex)}
          {renderExtras(ex)}
          {ex.kind !== 'conditioning' && ex.progression_type === 'percent' && !maxes[(ex.based_on_lift || ex.name).toLowerCase()] && (
            <p className="muted" style={{ fontSize: 12.5, marginBottom: 6 }}>No max on file for {ex.based_on_lift || ex.name} — ask your coach to set it.</p>
          )}
          {ex.notes && <p style={{ fontSize: 12.5, marginBottom: 8, whiteSpace: 'pre-wrap', borderLeft: '2px solid var(--orange)', paddingLeft: 8 }}>{ex.notes}</p>}
          {ex.video_url && (
            <a href={ex.video_url} target="_blank" rel="noreferrer"
              style={{ display: 'inline-block', fontSize: 12.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>
              ▶ Watch demo
            </a>
          )}
          {renderFormCheck(ex)}
          {ex.kind === 'conditioning' && renderConditioning(ex)}
          {ex.kind !== 'conditioning' && renderSetGrid(ex)}
        </div>
    )
  }

  // ---------------- moving a session ----------------
  // Day 1 = Monday for every client (Update 162). The coach's days are the
  // default; the client can move any lifting or conditioning session to another
  // day of THIS week, and next week starts back on the coach's days. They can
  // open and log any session any day regardless; moving is about the schedule.
  const thisWeekDates = programWeekDates(startDate)
  function sessionDateThisWeek(d) {
    if ((d.track || 'exercise') === 'lifestyle') return null
    return effectiveDate(d.id, scheduledDate(startDate, d.day_number, undefined, dayMap), moves)
  }
  const weekdayShort = ymd => new Date(ymd + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short' })
  // tabs in the order they happen this week, after any moves
  const byThisWeek = list => [...list].sort((a, b) => (sessionDateThisWeek(a) || '').localeCompare(sessionDateThisWeek(b) || '') || (a.position ?? 0) - (b.position ?? 0))

  function renderMovePanel() {
    if (!thisWeekDates || calMode) return null
    // any lifting or conditioning session can move within this week (Update 162)
    if (!activeDay || (activeDay.track || 'exercise') === 'lifestyle') return null
    const from = scheduledDate(startDate, activeDay.day_number, undefined, dayMap)
    if (!from) return null
    const on = effectiveDate(activeDay.id, from, moves)
    const today = localDateStr()
    return (
      <div className="card" style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8, borderLeft: `3px solid ${cardioDay ? CONDITIONING_COLOR : 'var(--orange)'}` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13 }}>
            <span className="muted">This week: </span>
            <strong>{new Date(on + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</strong>
          </span>
          {on !== from && (
            <button type="button" className="btn-ghost" style={{ padding: '3px 9px', fontSize: 11.5 }} onClick={() => moveSession(activeDay, from, from)}>
              Move back to {weekdayShort(from)}
            </button>
          )}
        </div>
        <div role="group" aria-label="Move this session to another day" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4 }}>
          {thisWeekDates.map(dt => {
            const sel = dt === on
            return (
              <button key={dt} type="button" aria-pressed={sel} onClick={() => !sel && moveSession(activeDay, from, dt)}
                title={new Date(dt + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
                style={{ padding: '7px 0', borderRadius: 8, fontSize: 11.5, fontWeight: 800, cursor: sel ? 'default' : 'pointer', lineHeight: 1.2,
                  background: sel ? (cardioDay ? CONDITIONING_COLOR : 'var(--orange)') : 'var(--steel)', color: sel ? '#06121B' : dt < today ? 'var(--muted)' : 'inherit',
                  border: dt === today && !sel ? `1px solid ${CONDITIONING_COLOR}` : '1px solid transparent' }}>
                {weekdayShort(dt).slice(0, 3)}<br /><span style={{ fontWeight: 600, fontSize: 10.5 }}>{Number(dt.slice(8))}</span>
                {eventIcons(events, dt) && <><br /><span style={{ fontSize: 10 }}>{eventIcons(events, dt)}</span></>}
              </button>
            )
          })}
        </div>
        <span className="muted" style={{ fontSize: 11 }}>Tap a day to move this session. You can still log it on any day.</span>
      </div>
    )
  }

  // ---------------- focus mode screens ----------------
  function renderFocus() {
    if (!exercises.length) return null
    const lifts = exercises.filter(e => e.kind !== 'conditioning')
    const totalSets = lifts.reduce((n, e) => n + (log[e.id] || []).length, 0)
    const doneCount = lifts.reduce((n, e) => n + exDoneCount(e).done, 0)
    const anyDone = doneCount > 0 || exercises.some(e => e.kind === 'conditioning' && exDoneCount(e).done)

    if (screen === 'overview') {
      const firstOpen = steps.findIndex(st => st.items.some(e => { const c = exDoneCount(e); return c.done < c.total }))
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div>
            <div className="eyebrow" style={cardioDay ? { color: CONDITIONING_COLOR } : undefined}>
              {cardioDay ? 'Conditioning · ' : ''}Week {week}{totalSets ? ` · ${exercises.length} ${cardioDay ? 'piece' : 'exercise'}${exercises.length === 1 ? '' : 's'} · ${totalSets} ${cardioDay ? 'rounds' : 'sets'}` : ''}
            </div>
            <h2 style={{ fontSize: 34, lineHeight: 1.05, marginTop: 4, textTransform: 'uppercase', overflowWrap: 'anywhere' }}>{String(activeDay.day_label || '').replace(/\//g, '/\u200b')}</h2>
          </div>
          {activeDay.warmup && (
            <div style={{ ...RX_BLOCK, cursor: 'pointer' }} role="button" tabIndex={0} onClick={e => { if (e.target.tagName !== 'A') goStep(0) }}>
              <div style={RX_HEAD}><Thermometer size={16} /> WARMUP</div>
              <p style={{ fontSize: 15, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>
                {activeDay.warmup}
                {videoLinks(activeDay.warmup_video).length > 0 && <span style={{ marginLeft: 6, color: 'var(--orange-hot)' }}>▶ {videoLinks(activeDay.warmup_video).length} demo{videoLinks(activeDay.warmup_video).length === 1 ? '' : 's'}</span>}
              </p>
            </div>
          )}
          {steps.map((st, si) => st.kind ? null : (
            <button key={si} type="button" onClick={() => goStep(si)}
              style={{ ...RX_BLOCK, textAlign: 'left', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 0, width: '100%', color: 'inherit', font: 'inherit' }}>
              {st.grouped && (
                <span style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--orange-hot)', marginBottom: 8 }}>
                  {st.items.length === 2 ? 'Superset' : 'Circuit'} {st.prefix} · alternate each round
                </span>
              )}
              {st.items.map((ex, i) => {
                const c = exDoneCount(ex)
                const full = c.total > 0 && c.done >= c.total
                const skip = missed.has(ex.id) && !full
                return (
                  <span key={ex.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 12, position: 'relative', paddingBottom: i < st.items.length - 1 ? 16 : 0 }}>
                    {st.grouped && i < st.items.length - 1 && <span aria-hidden="true" style={{ position: 'absolute', left: 19, top: 40, bottom: 0, width: 2, background: 'var(--orange-hot)' }} />}
                    <LetterBadge l={ex.letter} />
                    {ex.icon_url && <img className="thumb" src={ex.icon_url} alt="" style={{ width: 40, height: 40, borderRadius: 8, objectFit: 'cover', flexShrink: 0 }} />}
                    <span style={{ flex: 1, minWidth: 0, paddingTop: 2 }}>
                      <strong style={{ display: 'block', fontSize: 16 }}>{ex.name}</strong>
                      <span style={{ fontSize: 14.5, whiteSpace: ex.kind === 'conditioning' ? 'pre-wrap' : undefined }}>{ex.kind === 'conditioning' ? (ex.description || 'Conditioning') : targetText(ex)}</span>
                    </span>
                    <span style={{ flexShrink: 0, minWidth: 44, height: 28, padding: '0 9px', borderRadius: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800,
                      background: full ? 'var(--orange)' : skip ? 'rgba(214,69,69,0.16)' : c.done ? 'rgba(255,85,0,0.14)' : 'var(--steel)', color: full ? '#140A02' : skip ? 'var(--red)' : c.done ? 'var(--orange-hot)' : 'var(--muted)' }}>
                      {full ? 'Done' : skip ? 'Missed' : ex.kind === 'conditioning' ? '—' : `${c.done}/${c.total}`}
                    </span>
                  </span>
                )
              })}
            </button>
          ))}
          {activeDay.cooldown && (
            <div style={{ ...RX_BLOCK, cursor: 'pointer' }} role="button" tabIndex={0} onClick={() => goStep(steps.length - 1)}>
              <div style={RX_HEAD}><Snowflake size={16} /> COOLDOWN</div>
              <p style={{ fontSize: 15, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>
                {activeDay.cooldown}
                {videoLinks(activeDay.cooldown_video).length > 0 && <span style={{ marginLeft: 6, color: 'var(--orange-hot)' }}>▶ {videoLinks(activeDay.cooldown_video).length} demo{videoLinks(activeDay.cooldown_video).length === 1 ? '' : 's'}</span>}
              </p>
            </div>
          )}
          <button className="btn" style={{ height: 56, fontSize: 17, marginTop: 4 }}
            onClick={() => goStep(anyDone && firstOpen >= 0 ? firstOpen : 0)}>
            {anyDone ? (cardioDay ? 'Continue session' : 'Continue workout') : (cardioDay ? 'Start session' : 'Start workout')}
          </button>
        </div>
      )
    }

    if (screen === 'effort') {
      async function submit() {
        if (!effortPick) return
        setEffortErr('saving')
        const { error } = await saveFeedback(profile, activeDay, { effort: effortPick, minutes: effortMins }, sessionDate)
        if (error) return setEffortErr('Could not save: ' + error.message)
        setEffortErr(''); setScreen('done')
      }
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, paddingTop: 8 }}>
          <button type="button" onClick={() => setScreen('focus')} style={{ ...RX_LINK, color: 'var(--white)', fontWeight: 800, letterSpacing: '.04em', alignSelf: 'flex-start' }}>‹ BACK</button>
          <h2 style={{ fontSize: 36, lineHeight: 1 }}>Rate your effort</h2>
          <EffortOptions value={effortPick} onChange={setEffortPick} />
          <label style={{ fontSize: 16 }}>How many minutes was your workout?
            <input inputMode="numeric" placeholder='e.g. "30"' value={effortMins} onChange={e => setEffortMins(e.target.value)} style={{ marginTop: 8, height: 52, fontSize: 18 }} />
          </label>
          <button className="btn" disabled={!effortPick || effortErr === 'saving'} onClick={submit} style={{ height: 56, fontSize: 17 }}>{effortErr === 'saving' ? 'Saving…' : 'Done'}</button>
          {effortErr && effortErr !== 'saving' && <p style={{ color: 'var(--red)', fontSize: 13 }}>{effortErr}</p>}
          <button type="button" className="btn-ghost" onClick={() => setScreen('done')} style={{ padding: '10px 0', fontSize: 14 }}>Skip</button>
        </div>
      )
    }

    if (screen === 'done') {
      let beat = 0
      for (const ex of lifts) (log[ex.id] || []).forEach((s, i) => {
        if (doneSets.has(`${ex.id}-${i + 1}`) && beatLast(s, lastSession[ex.id]?.sets?.[i + 1])) beat++
      })
      // conditioning: total time worked, from the rounds they ticked
      let workSecs = 0
      for (const ex of lifts) {
        const unit = unitFor(ex)
        if (unit !== 'sec' && unit !== 'min') continue
        ;(log[ex.id] || []).forEach((s, i) => {
          if (doneSets.has(`${ex.id}-${i + 1}`)) workSecs += (Number(s.reps) || 0) * (unit === 'min' ? 60 : 1)
        })
      }
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center', textAlign: 'center', paddingTop: 24 }}>
          <div aria-hidden="true" style={{ fontSize: 64, lineHeight: 1 }}>🔥</div>
          <h2 style={{ fontSize: 40, lineHeight: 1 }}>Great session!</h2>
          <p className="muted" style={{ fontSize: 15 }}>You made it through today’s workout. Here’s your recap.</p>
          <div className="card" style={{ width: '100%', boxSizing: 'border-box', padding: '22px 12px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
            <CheckIcon size={34} color="var(--green)" />
            <strong style={{ fontSize: 22 }}>{cardioDay ? 'Session Complete' : 'Workout Complete'}</strong>
            <span className="muted" style={{ fontSize: 14 }}>{exercises.length} exercise{exercises.length === 1 ? '' : 's'}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, width: '100%' }}>
            <div className="card" style={{ padding: '18px 10px' }}>
              <div style={{ fontSize: 42, fontWeight: 900, lineHeight: 1 }} data-recap="sessions">{recap ? recap.total : '–'}</div>
              <div style={{ fontSize: 14, marginTop: 6 }}>Completed sessions</div>
            </div>
            <div className="card" style={{ padding: '18px 10px' }}>
              <div style={{ fontSize: 42, fontWeight: 900, lineHeight: 1 }} data-recap="streak">{recap ? recap.streak : '–'}</div>
              <div style={{ fontSize: 14, marginTop: 6 }}>Current streak</div>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, width: '100%' }}>
            <div className="card" style={{ padding: '16px 10px' }}>
              <div style={{ fontSize: 34, fontWeight: 800, color: 'var(--orange-hot)', lineHeight: 1 }}>{doneCount}/{totalSets}</div>
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{cardioDay ? 'Rounds logged' : 'Sets logged'}</div>
            </div>
            <div className="card" style={{ padding: '16px 10px' }}>
              <div style={{ fontSize: 34, fontWeight: 800, color: 'var(--orange-hot)', lineHeight: 1 }}>{cardioDay ? fmtClock(Math.round(workSecs)) : beat}</div>
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{cardioDay ? 'Time worked' : 'Sets beat last time'}</div>
            </div>
          </div>
          <p className="muted" style={{ fontSize: 13.5 }}>{savingSets.size ? 'Saving…' : pendingSets.size ? `${pendingSets.size} set${pendingSets.size === 1 ? '' : 's'} saved on your phone, sending when you have signal.` : "Everything's saved. Your coach can see it now."}</p>
          <button className="btn" style={{ width: '100%', height: 56, fontSize: 17 }} onClick={() => navigate('/app')}>Next</button>
          <button className="btn-ghost" style={{ width: '100%', padding: '12px 0', fontSize: 14 }} onClick={() => setScreen('overview')}>Back to overview</button>
        </div>
      )
    }

    // ---- one step: a single exercise, or a whole superset/circuit ----
    const st = steps[Math.min(step, steps.length - 1)]
    const lastLift = [...st.items].reverse().find(e => e.kind !== 'conditioning')
    const defaultRest = parseRest(lastLift?.rest)
    const left = rest ? Math.max(0, Math.ceil((rest.ends - now) / 1000)) : 0
    const resting = !!rest && left > 0
    const nextSt = steps[step + 1]
    const nextLabel = !nextSt ? 'Finish Workout'
      : nextSt.kind ? `Next: ${nextSt.kind === 'warmup' ? 'Warmup' : 'Cooldown'}`
      : nextSt.grouped ? `Next: ${nextSt.items.length === 2 ? 'Superset' : 'Circuit'} ${nextSt.prefix}`
      : `Next: ${nextSt.items[0].name}`

    return (
      <div
        onTouchStart={e => { const t = e.touches?.[0]; touchStart.current = t ? { x: t.clientX, y: t.clientY, tag: e.target?.tagName } : null }}
        onTouchEnd={e => {
          const s = touchStart.current; touchStart.current = null
          const t = e.changedTouches?.[0]
          if (!s || !t || s.tag === 'INPUT') return
          const dx = t.clientX - s.x, dy = t.clientY - s.y
          if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx)) return
          if (dx < 0) goStep(step + 1)
          else if (step > 0) goStep(step - 1)
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>

        <div style={{ position: 'sticky', top: 0, zIndex: 5, background: 'rgba(24,9,0,0.95)', backdropFilter: 'blur(6px)', margin: '-8px -17px 0', padding: '8px 17px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div aria-hidden="true" style={{ flex: 1, display: 'flex', gap: 6 }}>
              {steps.map((_, i) => (
                <span key={i} style={{ flex: 1, height: 4, borderRadius: 2, background: i === step ? 'var(--orange-hot)' : i < step ? 'var(--orange)' : 'var(--line)' }} />
              ))}
            </div>
            <button type="button" aria-label="Exit to workout overview" onClick={() => setScreen('overview')}
              style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', color: 'var(--white)', fontWeight: 800, fontSize: 16, letterSpacing: '.04em', cursor: 'pointer', padding: '6px 0' }}>
              EXIT <XIcon size={22} />
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <button type="button" onClick={() => {
                if (resting) setRest(null)
                else { const secs = defaultRest || 90; setRest({ ends: Date.now() + secs * 1000, total: secs }); setNow(Date.now()) }
              }}
              aria-label={resting ? 'Resting — tap to skip' : 'Start rest timer'}
              style={{ height: 40, padding: '0 16px', borderRadius: 20, fontSize: 15, fontWeight: 800, fontVariantNumeric: 'tabular-nums', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8,
                background: resting ? 'var(--orange)' : rest ? 'rgba(255,85,0,0.14)' : 'var(--steel)',
                color: resting ? '#140A02' : rest ? 'var(--orange-hot)' : 'inherit',
                border: resting || rest ? '1px solid var(--orange)' : '1px solid var(--line)' }}>
              ⏱ {resting ? fmtClock(left) : rest ? 'Rest over · go' : defaultRest ? `Rest ${fmtClock(defaultRest)}` : 'Rest timer'}
            </button>
            <span className="muted" style={{ fontSize: 13, fontWeight: 800 }}>{step + 1} / {steps.length}</span>
          </div>
        </div>

        {st.kind && (() => {
          const text = st.kind === 'warmup' ? activeDay.warmup : activeDay.cooldown
          const vids = videoLinks(st.kind === 'warmup' ? activeDay.warmup_video : activeDay.cooldown_video)
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <h2 style={{ fontSize: 32, lineHeight: 1 }}>{st.kind === 'warmup' ? 'Warmup' : 'Cooldown'}</h2>
                {vids.length > 0 && (
                  <button type="button" aria-expanded={demosOpen} onClick={() => setDemosOpen(o => !o)} style={RX_LINK}>
                    <Play size={16} fill="currentColor" /> Demo Videos ({vids.length})
                  </button>
                )}
              </div>
              <p style={{ fontSize: 18, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{text}</p>
              {demosOpen && vids.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {vids.map((v, i) => (
                    <a key={i} href={v.url} target="_blank" rel="noreferrer" className="btn-ghost" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px', fontSize: 14, textDecoration: 'none' }}>
                      <Play size={14} /> {v.label}
                    </a>
                  ))}
                </div>
              )}
            </div>
          )
        })()}

        {st.grouped && (
          <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--orange-hot)' }}>
            {st.items.length === 2 ? 'Superset' : 'Circuit'} {st.prefix} · one set of each, then rest
          </span>
        )}

        {/* CoachRx-style (Update 223): letter on the left, a line running down through
            the superset, and the coaching detail one tap away under the target. */}
        {st.items.length > 0 && <div>{st.items.map((ex, xi) => ex.kind === 'conditioning' ? <div key={ex.id} style={{ marginBottom: 18 }}>{renderCard(ex, false)}</div> : (
          <div key={ex.id} style={{ display: 'flex', gap: 12, position: 'relative', paddingBottom: xi < st.items.length - 1 ? 34 : 4 }}>
            {st.grouped && xi < st.items.length - 1 && <span aria-hidden="true" data-superset-line style={{ position: 'absolute', left: 18, top: 38, bottom: 0, width: 2, background: 'var(--orange-hot)' }} />}
            <LetterBadge l={ex.letter} size={38} />
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <h2 style={{ fontFamily: 'inherit', fontWeight: 800, fontSize: 23, lineHeight: 1.15, textTransform: 'none', letterSpacing: 0, paddingTop: 5, overflowWrap: 'anywhere' }}>{ex.name}</h2>
                  {swappedNote(ex)}
                </div>
                {ex.icon_url && <img className="thumb" src={ex.icon_url} alt="" style={{ width: 44, height: 44, borderRadius: 8, objectFit: 'cover', flexShrink: 0 }} />}
              </div>

              <div style={{ display: 'flex', gap: '10px 14px', flexWrap: 'wrap', alignItems: 'center' }}>
                <button type="button" aria-expanded={!!histOpen[ex.id]} disabled={!history[ex.id]?.length}
                  onClick={() => setHistOpen(h => ({ ...h, [ex.id]: !h[ex.id] }))}
                  style={{ ...RX_LINK, opacity: history[ex.id]?.length ? 1 : 0.45 }}><HistoryIcon size={18} /> History</button>
                {ex.video_url
                  ? <a href={ex.video_url} target="_blank" rel="noreferrer" style={{ ...RX_LINK, textDecoration: 'none' }}><Play size={16} /> Demo</a>
                  : <span style={{ ...RX_LINK, opacity: 0.45, cursor: 'default' }}><Play size={16} /> No demo</span>}
                <button type="button" onClick={() => openSwap(ex)} title="Swap this exercise" style={RX_LINK}>⇄ Swap</button>
                <button type="button" onClick={() => setFlagging(flagging === ex.id ? null : ex.id)} title="Flag pain or discomfort"
                  style={{ ...RX_LINK, color: flaggedIds.has(ex.id) ? 'var(--red)' : 'var(--muted)' }}>⚠️ Pain</button>
              </div>

              {histOpen[ex.id] && (
                <div className="card" style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {(history[ex.id] || []).map(h => (
                    <div key={h.date} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13 }}>
                      <span className="muted">{new Date(h.date + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
                      <span style={{ fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
                        {Object.keys(h.sets).sort((a, b) => a - b).map(n => `${h.sets[n].weight || '–'}×${h.sets[n].reps || '–'}`).join(' · ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {renderExtras(ex, { noComments: true })}
              <div style={{ fontSize: 17, lineHeight: 1.4 }}>{targetText(ex)}</div>
              {todayLine(ex)}
              {ex.progression_type === 'percent' && !maxes[(ex.based_on_lift || ex.name).toLowerCase()] && (
                <p className="muted" style={{ fontSize: 13 }}>No max on file for {ex.based_on_lift || ex.name}. Ask your coach to set it.</p>
              )}
              {ex.notes && <p style={{ fontSize: 14.5, lineHeight: 1.45, whiteSpace: 'pre-wrap', borderLeft: '2px solid var(--orange)', paddingLeft: 10 }}>{ex.notes}</p>}

              {renderSetGrid(ex, true)}
              {renderFormCheck(ex)}

              {(() => {
                const c = exDoneCount(ex)
                const full = c.total > 0 && c.done >= c.total
                const skip = missed.has(ex.id) && !full
                return (
                  <>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                    <button type="button" aria-pressed={skip} onClick={() => toggleMissed(ex)}
                      style={{ ...RX_PILL, color: 'var(--red)', background: skip ? 'rgba(214,69,69,0.22)' : 'var(--steel)' }}>
                      MISSED <XIcon size={17} />
                    </button>
                    <button type="button" aria-pressed={full} onClick={() => completeAll(ex)}
                      style={{ ...RX_PILL, color: full ? '#06140B' : 'var(--green)', background: full ? 'var(--green)' : 'var(--steel)' }}>
                      COMPLETED <CheckIcon size={17} />
                    </button>
                  </div>
                  {needNumbers.has(ex.id) && !full && <p style={{ fontSize: 13.5, color: 'var(--orange-hot)', margin: 0 }}>Add your weight and reps for each set, then tap Completed.</p>}
                  </>
                )
              })()}
            </div>
          </div>
        ))}</div>}

        <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
          <button type="button" className="btn-ghost" aria-label="Previous exercise" disabled={step === 0} onClick={() => goStep(step - 1)}
            style={{ width: 56, height: 56, padding: 0, fontSize: 20, opacity: step === 0 ? 0.35 : 1 }}>‹</button>
          <button type="button" className="btn" onClick={() => goStep(step + 1)} style={{ flex: 1, height: 56, fontSize: 16, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {nextLabel}
          </button>
        </div>

        {/* one Comments button per screen; a superset picks which exercise inside it */}
        {(() => {
          const lifts = st.items.filter(e => e.kind !== 'conditioning')
          if (!lifts.length) return null
          const openHere = lifts.find(e => e.id === openComments)
          const total = lifts.reduce((n, e) => n + (commentCounts[e.id] || 0), 0)
          return (
            <div>
              <button type="button" aria-expanded={!!openHere} onClick={() => openExerciseComments((openHere || lifts[0]).id)}
                style={{ width: '100%', height: 54, borderRadius: 8, fontSize: 17, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, background: RX_BROWN, color: 'var(--white)' }}>
                <MessageSquare size={18} /> Comments ({total})
              </button>
              {openHere && lifts.length > 1 && (
                <div role="tablist" aria-label="Which exercise" style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                  {lifts.map(e => (
                    <button key={e.id} type="button" role="tab" aria-selected={e.id === openComments} onClick={() => { if (e.id !== openComments) openExerciseComments(e.id) }}
                      className={e.id === openComments ? 'btn' : 'btn-ghost'} style={{ padding: '9px 14px', fontSize: 14 }}>{e.letter || e.name}{commentCounts[e.id] ? ` (${commentCounts[e.id]})` : ''}</button>
                  ))}
                </div>
              )}
              {openHere && renderComments(openHere)}
            </div>
          )
        })()}
      </div>
    )
  }

  if (!program && !activeDay?.client_id) return (
    <div className="card">
      <h2 style={{ fontSize: 18 }}>No program yet</h2>
      <p className="muted" style={{ marginTop: 8, fontSize: 14 }}>Your coach hasn't assigned a program. Message them from the Chat tab.</p>
    </div>
  )

  // in focus mode, once a workout is underway the page is just the workout
  const immersive = viewMode === 'focus' && !!activeDay && !calMode && screen !== 'overview' && exercises.length > 0
  const showList = viewMode === 'list' || exercises.length === 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {swapFor && (() => {
        const orig = swapFor.swappedFrom || swapFor.name
        const base = onRoad ? baseExercises.find(e => e.id === swapFor.id) : null
        const options = base
          ? roadOptions(roadBase(base), gym, swapLib.library, swapLib.alts).filter(o => o.name !== orig)
          : alternativesFor(orig, swapLib.library, swapLib.alts)
        return (
          <div onClick={() => setSwapFor(null)} style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(0,0,0,.6)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
            <div onClick={e => e.stopPropagation()} className="card" style={{ width: '100%', maxWidth: 520, borderRadius: '18px 18px 0 0', padding: 16, paddingBottom: 28, maxHeight: '80dvh', overflowY: 'auto' }}>
              <div className="eyebrow">Swap</div>
              <h2 style={{ fontSize: 22, margin: '4px 0 10px' }}>{orig}</h2>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
                {REASONS.map(([k, label]) => <button key={k} className={swapReason === k ? 'btn' : 'btn-ghost'} style={{ padding: '6px 11px', fontSize: 12.5 }} onClick={() => { setSwapReason(k); setSwapScope(scopeForReason(k)) }}>{label}</button>)}
              </div>
              {!onRoad && <div role="radiogroup" aria-label="How long" style={{ display: 'flex', gap: 6, marginBottom: 12, background: 'var(--coal)', padding: 4, borderRadius: 10 }}>
                {SCOPES.map(([k, label]) => (
                  <button key={k} role="radio" aria-checked={swapScope === k} onClick={() => setSwapScope(k)}
                    style={{ flex: 1, padding: '8px 10px', fontSize: 13, fontWeight: 800, borderRadius: 8, border: 'none', background: swapScope === k ? 'var(--orange)' : 'transparent', color: swapScope === k ? '#000' : 'var(--muted)' }}>{label}</button>
                ))}
              </div>}
              {swapScope === 'block' && !onRoad && <p className="muted" style={{ fontSize: 12.5, margin: '-4px 0 10px' }}>Every session of this exercise uses the swap until this block ends.</p>}
              {swapReason === 'hurts' && <p style={{ fontSize: 13, color: 'var(--orange-hot)', margin: '0 0 10px' }}>Pick a swap below, then tap ⚠️ on the exercise to tell your coach what hurts.</p>}
              {options.length === 0 ? (
                <div className="muted" style={{ fontSize: 14 }}>Your coach hasn’t set swaps for this one yet. <Link to="/app/messages" style={{ color: 'var(--orange)' }}>Message your coach</Link> and they’ll tell you what to do instead.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {options.map(o => (
                    <button key={o.id || o.name} onClick={() => doSwap(swapFor, o)} className="btn-ghost" style={{ display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', padding: '10px 12px', fontSize: 15, fontWeight: 700, borderColor: activeSwap(swaps[swapFor.id], blockSwaps[swapFor.id])?.alt_name === o.name ? 'var(--orange)' : undefined }}>
                      {o.icon_url ? <img src={o.icon_url} alt="" style={{ width: 36, height: 36, borderRadius: 8, objectFit: 'cover' }} /> : <span style={{ width: 36, height: 36, borderRadius: 8, background: 'rgba(255,85,0,.14)', display: 'grid', placeItems: 'center' }}>⇄</span>}
                      <span style={{ flex: 1 }}>{o.name}</span>{o.video_url && <span className="muted" style={{ fontSize: 11 }}>▶ demo</span>}
                    </button>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                {swapFor.swappedFrom && <button className="btn-ghost" onClick={() => undoSwap(swapFor)}>Back to {orig}</button>}
                <button className="btn-ghost" onClick={() => setSwapFor(null)} style={{ marginLeft: 'auto' }}>Cancel</button>
              </div>
              <p className="muted" style={{ fontSize: 11.5, marginTop: 10 }}>Sets you log now are saved under the new exercise. Your coach sees the swap.</p>
            </div>
          </div>
        )
      })()}
      {prToast && (
        <div role="status" onClick={() => setPrToast(null)}
          style={{ position: 'fixed', left: 12, right: 12, bottom: 84, zIndex: 60, maxWidth: 460, margin: '0 auto', background: 'var(--orange)', color: '#000', fontWeight: 800, fontSize: 14, padding: '12px 14px', borderRadius: 12, boxShadow: '0 8px 30px rgba(0,0,0,.5)' }}>{prToast}</div>
      )}
      {!immersive && <>
      <header>
        <div className="eyebrow">
          Training · {block?.name || 'Block 1'} · Week {week} of {blockWeeks}
          {rotations.length > 0 && ` · ${rotationForWeek(rotations, week)?.name || ''}`}
        </div>
        <h1 style={{ fontSize: 24, marginTop: 4 }}>{program?.name || 'Extra workout'}</h1>
        {program?.notes && (
          <details style={{ marginTop: 8, border: '1px solid var(--line)', borderRadius: 10, padding: '8px 12px', background: 'var(--coal)' }} open={program.notes.length < 220}>
            <summary style={{ fontSize: 12, fontWeight: 900, letterSpacing: '.08em', color: 'var(--orange-hot)', cursor: 'pointer' }}>PROGRAM INSTRUCTIONS</summary>
            <p style={{ fontSize: 13.5, marginTop: 6, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{program.notes}</p>
          </details>
        )}
      </header>

      {pendingSets.size > 0 && !savingSets.size && (
        <div className="card" style={{ borderLeft: '3px solid var(--orange)', padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ flex: 1, fontSize: 13.5 }}>
            <strong>{pendingSets.size} set{pendingSets.size === 1 ? '' : 's'} not sent yet.</strong> <span className="muted">Saved on your phone. They'll send on their own when you have signal.</span>
          </span>
          <button className="btn-ghost" style={{ padding: '6px 12px', fontSize: 12.5 }} onClick={retryPending}>Retry now</button>
        </div>
      )}
      {daysOpen && program && (
        <TrainingDays programId={program.id} initialMap={dayMap} onClose={() => setDaysOpen(false)}
          onSaved={m => { setDayMap(m); setSchedule(sc => (sc ? { ...sc, assignment: { ...sc.assignment, day_map: m } } : sc)) }} />
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        {calMode && <button type="button" className="btn" style={{ flex: 1 }} onClick={() => setCalMode(false)}>Back to workout</button>}
        <button type="button" className="btn-ghost" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}
          style={{ flex: 1, minHeight: 50, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          Workout options <ChevronDown size={18} aria-hidden="true" style={{ transform: menuOpen ? 'rotate(180deg)' : 'none' }} />
        </button>
      </div>
      {menuOpen && (
        <div className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {!calMode && days.length > 0 && <>
            <strong style={{ fontSize: 15 }}>This week’s sessions</strong>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {!calMode && byThisWeek(days.filter(d => (d.track || 'exercise') === 'exercise' && dayShowsInWeek(d, rotations, week))).map(d => (
          <button key={d.id} className={activeDay?.id === d.id ? 'btn' : 'btn-ghost'}
            style={{ padding: '10px 16px', fontSize: 13 }}
            onClick={() => { setActiveDay(d); setMenuOpen(false) }}>{d.day_label}{sessionDateThisWeek(d) && <span style={{ opacity: 0.75, fontWeight: 600 }}> · {weekdayShort(sessionDateThisWeek(d))}</span>}</button>
        ))}
        {!calMode && byThisWeek(days.filter(d => d.track === 'conditioning' && dayShowsInWeek(d, rotations, week))).map(d => {
          const on = sessionDateThisWeek(d)
          return (
            <button key={d.id} className={activeDay?.id === d.id ? 'btn' : 'btn-ghost'}
              style={{ padding: '10px 16px', fontSize: 13, borderColor: activeDay?.id === d.id ? undefined : CONDITIONING_COLOR, color: activeDay?.id === d.id ? undefined : CONDITIONING_COLOR }}
              onClick={() => { setActiveDay(d); setMenuOpen(false) }}>
              {d.day_label}{on && <span style={{ opacity: 0.75, fontWeight: 600 }}> · {weekdayShort(on)}</span>}
            </button>
          )
        })}
        {!calMode && days.filter(d => (d.track || 'exercise') === 'lifestyle' && dayShowsInWeek(d, rotations, week)).map(d => (
          <button key={d.id} className={activeDay?.id === d.id ? 'btn' : 'btn-ghost'}
            style={{ padding: '10px 16px', fontSize: 13, borderColor: activeDay?.id === d.id ? undefined : LIFESTYLE_COLOR, color: activeDay?.id === d.id ? undefined : LIFESTYLE_COLOR }}
            onClick={() => { setActiveDay(d); setMenuOpen(false) }}>{d.day_label}</button>
        ))}
            </div>
          </>}
          {!calMode && renderMovePanel()}
          {[
            canRoad && !calMode && ['✈️ Road', onRoad ? 'Back to my normal workout' : 'Turn this into a hotel-gym workout', () => chooseGym(onRoad ? homeGym : 'road')],
            ['📅 Calendar', 'See the whole month', () => setCalMode(true)],
            ['✎ Fix a past workout', 'Change something you already logged', () => setCalMode(true)],
            program && ['🗓 My days', 'Pick which days you train', () => setDaysOpen(true)],
            activeDay && !calMode && [viewMode === 'focus' ? '☰ List' : '▣ Focus', viewMode === 'focus' ? 'Whole workout on one page' : 'One exercise at a time', () => setViewMode(viewMode === 'focus' ? 'list' : 'focus')],
          ].filter(Boolean).map(([label, sub, go]) => (
            <button key={label} type="button" className="btn-ghost" onClick={() => { go(); setMenuOpen(false) }} style={{ textAlign: 'left', padding: '12px 14px' }}>
              <span style={{ display: 'block', fontSize: 16 }}>{label}</span>
              <span className="muted" style={{ fontSize: 13 }}>{sub}</span>
            </button>
          ))}
        </div>
      )}
      {(() => {
        const adv = eventAdvice(events, localDateStr(), addDaysStr)
        if (!adv) return null
        return (
          <div className="card" style={{ padding: '10px 12px', borderLeft: `3px solid ${adv.tone === 'show' ? 'var(--orange)' : adv.tone === 'travel' ? CONDITIONING_COLOR : 'var(--line)'}` }}>
            <strong style={{ fontSize: 14 }}>{adv.title}</strong>
            <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{adv.body}</div>
            {adv.tone === 'travel' && canRoad && !onRoad && !calMode && !fixingPast && <button className="btn" style={{ marginTop: 8, padding: '8px 14px', fontSize: 13 }} onClick={() => chooseGym('road')}>✈️ Switch to Road Warrior</button>}
          </div>
        )
      })()}
      </>}

      {!calMode && activeDay && fixingPast && (
        <div className="card" role="status" style={{ padding: '10px 12px', borderLeft: '3px solid var(--orange)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ flex: 1, fontSize: 13.5 }}>
            <strong>✎ Editing {new Date(sessionDate + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}.</strong>{' '}
            <span className="muted">Changes save to that day. Clear a set's weight and reps to remove it.</span>
          </span>
          <button className="btn-ghost" style={{ padding: '6px 12px', fontSize: 12.5 }} onClick={() => openSessionDate(todayStr())}>Log it as today instead</button>
        </div>
      )}

      {!calMode && activeDay && (showList || screen === 'overview') && gymToggle()}

      {!calMode && activeDay && showList && (() => {
        const total = exercises.filter(e => e.kind !== 'conditioning').reduce((n, e) => n + (log[e.id] || []).length, 0)
        if (!total) return null
        const done = Math.min(doneSets.size, total)
        return (
          <div className="card" style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 13.5 }}>
              <strong>{done} of {total} sets done</strong>
              <span className="muted" style={{ fontSize: 11.5, color: pendingSets.size && !savingSets.size ? 'var(--orange-hot)' : undefined }}>{savingSets.size ? 'Saving…' : pendingSets.size ? 'Waiting for signal' : 'Auto-saved'}</span>
            </div>
            <div style={{ height: 6, borderRadius: 3, background: 'var(--steel)', overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${Math.round(done / total * 100)}%`, background: 'var(--orange)', borderRadius: 3, transition: 'width 0.25s' }} />
            </div>
          </div>
        )
      })()}

      {calMode && (() => {
        const { y, m } = calMonth
        const first = new Date(y, m, 1)
        const offset = (first.getDay() + 6) % 7 // Monday-first
        const numDays = new Date(y, m + 1, 0).getDate()
        const cells = [...Array(offset).fill(null), ...Array.from({ length: numDays }, (_, i) => i + 1)]
        const monthName = first.toLocaleString('default', { month: 'long', year: 'numeric' })
        const today = new Date(); today.setHours(0, 0, 0, 0)

        // Same schedule as the Calendar page: Day 1 = Monday, the Train tab's
        // block / week / rotation, moves applied (Update 162)
        function workoutsOn(dayNum) {
          return sessionsOnDate(localDateStr(new Date(y, m, dayNum)), schedule, moves).map(d => ({ ...d, blockId: d.block_id }))
        }

        return (
          <div className="card" style={{ padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <button className="btn-ghost" style={{ padding: '6px 12px' }} onClick={() => setCalMonth(({ y, m }) => m === 0 ? { y: y - 1, m: 11 } : { y, m: m - 1 })}>‹</button>
              <strong style={{ fontSize: 14, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{monthName}</strong>
              <button className="btn-ghost" style={{ padding: '6px 12px' }} onClick={() => setCalMonth(({ y, m }) => m === 11 ? { y: y + 1, m: 0 } : { y, m: m + 1 })}>›</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3, fontSize: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--muted)', marginBottom: 4 }}>
              {['M','T','W','T','F','S','S'].map((d, i) => <div key={i} style={{ textAlign: 'center' }}>{d}</div>)}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3, gridAutoRows: '64px' }}>
              {cells.map((dayNum, i) => {
                if (dayNum === null) return <div key={i} />
                const w = workoutsOn(dayNum)
                const isToday = today.getTime() === new Date(y, m, dayNum).getTime()
                const shown = w.slice(0, 2)
                const extra = w.length - shown.length
                return (
                  <div key={i} style={{ background: 'var(--steel)', borderRadius: 5, height: 64, overflow: 'hidden', padding: '3px 4px', border: isToday ? '1px solid var(--orange)' : '1px solid transparent' }}>
                    <div style={{ fontSize: 10, fontWeight: 800, color: isToday ? 'var(--orange-hot)' : 'var(--muted)' }}>{dayNum}</div>
                    {shown.map(d => {
                      const label = d.day_label.length > 14 ? d.day_label.slice(0, 13) + '…' : d.day_label
                      return (
                        <button key={d.id}
                          onClick={async () => {
                            if (d.blockId !== block?.id) {
                              const nb = allBlocks.find(b => b.id === d.blockId)
                              setBlock(nb)
                              const [{ data: nd }, { data: nr }] = await Promise.all([
                                supabase.from('program_days').select('*').eq('block_id', d.blockId).order('day_number').order('position'),
                                supabase.from('program_rotations').select('*').eq('block_id', d.blockId).order('position'),
                              ])
                              setDays(nd || [])
                              setRotations(nr || [])
                            }
                            pickedDate.current = localDateStr(new Date(y, m, dayNum))
                            setWeek(d.wk); setActiveDay(d); setCalMode(false)
                          }}
                          title={d.day_label}
                          style={{ display: 'block', width: '100%', maxWidth: '100%', textAlign: 'left', background: 'none', padding: '1px 0', fontSize: 8.5, fontWeight: 800, lineHeight: 1.25, textTransform: 'uppercase', letterSpacing: '0.02em', color: trackColor(d.track), overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
                          {d.movedFrom ? '↪ ' : ''}{label}
                        </button>
                      )
                    })}
                    {extra > 0 && <div className="muted" style={{ fontSize: 8, marginTop: 1 }}>+{extra} more</div>}
                  </div>
                )
              })}
            </div>
            <p className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>
              <span style={{ color: 'var(--orange-hot)', fontWeight: 800 }}>■</span> Training · <span style={{ color: CONDITIONING_COLOR, fontWeight: 800 }}>■</span> Conditioning · <span style={{ color: LIFESTYLE_COLOR, fontWeight: 800 }}>■</span> Lifestyle — tap a session to open it, including a past one to fix what you logged. ↪ = moved
            </p>
          </div>
        )
      })()}

      {!calMode && activeDay && (showList || screen === 'overview') && (activeDay.notes || activeDay.video_note || (showList && activeDay.warmup)) && (
        <div className="card" style={{ ...RX_BLOCK, boxShadow: 'none' }}>
          <div style={RX_HEAD}>COACH NOTES</div>
          {activeDay.notes && <p style={{ fontSize: 13.5, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{activeDay.notes}</p>}
          {activeDay.video_note && (loomEmbed(activeDay.video_note)
            ? <iframe src={loomEmbed(activeDay.video_note)} style={{ width: '100%', height: 210, border: 'none', borderRadius: 8, marginTop: activeDay.notes ? 8 : 0 }} allowFullScreen title="Coach video note" />
            : <a href={activeDay.video_note} target="_blank" rel="noreferrer" style={{ display: 'inline-block', fontSize: 13, fontWeight: 800, marginTop: activeDay.notes ? 6 : 0 }}>🎥 Watch coach's video note</a>)}
          {showList && activeDay.warmup && (
            <div style={{ marginTop: (activeDay.notes || activeDay.video_note) ? 10 : 0, borderLeft: '3px solid var(--orange)', paddingLeft: 10 }}>
              <span className="eyebrow" style={{ fontSize: 10 }}>Warmup</span>
              <p style={{ fontSize: 13.5, marginTop: 3, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                {activeDay.warmup}
                {videoLinks(activeDay.warmup_video).map((v, i) => <a key={i} href={v.url} target="_blank" rel="noreferrer" style={{ marginLeft: 6 }}>▶ {v.label}</a>)}
              </p>
            </div>
          )}
        </div>
      )}

      {!calMode && activeDay && !showList && renderFocus()}

      {!calMode && activeDay && showList && chunkGroups(exercises).map((g, gi) => {
        const color = GROUP_COLORS[((g.prefix.charCodeAt(0) || 65) - 65) % GROUP_COLORS.length]
        const inner = g.items.map(ex => renderCard(ex, g.grouped))
        return g.grouped ? (
          <div key={gi} style={{ border: `1px solid ${color}`, borderLeft: `4px solid ${color}`, borderRadius: 10, padding: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ fontSize: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.12em', color, padding: '2px 2px 0' }}>
              {g.items.length === 2 ? 'Superset' : 'Circuit'} {g.prefix} — alternate exercises each round
            </span>
            {inner}
          </div>
        ) : inner
      })}

      {!calMode && activeDay && showList && activeDay.cooldown && (
        <div className="card" style={{ borderLeft: '3px solid var(--orange)' }}>
          <span className="eyebrow" style={{ fontSize: 10 }}>Cooldown</span>
          <p style={{ fontSize: 13.5, marginTop: 3, lineHeight: 1.5 }}>
            {activeDay.cooldown}
            {videoLinks(activeDay.cooldown_video).map((v, i) => <a key={i} href={v.url} target="_blank" rel="noreferrer" style={{ marginLeft: 6 }}>▶ {v.label}</a>)}
          </p>
        </div>
      )}

      {!calMode && activeDay && showList && exercises.length > 0 && (activeDay.track || 'exercise') !== 'lifestyle' && (
        <SessionFeel profile={profile} day={activeDay} logged={anyLogged} date={sessionDate} />
      )}
      {/* Update 201: anything the coach said about today's session, right under it */}
      {!calMode && activeDay && showList && exercises.length > 0 && profile?.id && (
        <TodayComments profile={profile} />
      )}
      {!calMode && activeDay && showList && exercises.length > 0 && (
        <button className="btn" onClick={saveWorkout}>{saved ? 'Workout saved ✓' : 'Save workout'}</button>
      )}
      {!calMode && activeDay && showList && exercises.length > 0 && (
        <p className="muted" style={{ fontSize: 11, textAlign: 'center', marginTop: -8 }}>Every set saves automatically a moment after you enter it — this button is just a final confirmation.</p>
      )}
    </div>
  )
}

// Update 201: the coach's comments on today's workout, shown only if there are any
function TodayComments({ profile }) {
  const [coachId, setCoachId] = useState(null)
  const [rows, setRows] = useState(null)
  const date = todayStr()
  useEffect(() => {
    let live = true
    loadThread(profile.id, 'workout', date).then(r => { if (live) setRows(r) })
    supabase.from('profiles').select('id').eq('role', 'coach').limit(1).maybeSingle().then(({ data }) => { if (live) setCoachId(data?.id || null) })
    return () => { live = false }
  }, [profile.id, date])
  if (!rows || !rows.some(r => r.author_id !== profile.id)) return null
  return (
    <div className="card" data-today-comments style={{ borderLeft: '3px solid var(--orange)' }}>
      <span className="eyebrow" style={{ fontSize: 10, display: 'block', marginBottom: 8 }}>Coach comments</span>
      <SessionThread side="client" me={profile.id} clientId={profile.id} recipientId={coachId} kind="workout" refDate={date} initial={rows} />
    </div>
  )
}
