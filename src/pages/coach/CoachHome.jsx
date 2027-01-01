import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarCheck, Check, ChevronDown, Dumbbell, EyeOff, Leaf, MessageCircle, MessageSquare, MoreVertical, Settings, Users } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { localDateStr, logDate, mondayOf } from '../../lib/weeks'
import { checkinDueDate, daysBetween, addDays } from '../../lib/dashboard'
import { effortOf, loadByDate, dateRange, sessionStreak } from '../../lib/clientRx'
import { complianceStart, countedDays, pctSince, dueSince, daysSinceCounted, onPause, lifestyleDays, latestDay } from '../../lib/compliance'
import { countedLogs } from '../../lib/foodlog'
import { checkinCard, compliancePct, missedInARow } from '../../lib/coachRoster'
import { loadProgramSchedule, sessionsOnDate } from '../../lib/conditioning'
import { agoText, laterOf, missedLifestyle } from '../../lib/clientOverview'
import { excusedOn, loadEventsBetween } from '../../lib/clientEvents'
import Avatar from '../Avatar'
import { useAuth } from '../../context/AuthContext'
import CheckinFeedCard, { needsReply } from './CheckinFeedCard'
import SessionThread from '../SessionThread'
import { WorkoutStats } from './WorkoutStats'
import { CompliancePanel, StatusTag, useClientOverview } from './ClientCompliance'
import TodayAgenda from './TodayAgenda'
import MyStats from './MyStats'
import ClientEventsCard from './ClientEventsCard'
import SetupStatusCard from './SetupStatusCard'
import ProgramsEndingCard from './ProgramsEndingCard'
import CheckinTexts from './CheckinTexts'
import { loadEnding } from '../../lib/programEnd'
import { fetchAll } from '../../lib/fetchAll'
import { missedCheckins, missedText, MISSED_FLAG } from '../../lib/missedCheckins'
import { groupAccess, paymentFailed } from '../../lib/groupAccess'

// One color per kind of thing that needs attention, used on the filter chips,
// the row badges and the touchpoint pop-up so a color always means the same thing.
// Orange stays the brand color; red is only for late / falling behind.
const TAG = {
  exercise:  { color: '#3FA9E8', Icon: Dumbbell },
  lifestyle: { color: '#3DBFA8', Icon: Leaf },
  checkin:   { color: '#E0B341', Icon: CalendarCheck },
  consult:   { color: '#9B87F5', Icon: Users },
  late:      { color: '#E05555', Icon: CalendarCheck },
}
// Left stripe on a Needs Attention card: red only for the worst (check-in 14+
// days late, or 2 missed in a row), orange for 7+ days late or under 50% compliance, grey otherwise,
// so the red ones still stand out when most of the roster is behind.
export function urgencyColor(lateDays, lowCompliance, missed = 0) {
  if ((lateDays || 0) >= 14 || missed >= MISSED_FLAG) return TAG.late.color
  if ((lateDays || 0) >= 7 || lowCompliance) return 'var(--orange)'
  return '#4A4A4A'
}
// Update 236: a row shows the most serious tag per area (exercise, lifestyle,
// check-in, consult) and folds the rest behind "+N". Worst first in each area:
// missed in a row, then under 50% compliance, then simply due.
export function attentionTags(s, life = {}, locked = false) {
  const late = s.checkinLateDays
  const areas = [
    [
      s.missedRun >= 2 && { kind: 'exercise', tab: 'exercises', text: `Missed workouts ${s.missedRun}x in a row` },
      s.compliancePct != null && s.compliancePct < 50 && { kind: 'exercise', tab: 'exercises', text: '<50% exercise compliance' },
      s.exercise && { kind: 'exercise', tab: 'exercises', text: 'Exercise due' },
    ],
    [
      life.missed >= 2 && { kind: 'lifestyle', tab: 'lifestyle', text: `Missed lifestyle ${life.missed}${life.missed >= 28 ? '+' : ''}x in a row` },
      life.low && { kind: 'lifestyle', tab: 'lifestyle', text: '<50% lifestyle compliance' },
      s.lifestyle && { kind: 'lifestyle', tab: 'lifestyle', text: 'Lifestyle due' },
    ],
    [s.missedCheckins >= MISSED_FLAG && { kind: 'late', tab: 'checkins', text: missedText(s.missedCheckins) },
      s.checkin && { kind: late ? 'late' : 'checkin', tab: 'checkins', text: late ? `Check-in ${late} day${late === 1 ? '' : 's'} late${locked ? ' · 🔒 locked' : ''}` : 'Check-in due' }],
    [s.consult && { kind: 'consult', panel: 'panel=chat', text: 'Consult due' }],
  ].map(a => a.filter(Boolean))
  return { top: areas.flatMap(a => a.slice(0, 1)), rest: areas.flatMap(a => a.slice(1)) }
}
function startOfWeek(d = new Date()) {
  const day = (d.getDay() + 6) % 7 // Monday = 0
  const monday = new Date(d); monday.setDate(d.getDate() - day); monday.setHours(0,0,0,0)
  return monday
}
// Days past this client's check-in due date at their frequency (negative = not
// due yet; 999 = never checked in and no day set).
function checkinLate(c, checkins) {
  const last = checkins?.find(ci => ci.client_id === c.id)
  const today = localDateStr()
  // nothing before their compliance start counts as late (Update 205)
  const due = dueSince(checkinDueDate({ checkinDay: c.checkin_day, frequency: c.checkin_frequency, lastCheckin: last ? localDateStr(new Date(last.submitted_at)) : null, today, startDate: c.start_date }), complianceStart(c), c.checkin_day)
  return due ? daysBetween(due, today) : 999
}
function daysAgo(dateStr) { return Math.floor((Date.now() - new Date(dateStr).getTime()) / 864e5) }

// Small choices this device remembers (Update 235)
const recall = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }
const remember = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* not remembered */ } }

// Update 232: one page, like CoachRx. Needs Attention, Touchpoints, a folded
// "More" (check-in texts, programs ending, shows, setup), Activity Feed.
// Update 235: My Stats and My Tasks sit in a right-hand column (on top on a phone).
const FIRST = 5   // Needs Attention rows before "Show all"
export default function CoachHome() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [ending, setEnding] = useState(0)   // clients whose program runs out within 2 weeks
  const raw = useRef(null)                  // last load, so switching feed tabs is instant
  const [clients, setClients] = useState([])
  const [groupClients, setGroupClients] = useState([])   // Update 208: group plan, Needs Attention only
  const [scope, setScope] = useState('everyone')        // Needs Attention: everyone | coaching | group
  const [statuses, setStatuses] = useState({})     // clientId -> { exercise, lifestyle, checkin }
  const [schedule, setSchedule] = useState({})     // clientId -> { streak, pct7, pct14, pct30 }
  const [hidden, setHidden] = useState(() => recall('ws-attention-hidden', {}))   // clientId -> day they were hidden (that day only)
  const [showHidden, setShowHidden] = useState(false)
  const [goal, setGoal] = useState(() => recall('ws-touch-goal', 1))              // messages or check-ins a week that count as contacted
  const [goalOpen, setGoalOpen] = useState(false)
  const [touches, setTouches] = useState({})         // clientId -> messages either way + check-ins this week
  const [showAll, setShowAll] = useState(false)
  const [allTags, setAllTags] = useState(null)       // clientId whose extra tags are showing
  const [moreOpen, setMoreOpen] = useState(false)
  const attentionRef = useRef(null)
  const [filter, setFilter] = useState(TAG[params.get('show')] ? params.get('show') : 'all')
  const [feedClient, setFeedClient] = useState('')
  const [feedTab, setFeedTab] = useState('exercises')
  const [feed, setFeed] = useState([])
  const [toReply, setToReply] = useState(0)          // check-ins still waiting on a reply (Update 198)
  const [onlyToReply, setOnlyToReply] = useState(true)
  const { inboxId } = useAuth() || {}
  const [threads, setThreads] = useState(undefined)   // Update 201: 'client|kind|date' -> comments; null before migration 201
  const [insightOpen, setInsightOpen] = useState(null)
  const [moreMenu, setMoreMenu] = useState(null)
  const [lifeStats, setLifeStats] = useState({})
  const [expandedClient, setExpandedClient] = useState(null)
  const todayStr = localDateStr()

  const [loading, setLoading] = useState(true)
  const [onboarding, setOnboarding] = useState({})
  const [view, setView] = useState('attention') // 'attention' | 'insights'
  const [insights, setInsights] = useState({})
  const [lastContactMap, setLastContactMap] = useState({})   // clientId -> last message either way or check-in
  const [lastMessageMap, setLastMessageMap] = useState({})   // clientId -> last message to them
  const [sessions, setSessions] = useState({})
  const [openTouchpoint, setOpenTouchpoint] = useState(null)
  const [ratings, setRatings] = useState({})
  const [healthPoints, setHealthPoints] = useState({})
  const [flags, setFlags] = useState([])

  async function load(tab = feedTab) {   // refreshes in place: only the first load shows "Loading"
    const [{ data: everyone }, { data: assigns }, { data: workoutLogs }, { data: dailyLogs }, { data: checkins }, { data: msgs }, { data: mealLogs }, { data: ratingsData }, { data: flagsData }, { data: habitLogs }] = await Promise.all([
      supabase.from('profiles').select('*').eq('role', 'client').neq('status', 'exited').order('full_name'),
      supabase.from('program_assignments').select('*'),
      // every row for the last 60 days (Update 207): a fixed limit cut off whole
      // clients once the roster grew, so real workouts looked missed
      fetchAll(() => supabase.from('workout_logs').select('client_id, exercise_name, logged_at, weight, reps, rir, result_text, logged_date, session_track').gte('logged_at', new Date(Date.now() - 60 * 864e5).toISOString()).order('logged_at', { ascending: false }).order('id')),
      fetchAll(() => supabase.from('daily_logs').select('*').gte('log_date', addDays(localDateStr(), -60)).order('log_date', { ascending: false }).order('id')),
      fetchAll(() => supabase.from('checkins').select('*').gte('submitted_at', new Date(Date.now() - 60 * 864e5).toISOString()).order('submitted_at', { ascending: false }).order('id')),
      // all of them (Update 232): one plain query stops at 1,000 rows, which made recent contact look old
      fetchAll(() => supabase.from('messages').select('sender_id, recipient_id, created_at').order('created_at').order('id')),
      fetchAll(() => supabase.from('meal_logs').select('client_id, protein_g, logged_on, meal').gte('logged_on', addDays(localDateStr(), -30)).order('logged_on', { ascending: false }).order('id')),
      supabase.from('client_ratings').select('*'),
      supabase.from('exercise_flags').select('*, program_exercises(name)').eq('resolved', false).order('created_at', { ascending: false }),
      fetchAll(() => supabase.from('habit_logs').select('client_id, log_date').gte('log_date', addDays(localDateStr(), -60)).order('log_date').order('id')),
    ])
    // 1:1 clients drive every panel on Home; group clients (Update 208) only
    // appear in Needs Attention, so they're no longer invisible there
    const cl = (everyone || []).filter(c => c.plan !== 'group')
    // cancelled, never paid or 90 days up: off the list (Update 247)
    const grp = (everyone || []).filter(c => c.plan === 'group' && groupAccess(c))
    setGroupClients(grp)
    const lifeSrc = { daily: dailyLogs || [], meals: mealLogs || [], habits: habitLogs || [], checkins: checkins || [] }
    setClients(cl || [])
    setToReply((checkins || []).filter(c => (cl || []).some(x => x.id === c.client_id) && needsReply(c)).length)
    const ratingsMap = Object.fromEntries((ratingsData || []).map(r => [r.client_id, r]))
    setRatings(ratingsMap)
    setFlags(flagsData || [])

    const weekStart = startOfWeek()
    const perWeek = {}
    const lastContact = {}, lastMessage = {}
    for (const m of msgs || []) {
      // Update 237: messages count either way, to them or from them
      const id = [m.recipient_id, m.sender_id].find(x => cl?.some(c => c.id === x))
      if (!id) continue
      if (id === m.recipient_id) lastMessage[id] = laterOf(lastMessage[id], m.created_at)
      if (new Date(m.created_at) >= weekStart) perWeek[id] = (perWeek[id] || 0) + 1
      lastContact[id] = laterOf(lastContact[id], m.created_at)
    }
    setLastMessageMap(lastMessage)
    // and so does a check-in
    for (const k of checkins || []) {
      if (!cl?.some(c => c.id === k.client_id)) continue
      if (new Date(k.submitted_at) >= weekStart) perWeek[k.client_id] = (perWeek[k.client_id] || 0) + 1
      lastContact[k.client_id] = laterOf(lastContact[k.client_id], k.submitted_at)
    }
    setTouches(perWeek)
    setLastContactMap(lastContact)

    // Lifting compliance counts lifting sessions only; conditioning has its own
    // place (Train page, logs) and the activity feed below still shows everything.
    const liftLogs = (workoutLogs || []).filter(w => (w.session_track || 'exercise') === 'exercise')
    const sessionCounts = {}
    for (const w of liftLogs) {
      const key = w.client_id
      ;(sessionCounts[key] ||= new Set()).add(logDate(w))
    }
    setSessions(Object.fromEntries(Object.entries(sessionCounts).map(([k,v]) => [k, v.size])))

    const st = {}
    for (const c of everyone || []) {
      const isGroupPlan = c.plan === 'group'
      // a paused program (Update 197) isn't due and doesn't drag compliance down
      const hasAssignment = assigns?.some(a => a.client_id === c.id && a.week_mode !== 'paused')
      const lastWorkout = liftLogs.find(w => w.client_id === c.id)
      // counted from their compliance start (Update 205): someone who hasn't
      // trained since before it is only due once the start is 3 days back
      const cStartDue = complianceStart(c)
      const exerciseDue = hasAssignment && daysSinceCounted(lastWorkout ? logDate(lastWorkout) : null, cStartDue) >= 3
      // Update 208: food, weigh-ins, typed steps, readiness, habits, check-ins
      // all count; an Apple Health sync on its own doesn't
      const lifestyleDue = daysSinceCounted(latestDay(lifestyleDays(c.id, lifeSrc)), cStartDue) >= 2
      // group plans have no weekly check-in or consults (Update 166)
      const lateBy = isGroupPlan ? -1 : checkinLate(c, checkins)
      const checkinDue = lateBy >= 0
      // Update 159: a day or more past their check-in date (999 = no schedule, not "late")
      const checkinLateDays = lateBy >= 1 && lateBy < 999 ? lateBy : 0
      // Update 252: how many they've skipped in a row. Only 60 days of check-ins
      // are loaded here, so nothing older than that is counted as a miss.
      const lastSent = checkins?.find(k => k.client_id === c.id)
      const missedCi = isGroupPlan ? 0 : missedCheckins({ checkinDay: c.checkin_day, frequency: c.checkin_frequency, lastCheckin: lastSent ? localDateStr(new Date(lastSent.submitted_at)) : null,
        startDate: c.start_date, since: [complianceStart(c), lastSent ? null : addDays(localDateStr(), -60)].filter(Boolean).sort().pop(), today: localDateStr(), paused: onPause(c, assigns) })
      // up to date on check-ins = in touch, however long the gap between them (Update 237)
      const checkedIn = lateBy <= 0 && !!checkins?.some(k => k.client_id === c.id)
      const consultDue = !isGroupPlan && !checkedIn && (!lastContact[c.id] || daysAgo(lastContact[c.id]) >= 5)

      // ~4x/wk expected, only over days since their compliance start (Update 194);
      // under 4 counted days is too little to judge, so no badge yet
      const cStart = complianceStart(c)
      const win14 = dateRange(localDateStr(), 14)
      const counted14 = countedDays(win14, cStart)
      const last14Days = new Set(
        liftLogs.filter(w => w.client_id === c.id && daysAgo(w.logged_at) <= 14).map(w => logDate(w)).filter(d => !cStart || d >= cStart)
      ).size
      const roughPct = hasAssignment && counted14 >= 4 ? Math.round((last14Days / (8 * counted14 / 14)) * 100) : null

      st[c.id] = onPause(c, assigns)
        // on pause (status or program): nothing is due, so they drop out of Needs Attention
        ? { exercise: false, lifestyle: false, checkin: false, checkinLateDays: 0, consult: false, compliancePct: null, paused: true }
        : { exercise: exerciseDue, lifestyle: lifestyleDue, checkin: checkinDue, checkinLateDays, missedCheckins: missedCi, consult: consultDue, checkedIn, compliancePct: roughPct }
    }
    setStatuses(st)
    scheduleStats(everyone || [], assigns || []).then(({ runs, stats }) => {
      setSchedule(stats)
      // the real schedule replaces the "about 4 a week" guess for the low-compliance tag (Update 217)
      setStatuses(prev => Object.fromEntries(Object.entries(prev).map(([id, s]) => [id, { ...s, missedRun: runs[id] || 0,
        compliancePct: s.compliancePct == null || !stats[id] ? s.compliancePct : stats[id].pct30 }])))
    }).catch(() => {})

    // lifestyle numbers for the tags, same rules as the client page
    const cs = {}
    for (const c of everyone || []) {
      const days = lifestyleDays(c.id, lifeSrc), since = complianceStart(c), win30 = dateRange(localDateStr(), 30)
      cs[c.id] = st[c.id]?.paused ? { missed: 0, low: false } : { missed: missedLifestyle(days, localDateStr(), since), low: countedDays(win30, since) >= 4 && pctSince(days, win30, since) < 50 }
    }
    setLifeStats(cs)

    const hp = {}
    for (const c of cl || []) {
      const late = st[c.id]?.paused ? -1 : checkinLate(c, checkins)
      const checkinLight = late <= 0 ? 'green' : late <= 3 ? 'yellow' : 'red'

      const s = st[c.id]
      const programLight = s.exercise ? 'red' : s.lifestyle ? 'yellow' : 'green'

      const r = ratingsMap[c.id] || {}
      const lights = [checkinLight, programLight, r.retention, r.mindset].filter(Boolean)
      const overall = lights.includes('red') ? 'red' : lights.includes('yellow') ? 'yellow' : 'green'
      hp[c.id] = { overall, checkinLight, programLight, retention: r.retention, mindset: r.mindset }
    }
    setHealthPoints(hp)

    const onb = {}
    for (const c of cl || []) {
      const items = [
        { label: 'Program assigned', done: assigns?.some(a => a.client_id === c.id) },
        { label: 'Start date set', done: !!assigns?.find(a => a.client_id === c.id)?.start_date },
        { label: 'Macros set', done: (c.protein_g > 0 || c.calories > 0) },
        { label: 'First workout logged', done: workoutLogs?.some(w => w.client_id === c.id) },
        { label: 'First check-in submitted', done: checkins?.some(ci => ci.client_id === c.id) },
      ]
      const done = items.filter(i => i.done).length
      onb[c.id] = { items, pct: Math.round(done / items.length * 100) }
    }
    setOnboarding(onb)

    const ins = {}
    const today = new Date()
    for (const c of cl || []) {
      const chips = []
      const daily = (dailyLogs || []).filter(d => d.client_id === c.id)
      const workouts = liftLogs.filter(w => w.client_id === c.id)
      const meals = (mealLogs || []).filter(m => m.client_id === c.id)
      const checkinsC = (checkins || []).filter(ci => ci.client_id === c.id)

      // steps consistency (last 7 days)
      const last7 = daily.filter(d => (today - new Date(d.log_date)) / 864e5 <= 7)
      const stepsLogged = last7.filter(d => d.steps).length
      if (stepsLogged >= 5) chips.push({ tone: 'good', text: 'Daily step counts have been very consistent' })
      else if (last7.length > 0 && stepsLogged <= 1) chips.push({ tone: 'warn', text: "Steps haven't been logged much this week" })

      // weight trend (7d vs prior)
      const weighed = daily.filter(d => d.weight).sort((a,b) => new Date(a.log_date) - new Date(b.log_date))
      if (weighed.length >= 2) {
        const recent = weighed.filter(d => (today - new Date(d.log_date)) / 864e5 <= 7)
        if (recent.length >= 2) {
          const delta = recent[recent.length-1].weight - recent[0].weight
          if (delta <= -1) chips.push({ tone: 'good', text: `Weight trending down ${Math.abs(delta).toFixed(1)} lbs this week` })
          else if (delta >= 1) chips.push({ tone: 'neutral', text: `Weight trending up ${delta.toFixed(1)} lbs this week` })
        }
      }

      // training consistency: this week vs last week (distinct days logged)
      const daysInRange = (arr, from, to) => new Set(arr.filter(w => { const d = (today - new Date(w.logged_at)) / 864e5; return d >= from && d < to }).map(w => logDate(w))).size
      const thisWk = daysInRange(workouts, 0, 7), lastWk = daysInRange(workouts, 7, 14)
      if (thisWk >= 4) chips.push({ tone: 'good', text: 'Moving with great consistency this week!' })
      else if (lastWk > 0 && thisWk < lastWk) chips.push({ tone: 'warn', text: `Training days dropped from ${lastWk} to ${thisWk} this week` })

      // protein adherence (last 5 logged days vs target)
      const target = c.protein_g
      if (target > 0 && meals.length > 0) {
        const byDay = {}
        for (const m of countedLogs(meals)) byDay[m.logged_on] = (byDay[m.logged_on] || 0) + (m.protein_g || 0)
        const recentDays = Object.entries(byDay).sort((a,b) => new Date(b[0]) - new Date(a[0])).slice(0, 5)
        const hitCount = recentDays.filter(([,p]) => p >= target * 0.9).length
        if (recentDays.length >= 3 && hitCount === recentDays.length) chips.push({ tone: 'good', text: 'Protein target hit consistently lately' })
        else if (recentDays.length >= 3 && hitCount === 0) chips.push({ tone: 'warn', text: 'Protein has been under target across recent logged days' })
      }

      // check-in streak
      if (checkinsC.length >= 4) chips.push({ tone: 'good', text: `${checkinsC.length} check-ins submitted in a row` })

      if (chips.length > 0) ins[c.id] = chips
    }
    setInsights(ins)

    // effort + minutes for the feed cards (Update 190); empty before its migration
    const { data: fbRows, error: fbErr } = await supabase.from('session_feedback').select('*').gte('session_date', addDays(localDateStr(), -21)).limit(500)
    raw.current = [cl || [], workoutLogs || [], dailyLogs || [], checkins || [], fbErr ? [] : fbRows || []]
    buildFeed(tab, ...raw.current)
    setLoading(false)
  }

  function buildFeed(tab, cl, workoutLogs, dailyLogs, checkins, feedback = []) {
    const nameOf = id => cl.find(c => c.id === id)?.full_name || 'Client'
    // archived clients aren't in cl; keep their old activity out of the feed
    const ids = new Set(cl.map(c => c.id))
    workoutLogs = workoutLogs.filter(x => ids.has(x.client_id)); dailyLogs = dailyLogs.filter(x => ids.has(x.client_id)); checkins = checkins.filter(x => ids.has(x.client_id))
    if (tab === 'exercises') {
      const byDay = {}
      for (const w of workoutLogs) {
        if (w.session_track === 'lifestyle') continue   // logged on a rest-day card: not a workout
        const key = w.client_id + logDate(w)
        if (!byDay[key]) byDay[key] = { client_id: w.client_id, date: w.logged_at, day: logDate(w), items: [] }
        byDay[key].items.push(w.exercise_name)
      }
      setFeed(Object.values(byDay).slice(0, 15).map(d => {
        const fb = feedback.filter(f => f.client_id === d.client_id && f.session_date === d.day)
        return {
          id: d.client_id + d.date, client_id: d.client_id, name: nameOf(d.client_id), date: d.date, kind: 'workout', refDate: d.day,
          title: fb.map(f => f.day_label).filter(Boolean).join(' + ') || 'Workout logged', body: [...new Set(d.items)].slice(0,5).join(', '),
          workout: {
            effort: fb.map(effortOf).filter(Boolean).pop() || null,
            minutes: fb.reduce((n, f) => n + (Number(f.minutes) || 0), 0) || null,
            trend: loadByDate(workoutLogs.filter(x => x.client_id === d.client_id), dateRange(d.day, 7)),
          },
        }
      }))
    } else if (tab === 'lifestyle') {
      setFeed(dailyLogs.slice(0, 15).map(d => ({
        id: d.client_id + d.log_date, client_id: d.client_id, name: nameOf(d.client_id), date: d.log_date, kind: 'lifestyle', refDate: d.log_date,
        title: 'Daily log', body: [d.weight ? `${d.weight} lbs` : null, d.steps ? `${d.steps.toLocaleString()} steps` : null].filter(Boolean).join(' · ') || 'Logged',
      })))
    } else {
      // Update 198: waiting-for-a-reply first, then the newest
      const sorted = [...checkins].sort((a, b) => (needsReply(b) - needsReply(a)) || String(b.submitted_at).localeCompare(String(a.submitted_at)))
      setFeed(sorted.slice(0, 30).map(c => ({
        id: c.id || c.client_id + c.submitted_at, client_id: c.client_id, name: nameOf(c.client_id), date: c.submitted_at,
        title: 'Weekly check-in', body: '', checkin: checkinCard(c), raw: c,
      })))
    }
  }

  function pickTab(tab) {
    setFeedTab(tab)
    if (raw.current) buildFeed(tab, ...raw.current)
  }

  useEffect(() => {
    load()
    loadEnding(supabase, localDateStr()).then(x => setEnding((x || []).length)).catch(() => {})
  }, [])

  // Update 201: one query for every comment thread on the visible feed cards
  useEffect(() => {
    const items = feed.filter(i => i.kind && i.refDate)
    if (!items.length) { setThreads({}); return }
    setThreads(undefined)
    let live = true
    supabase.from('session_comments').select('*')
      .in('client_id', [...new Set(items.map(i => i.client_id))])
      .in('kind', [...new Set(items.map(i => i.kind))])
      .in('ref_date', [...new Set(items.map(i => i.refDate))])
      .order('created_at', { ascending: true })
      .then(({ data, error }) => {
        if (!live) return
        if (error) return setThreads(null)
        const m = {}
        for (const r of data || []) (m[`${r.client_id}|${r.kind}|${r.ref_date}`] ||= []).push(r)
        setThreads(m)
      })
    return () => { live = false }
  }, [feed])

  // links and phone alerts about Needs Attention land on that part of the page
  useEffect(() => { if (!loading && params.get('show')) attentionRef.current?.scrollIntoView?.({ block: 'start' }) }, [loading])

  // Needs Attention covers group clients too (Update 208)
  const isHidden = c => hidden[c.id] === todayStr
  const inScope = scope === 'coaching' ? clients : scope === 'group' ? groupClients : [...clients, ...groupClients]
  const attention = inScope.filter(c => isHidden(c) === showHidden)
  const hiddenCount = inScope.filter(isHidden).length
  const met = new Set(clients.filter(c => (touches[c.id] || 0) >= goal).map(c => c.id))   // hit this week's touchpoint goal
  function hide(c, on) {
    // only today's are kept, so the list never grows
    const next = Object.fromEntries(Object.entries(hidden).filter(([id, d]) => d === todayStr && id !== c.id))
    if (on) next[c.id] = todayStr
    setHidden(next); remember('ws-attention-hidden', next)
    if (!on && hiddenCount <= 1) setShowHidden(false)
  }
  const counts = {
    exercise: attention.filter(c => statuses[c.id]?.exercise || statuses[c.id]?.missedRun >= 2).length,
    lifestyle: attention.filter(c => statuses[c.id]?.lifestyle).length,
    checkin: attention.filter(c => statuses[c.id]?.checkin).length,
    consult: attention.filter(c => statuses[c.id]?.consult).length,
  }
  const filtered = attention.filter(c => {
    const s = statuses[c.id]
    if (!s) return false
    if (filter === 'all') return s.exercise || s.lifestyle || s.checkin || s.consult || s.missedRun >= 2
    if (filter === 'exercise') return s.exercise || s.missedRun >= 2
    return s[filter]
  })
    // Update 159: late check-ins first, most days late at the top
    // Update 252: and anyone who missed 2 in a row above those
    .sort((a, b) => ((statuses[b.id]?.missedCheckins >= MISSED_FLAG) - (statuses[a.id]?.missedCheckins >= MISSED_FLAG)) || (statuses[b.id]?.checkinLateDays || 0) - (statuses[a.id]?.checkinLateDays || 0))

  if (loading) return <div className="muted">Loading your dashboard…</div>


  const shown = feed.filter(item => !feedClient || item.client_id === feedClient).filter(item => !(feedTab === 'checkins' && onlyToReply && item.raw && !needsReply(item.raw)))
  const pick = k => { setFilter(k); setShowAll(false); setExpandedClient(null) }

  return (
    <div className="rx-dash">
      <aside className="rx-dash-side" aria-label="My Stats and Tasks">
        <MyStats clients={clients} groupClients={groupClients} stats={schedule} lastContact={lastContactMap} />
        <TodayAgenda />
      </aside>
      <div className="rx-one">
      <h1 style={{ fontSize: 32, marginBottom: 14 }}>Dashboard</h1>

      <CheckinTexts />

      <section className="rx-panel" aria-label="Needs Attention" ref={attentionRef} style={{ marginBottom: 18, scrollMarginTop: 80 }}>
      <div className="rx-tabs" role="tablist">
        <button role="tab" aria-selected={view === 'attention'} onClick={() => setView('attention')}>Needs Attention</button>
        <button role="tab" aria-selected={view === 'insights'} onClick={() => setView('insights')}>Client insights</button>
      </div>

      {view === 'insights' && (
        <div className="card" style={{ marginBottom: 24 }}>
          <p className="muted" style={{ fontSize: 12.5, marginBottom: 14 }}>
            Patterns spotted in what each client's actually logging — steps, weight, training days, protein, check-ins.
            Note: this doesn't include heart-rate or recovery data (RHR/HRV) — that needs a wearable integration, which isn't part of the app.
          </p>
          {clients.filter(c => insights[c.id]?.length).length === 0 && <p className="muted" style={{ fontSize: 13.5 }}>Not enough logged data yet to spot patterns.</p>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {clients.filter(c => insights[c.id]?.length).map(c => (
              <div key={c.id} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 130 }}>
                  <Avatar url={c.avatar_url} name={c.full_name} size={30} />
                  <strong style={{ fontSize: 13.5 }}>{c.full_name}</strong>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', flex: 1 }}>
                  {insights[c.id].map((chip, i) => {
                    const colors = { good: { bg: 'rgba(76,175,109,0.15)', c: 'var(--green)' }, warn: { bg: 'rgba(255,85,0,0.18)', c: 'var(--orange-hot)' }, neutral: { bg: 'var(--steel)', c: 'var(--muted)' } }[chip.tone]
                    return <span key={i} style={{ fontSize: 12, fontWeight: 600, padding: '4px 11px', borderRadius: 20, background: colors.bg, color: colors.c }}>{chip.text}</span>
                  })}
                </div>
                <button type="button" className="btn-ghost" aria-expanded={insightOpen === c.id} onClick={() => setInsightOpen(o => o === c.id ? null : c.id)}
                  style={{ padding: '5px 12px', fontSize: 13, display: 'flex', alignItems: 'center', gap: 5 }}>
                  <MessageSquare size={14} /> {insightOpen === c.id ? 'Close' : 'Comment'}
                </button>
                {insightOpen === c.id && (
                  <div style={{ flexBasis: '100%', marginLeft: 0, paddingTop: 4 }}>
                    <SessionThread me={inboxId} clientId={c.id} recipientId={c.id} kind="insights" refDate={localDateStr()}
                      title={`Your insights (${insights[c.id].map(x => x.text).slice(0, 3).join(', ')})`} clientName={c.full_name} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {view === 'attention' && <>
      {groupClients.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {[['everyone', 'Everyone'], ['coaching', '1:1 clients'], ['group', `Group (${groupClients.length})`]].map(([k, label]) => (
            <button key={k} className={scope === k ? 'btn' : 'btn-ghost'} style={{ padding: '5px 12px', fontSize: 13 }} onClick={() => setScope(k)}>{label}</button>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        <button className="rx-chip" aria-pressed={filter === 'all'} onClick={() => pick('all')}>All</button>
        {[['exercise', 'Exercise due'], ['lifestyle', 'Lifestyle due'], ['checkin', 'Check-in due'], ['consult', 'Consult due']].map(([k, label]) => {
          const { color, Icon } = TAG[k]
          return (
            <button key={k} className="rx-chip" data-tone aria-pressed={filter === k} onClick={() => pick(k)} style={{ '--chip': color }}>
              <Icon size={15} color={color} strokeWidth={2.5} /> {label} ({counts[k]})
            </button>
          )
        })}
        {(hiddenCount > 0 || showHidden) && (
          <button className="rx-chip" aria-pressed={showHidden} onClick={() => { setShowHidden(v => !v); setShowAll(false) }}><EyeOff size={15} /> Hidden today ({hiddenCount})</button>
        )}
      </div>

      {flags.length > 0 && (
        <div className="card" style={{ marginBottom: 16, borderLeft: '3px solid var(--red)' }}>
          <strong style={{ fontSize: 14.5, color: 'var(--red)' }}>⚠️ Watch List ({flags.length})</strong>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            {flags.map(f => (
              <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, fontSize: 13 }}>
                <div>
                  <strong>{clients.find(c => c.id === f.client_id)?.full_name || 'Client'}</strong>
                  <span className="muted"> — {f.program_exercises?.name || 'exercise'}: </span>
                  {f.note}
                </div>
                <button className="btn-ghost" style={{ padding: '3px 9px', fontSize: 11, flexShrink: 0 }}
                  onClick={async () => { await supabase.from('exercise_flags').update({ resolved: true }).eq('id', f.id); load() }}>Resolve</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {filtered.length === 0 && <p className="rx-empty muted">Nobody flagged right now. The roster’s on track.</p>}
        {(showAll ? filtered : filtered.slice(0, FIRST)).map(c => {
          const s = statuses[c.id], life = lifeStats[c.id] || {}
          const low = s.compliancePct !== null && s.compliancePct < 50
          const go = q => navigate(`/coach/client/${c.id}?${q}`), feedOf = t => go(`view=activity&tab=${t}`)
          const open = expandedClient === c.id
          const { top, rest } = attentionTags(s, life, c.checkin_lock)
          return (
            <article key={c.id} className="card rx-att" data-attention-row={c.full_name} style={{ borderLeft: `3px solid ${urgencyColor(s.checkinLateDays, low, s.missedCheckins)}` }}>
              <div className="rx-att-top">
                <button type="button" className="rx-att-name" aria-expanded={open} onClick={() => setExpandedClient(open ? null : c.id)}>
                  <Avatar url={c.avatar_url} name={c.full_name} size={44} ring="2px solid var(--green)" />
                  <strong>{c.full_name || 'Client'}</strong>
                </button>
                <div className="cs-tags">
                  {c.plan === 'group' && <span className="rx-att-group">Group</span>}
                  {paymentFailed(c) && <StatusTag kind="payment" onClick={() => navigate('/coach/group')}>Payment failed</StatusTag>}
                  {(allTags === c.id ? [...top, ...rest] : top).map(t => <StatusTag key={t.text} kind={t.kind} onClick={() => t.panel ? go(t.panel) : feedOf(t.tab)}>{t.text}</StatusTag>)}
                  {rest.length > 0 && <button type="button" className="rx-att-more" aria-expanded={allTags === c.id} aria-label={allTags === c.id ? `Show fewer tags for ${c.full_name}` : `Show ${rest.length} more tag${rest.length === 1 ? '' : 's'} for ${c.full_name}`} onClick={() => setAllTags(v => v === c.id ? null : c.id)}>{allTags === c.id ? 'Less' : `+${rest.length}`}</button>}
                </div>
                <div className="rx-att-icons">
                  <Link to={`/coach/messages?client=${c.id}`} className="cs-icon" aria-label={`Message ${c.full_name}`} title="Message"><MessageCircle size={20} /></Link>
                  <button type="button" className="cs-icon" aria-label={isHidden(c) ? `Show ${c.full_name} again` : `Hide ${c.full_name} until tomorrow`} title={isHidden(c) ? 'Show again' : 'Hide until tomorrow'} onClick={() => hide(c, !isHidden(c))}><EyeOff size={20} /></button>
                  <Link to={`/coach/client/${c.id}?view=day`} className="cs-icon" aria-label={`Open ${c.full_name}`} title="Client page"><CalendarCheck size={20} /></Link>
                  <button type="button" className="cs-icon" aria-label="More" aria-expanded={moreMenu === c.id} onClick={() => setMoreMenu(m => m === c.id ? null : c.id)}><MoreVertical size={20} /></button>
                </div>
              </div>
              {moreMenu === c.id && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {[['Weekly review', `/coach/review/${c.id}`], ['All logs', `/coach/logs/${c.id}`], ['Edit client', `/coach/clients?edit=${c.id}`]].map(([l, to]) => <Link key={l} to={to} className="btn-ghost" style={{ padding: '6px 12px', fontSize: 13, textDecoration: 'none' }}>{l}</Link>)}
                  <a href={`/coach/print/${c.id}`} target="_blank" rel="noreferrer" className="btn-ghost" style={{ padding: '6px 12px', fontSize: 13, textDecoration: 'none' }}>Print summary</a>
                </div>
              )}
              {open && <RowCompliance clientId={c.id} onDay={d => go(`view=day&date=${d}`)} />}
            </article>
          )
        })}
        {filtered.length > FIRST && <button type="button" className="btn-ghost" onClick={() => setShowAll(v => !v)}>{showAll ? 'Show fewer' : `Show all ${filtered.length}`}</button>}
      </div>
      </>}
      </section>

      <section className="rx-panel" aria-label="Touchpoints" style={{ marginBottom: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ fontSize: 22 }}>Touchpoints <span className="muted" style={{ fontWeight: 400 }}>({clients.length ? Math.round(met.size / clients.length * 100) : 0}%)</span></h2>
            <p className="muted" style={{ fontSize: 14, marginTop: 4 }}><strong style={{ color: 'var(--white)' }}>{met.size} of {clients.length}</strong> clients contacted at least {goal} time{goal === 1 ? '' : 's'} for the week of Monday <strong style={{ color: 'var(--white)' }}>{new Date(mondayOf(localDateStr()) + 'T00:00:00').toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: '2-digit' })}</strong></p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Link to="/coach/clients" className="btn-ghost" style={{ padding: '8px 14px', fontSize: 14, textDecoration: 'none' }}>See all clients</Link>
            <button type="button" className="btn-ghost" aria-label="Touchpoint goal" aria-expanded={goalOpen} onClick={() => setGoalOpen(o => !o)} style={{ padding: '8px 10px', display: 'flex', alignItems: 'center' }}><Settings size={18} /></button>
          </div>
        </div>
        {goalOpen && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 14, marginBottom: 16 }}>
            Count a client as contacted after
            <select aria-label="Contacts per week" value={goal} onChange={e => { const n = Number(e.target.value); setGoal(n); remember('ws-touch-goal', n) }} style={{ width: 'auto' }}>
              {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n} message{n === 1 ? '' : 's'} or check-in{n === 1 ? '' : 's'} a week</option>)}
            </select>
          </label>
        )}
        <div style={{ display: 'flex', gap: '16px 12px', flexWrap: 'wrap', position: 'relative' }}>
          {[...clients].sort((a, b) => met.has(a.id) - met.has(b.id)).map(c => {
            const s_ = statuses[c.id]
            const lc = lastContactMap[c.id]
            const inTouch = s_?.checkedIn   // up to date on check-ins: never shown as silent
            const daysSince = lc ? Math.floor((Date.now() - new Date(lc).getTime()) / 864e5) : null
            const memberDays = c.created_at ? Math.floor((Date.now() - new Date(c.created_at).getTime()) / 864e5) : null
            return (
              <div key={c.id} style={{ textAlign: 'center', position: 'relative', width: 76 }} data-touch={c.full_name}>
                <button aria-label={`${c.full_name || 'Client'}: ${touches[c.id] || 0} this week`} onClick={() => setOpenTouchpoint(openTouchpoint === c.id ? null : c.id)}
                  style={{ background: 'none', padding: 0, cursor: 'pointer', position: 'relative', display: 'inline-block' }}>
                  <Avatar url={c.avatar_url} name={c.full_name} size={56} ring={`3px solid ${met.has(c.id) || inTouch ? 'var(--green)' : daysSince !== null && daysSince >= 10 ? TAG.late.color : daysSince !== null && daysSince >= 5 ? TAG.checkin.color : 'var(--orange)'}`} />
                  {met.has(c.id) && <span className="rx-tick"><Check size={12} strokeWidth={4} /></span>}
                </button>
                <div className="muted" style={{ fontSize: 12.5, marginTop: 5, lineHeight: 1.2, overflowWrap: 'anywhere' }}>{c.full_name}{touches[c.id] ? ` (${touches[c.id]})` : ''}</div>
                {!inTouch && daysSince !== null && daysSince >= 10 && (
                  <div style={{ fontSize: 9.5, color: 'var(--red)', fontWeight: 700, marginTop: 1 }}>{daysSince}d silent</div>
                )}

                {openTouchpoint === c.id && (
                  <div style={{
                    position: 'absolute', top: 64, left: '50%', transform: 'translateX(-50%)', zIndex: 20,
                    background: 'var(--coal)', border: '1px solid var(--orange)', borderRadius: 10, padding: 14,
                    width: 220, textAlign: 'left', boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <Avatar url={c.avatar_url} name={c.full_name} size={34} />
                      <button onClick={() => setOpenTouchpoint(null)} style={{ background: 'none', color: 'var(--muted)', fontSize: 13 }}>✕</button>
                    </div>
                    <strong style={{ display: 'block', fontSize: 14.5, marginTop: 8 }}>{c.full_name}</strong>
                    <p className="muted" style={{ fontSize: 12, marginTop: 2 }}>{sessions[c.id] || 0} session{sessions[c.id] === 1 ? '' : 's'} logged</p>
                    {memberDays !== null && <p className="muted" style={{ fontSize: 12, marginTop: 2 }}>Client for {memberDays} day{memberDays === 1 ? '' : 's'}</p>}
                    {healthPoints[c.id] && (
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
                        <span style={{ width: 12, height: 12, borderRadius: '50%', background: { red: '#D64545', yellow: '#E0B23E', green: '#4CAF6D' }[healthPoints[c.id].overall], flexShrink: 0 }} />
                        <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'capitalize' }}>{healthPoints[c.id].overall} overall</span>
                      </div>
                    )}
                    <p style={{ fontSize: 12, marginTop: 4, fontWeight: 700, color: daysSince === null ? 'var(--muted)' : inTouch ? 'var(--green)' : daysSince >= 10 ? 'var(--red)' : daysSince >= 5 ? 'var(--orange-hot)' : 'var(--green)' }}>
                      {daysSince === null ? 'No contact yet' : daysSince === 0 ? 'In touch today' : `Last contact ${daysSince}d ago`}
                    </p>
                    {s_ && (s_.exercise || s_.lifestyle || s_.checkin) && (
                      <div className="cs-tags" style={{ marginTop: 8 }}>
                        {s_.exercise && <StatusTag kind="exercise" onClick={() => navigate(`/coach/client/${c.id}`)}>Exercise due</StatusTag>}
                        {s_.lifestyle && <StatusTag kind="lifestyle" onClick={() => navigate(`/coach/client/${c.id}`)}>Lifestyle due</StatusTag>}
                        {s_.checkin && <StatusTag kind="checkin" onClick={() => navigate(`/coach/client/${c.id}`)}>Check-in due</StatusTag>}
                      </div>
                    )}
                    <Link to={`/coach/messages?client=${c.id}`} onClick={() => setOpenTouchpoint(null)} className="btn" style={{ display: 'block', textAlign: 'center', marginTop: 10, padding: '8px 0', fontSize: 12, textDecoration: 'none' }}>Message</Link>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>

      <section className="rx-panel" aria-label="More" style={{ marginBottom: 18, padding: '14px 22px' }}>
        <button type="button" className="cs-sum" aria-expanded={moreOpen} onClick={() => setMoreOpen(o => !o)}>
          <span><b>More</b> <span className="muted">Programs ending{ending > 0 && <b style={{ color: 'var(--gold)' }}> ({ending})</b>}, shows & travel, setup</span></span>
          <ChevronDown size={18} aria-hidden="true" style={{ marginLeft: 'auto', flexShrink: 0, transform: moreOpen ? 'rotate(180deg)' : 'none' }} />
        </button>
        {moreOpen && <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 14 }}>
          <ProgramsEndingCard />
          <ClientEventsCard />
          <SetupStatusCard />
      {(() => {
        const newClients = clients.filter(c => onboarding[c.id] && onboarding[c.id].pct < 100).sort((a,b) => onboarding[a.id].pct - onboarding[b.id].pct)
        if (newClients.length === 0) return null
        return (
          <div className="card" style={{ marginBottom: 0 }}>
            <strong style={{ fontSize: 15 }}>New Client Checklist</strong>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 2, marginBottom: 12 }}>Fills itself in automatically as you set each client up.</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {newClients.map(c => {
                const o = onboarding[c.id]
                return (
                  <div key={c.id}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <strong style={{ fontSize: 13.5 }}>{c.full_name || 'Client'}</strong>
                      <span className="muted" style={{ fontSize: 12 }}>{o.pct}%</span>
                    </div>
                    <div className="bar-track" style={{ marginBottom: 6 }}><div className="bar-fill" style={{ width: `${o.pct}%` }} /></div>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      {o.items.map((it, i) => (
                        <span key={i} style={{ fontSize: 11.5, color: it.done ? 'var(--green)' : 'var(--muted)' }}>{it.done ? '✓' : '○'} {it.label}</span>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })()}

        </div>}
      </section>

      <section className="rx-panel rx-feed" aria-label="Activity Feed">
        <h2 style={{ fontSize: 24, marginBottom: 14 }}>Activity Feed</h2>
        <div className="rx-feedbar">
        <select aria-label="Filter feed by client" value={feedClient} onChange={e => setFeedClient(e.target.value)} style={{ width: '100%', maxWidth: 280 }}>
          <option value="">All clients</option>
          {clients.map(c => <option key={c.id} value={c.id}>{c.full_name || c.email || 'Client'}</option>)}
        </select>
        <div className="rx-tabs" role="tablist" style={{ border: 'none', marginBottom: 0 }}>
          {[['exercises','Exercises'],['lifestyle','Lifestyle'],['checkins','Weekly Check-Ins']].map(([k,l]) => (
            <button key={k} role="tab" aria-selected={feedTab === k} onClick={() => pickTab(k)}>{l}{k === 'checkins' && toReply > 0 && <span className="nav-count" style={{ marginLeft: 6, background: 'var(--orange)', color: '#140A02', borderRadius: 999, padding: '0 7px', fontSize: 12, fontWeight: 800 }}>{toReply}</span>}</button>
          ))}
        </div>
        </div>
        {feedTab === 'checkins' && (
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            {[[true, `Needs reply (${toReply})`], [false, 'All']].map(([v, l]) => (
              <button key={l} type="button" onClick={() => setOnlyToReply(v)} className="cw-pill"
                style={{ border: '1px solid ' + (onlyToReply === v ? 'var(--blue)' : 'var(--line)'), background: onlyToReply === v ? 'rgba(63,169,232,0.15)' : 'transparent', color: onlyToReply === v ? 'var(--blue)' : 'var(--muted)', cursor: 'pointer' }}>{l}</button>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {shown.map(item => {
            const cl = clients.find(c => c.id === item.client_id)
            if (item.raw) return <CheckinFeedCard key={item.id} c={item.raw} client={cl} me={inboxId} touch={agoText(lastMessageMap[item.client_id] ? daysBetween(localDateStr(new Date(lastMessageMap[item.client_id])), todayStr) : null)} onChanged={() => load('checkins')} />
            return (
            <div key={item.id} className="card" style={{ padding: 0, overflow: 'hidden' }} data-feed={item.title}>
              <div style={{ padding: '18px 20px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <Avatar url={cl?.avatar_url} name={item.name} size={46} ring="2px solid var(--orange)" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Link to={`/coach/day/${item.client_id}`} style={{ fontSize: 18, fontWeight: 800, color: 'inherit', textDecoration: 'none' }}>{item.name}</Link>
                    <div className="muted" style={{ fontSize: 14 }}>{item.title} · {new Date(item.date + (String(item.date).length === 10 ? 'T00:00:00' : '')).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</div>
                  </div>
                </div>
                {item.body && <p className="muted" style={{ fontSize: 14, marginTop: 12 }}>{item.body}</p>}
                {item.workout && <WorkoutStats w={item.workout} clientId={item.client_id} />}
                {item.checkin && <CheckinBody c={item.checkin} />}
              </div>
              <div style={{ borderTop: '1px solid var(--line)', background: 'rgba(255,255,255,.02)', padding: '14px 20px' }}>
                <div style={{ fontSize: 14, fontWeight: 600, borderBottom: '2px solid var(--orange)', display: 'inline-block', paddingBottom: 4, marginBottom: 10 }}>Comments</div>
                {threads !== undefined && (
                  <SessionThread key={item.id + (threads ? 'on' : 'off')} me={inboxId} clientId={item.client_id} recipientId={item.client_id}
                    kind={item.kind} refDate={item.refDate} title={item.kind === 'workout' ? item.title : 'Daily log'} clientName={item.name}
                    initial={threads === null ? null : threads[`${item.client_id}|${item.kind}|${item.refDate}`] || []} />
                )}
              </div>
            </div>
            )
          })}
          {shown.length === 0 && (feedTab === 'checkins' && onlyToReply && feed.length > 0
            ? <p className="rx-empty" style={{ color: 'var(--green)', fontWeight: 700 }}>✓ Every check-in has a reply.</p>
            : <p className="rx-empty muted">No recent activity</p>)}
        </div>
      </section>
      </div>
    </div>
  )
}

// Loaded only when a row is opened; the same numbers as the client's own page.
function RowCompliance({ clientId, onDay }) {
  const { o, err, retry } = useClientOverview(clientId)
  if (err && !o) return <p className="muted" role="status" style={{ fontSize: 13.5 }}>Couldn’t load their stats. <button type="button" className="cs-link" onClick={retry}>Try again</button></p>
  if (!o) return <p className="muted" style={{ fontSize: 13.5 }}>Loading…</p>
  return (
    <>
      <div className="cs-sum" style={{ cursor: 'default' }}>
        <span>{o.last7.of ? <><b>{o.last7.hit} of last {o.last7.of}</b> workouts hit</> : 'No workouts due yet'}</span>
        {o.contact && <span><b>Last touchpoint:</b> {o.contact}</span>}
      </div>
      <CompliancePanel o={o} onDay={onDay} />
    </>
  )
}

// Weekly Check-Ins card body: bars like CoachRx's "Sleep Quality This Week 5/5", then Q&A
function CheckinBody({ c }) {
  return (
    <div style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
      {c.facts.length > 0 && <div className="muted" style={{ fontSize: 13.5 }}>{c.facts.join(' · ')}</div>}
      {c.bars.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px 18px' }}>
          {c.bars.map(b => (
            <div key={b.label} data-bar={b.label}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, marginBottom: 5 }}>
                <span>{b.label}</span><span className="muted">{b.value}{b.max === 100 ? '%' : '/' + b.max}</span>
              </div>
              <div style={{ height: 7, borderRadius: 4, background: 'var(--steel)', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${Math.min(100, (b.value / b.max) * 100)}%`, background: b.value / b.max >= 0.6 ? 'var(--green)' : b.value / b.max >= 0.4 ? '#E0B23E' : 'var(--red)', borderRadius: 4 }} />
              </div>
            </div>
          ))}
        </div>
      )}
      {c.qa.map((q, i) => (
        <div key={i}>
          <strong style={{ display: 'block', fontSize: 15 }}>{q.label}</strong>
          <p className="muted" style={{ fontSize: 14, marginTop: 3, whiteSpace: 'pre-wrap' }}>{q.value}</p>
        </div>
      ))}
    </div>
  )
}

// Scheduled workouts missed in a row, per client (Update 204). Loaded after the
// rest of Needs Attention so the page doesn't wait on every client's program.
// Uses the same schedule the client sees (moves and rest days included), only
// on running programs, counted from each client's compliance start.
// Update 217: the same schedule also gives the streak and exercise % shown when
// a client is opened, with the same maths as the Clients table, so a rest day
// never counts against anyone.
// -> { runs: { id: n }, stats: { id: { streak, pct14, pct30 } } }
export const missedRuns = async (clients, assigns) => (await scheduleStats(clients, assigns)).runs
export async function scheduleStats(clients, assigns) {
  const today = localDateStr()
  const active = clients.filter(c => !onPause(c, assigns) && assigns.some(a => a.client_id === c.id && a.week_mode !== 'paused'))
  if (!active.length) return { runs: {}, stats: {} }
  const ids = active.map(c => c.id)
  const since = addDays(today, -60)
  const [{ data: logs }, { data: moves }, schedules, events] = await Promise.all([
    fetchAll(() => supabase.from('workout_logs').select('client_id, logged_date, logged_at, session_track').in('client_id', ids).gte('logged_at', since + 'T00:00:00').order('logged_at').order('id')),
    supabase.from('session_moves').select('*').in('client_id', ids),
    Promise.all(active.map(c => loadProgramSchedule(supabase, c.id).catch(() => null))),
    loadEventsBetween(supabase, ids, since, today),
  ])
  const runs = {}, stats = {}
  const dates60 = dateRange(today, 60)
  active.forEach((c, i) => {
    const sched = schedules[i]
    if (!sched) return
    const mv = (moves || []).filter(m => m.client_id === c.id)
    const logged = new Set((logs || []).filter(l => l.client_id === c.id && l.session_track !== 'lifestyle').map(logDate).filter(Boolean))
    const evs = events.filter(e => e.client_id === c.id)
    const counts = {}
    for (const d of dates60) counts[d] = sessionsOnDate(d, sched, mv).filter(s => (s.track || 'exercise') !== 'lifestyle').length
    // show days and travel days don't count as missed (Update 216)
    const unexcused = Object.fromEntries(dates60.map(d => [d, excusedOn(evs, d) ? 0 : counts[d]]))
    const cs = complianceStart(c)
    runs[c.id] = missedInARow(unexcused, logged, today, cs)
    stats[c.id] = { streak: sessionStreak(dates60, today, counts, logged, cs), pct7: compliancePct(counts, logged, today, 7, cs), pct14: compliancePct(counts, logged, today, 14, cs), pct30: compliancePct(counts, logged, today, 30, cs) }
  })
  return { runs, stats }
}
