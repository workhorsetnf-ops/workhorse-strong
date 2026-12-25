import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { EventBanner } from '../coach/PhasePlanner'
import { RemindersPrompt } from '../ReminderSettings'
import QuickCheckin from './QuickCheckin'
import DailyRx from './DailyRx'
import AnnouncementBanner from './AnnouncementBanner'
import NextCallCard from './NextCallCard'
import { OnboardingCard } from './Onboarding'
import GroupCallCard from './GroupCallCard'
import SetupChecklist from './SetupChecklist'
import WinsCard from './WinsCard'
import CoachCommentsCard from './CoachCommentsCard'
import ShowFuelCard from './ShowFuelCard'
import PhaseCard from './PhaseCard'

export default function ClientHome({ weekly = null }) {
  const [setupShown, setSetupShown] = useState(false)
  const { profile } = useAuth()
  const [milestonePrompt, setMilestonePrompt] = useState(null)
  const [testimonialText, setTestimonialText] = useState('')
  const [testimonialSent, setTestimonialSent] = useState(false)
  const [pendingForms, setPendingForms] = useState(0)
  const [pendingContracts, setPendingContracts] = useState(0)

  useEffect(() => {
    if (!profile) return
    supabase.from('standalone_form_assignments').select('id', { count: 'exact', head: true })
      .eq('client_id', profile.id).eq('status', 'pending')
      .then(({ count }) => setPendingForms(count || 0))
    checkMilestones()
  }, [profile])

  async function checkMilestones() {
    const [{ data: daily }, { data: checkins }, { data: shown }] = await Promise.all([
      supabase.from('daily_logs').select('weight, log_date').eq('client_id', profile.id).order('log_date'),
      supabase.from('checkins').select('id').eq('client_id', profile.id),
      supabase.from('milestone_prompts_shown').select('milestone_key').eq('client_id', profile.id),
    ])
    const shownKeys = new Set((shown || []).map(s => s.milestone_key))
    const weighed = (daily || []).filter(d => d.weight)
    let candidate = null
    if (weighed.length >= 2) {
      const change = Math.abs(weighed[weighed.length - 1].weight - weighed[0].weight)
      if (change >= 10 && !shownKeys.has('weight-10')) candidate = { key: 'weight-10', label: `${Math.round(change)} lbs of progress` }
    }
    const checkinCount = (checkins || []).length
    if (!candidate) {
      for (const n of [12, 8, 4]) {
        if (checkinCount >= n && !shownKeys.has(`checkins-${n}`)) { candidate = { key: `checkins-${n}`, label: `${n} check-ins strong` }; break }
      }
    }
    if (candidate) setMilestonePrompt(candidate)
  }

  async function dismissMilestone() {
    if (milestonePrompt) await supabase.from('milestone_prompts_shown').insert({ client_id: profile.id, milestone_key: milestonePrompt.key })
    setMilestonePrompt(null)
  }

  async function sendTestimonial() {
    if (!testimonialText.trim() || !milestonePrompt) return
    await supabase.from('testimonials').insert({ client_id: profile.id, body: testimonialText.trim(), milestone_label: milestonePrompt.label })
    await supabase.from('milestone_prompts_shown').insert({ client_id: profile.id, milestone_key: milestonePrompt.key })
    setTestimonialSent(true)
    setTimeout(() => { setMilestonePrompt(null); setTestimonialSent(false); setTestimonialText('') }, 1800)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <DailyRx profile={profile} weekly={weekly} />
      <QuickCheckin profile={profile} />

      {/* Below here only shows when something is waiting on them. The stat tiles,
          to-do list, macro table, split and profile moved to Progress → My week
          and Profile → My plan (Update 221). */}
      {profile?.event_date && <EventBanner name={profile.event_name} date={profile.event_date} compact />}
      <AnnouncementBanner profile={profile} />
      <CoachCommentsCard profile={profile} />
      <OnboardingCard profile={profile} />
      {profile?.plan !== 'group' && <NextCallCard profile={profile} />}
      <GroupCallCard profile={profile} />
      <PhaseCard profile={profile} compact />
      <ShowFuelCard profile={profile} />
      <SetupChecklist profile={profile} onVisible={setSetupShown} />
      <WinsCard profile={profile} />

      {milestonePrompt && (
        <div className="card glow-behind" style={{ textAlign: 'center' }}>
          {!testimonialSent ? (
            <>
              <div style={{ fontSize: 26, marginBottom: 4 }}>🎉</div>
              <strong style={{ fontSize: 15 }}>{milestonePrompt.label}!</strong>
              <p className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>Mind sharing a quick shoutout? It genuinely helps.</p>
              <textarea rows="2" placeholder="What's been working for you?" value={testimonialText} onChange={e => setTestimonialText(e.target.value)} style={{ marginTop: 8 }} />
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button className="btn" style={{ flex: 1 }} onClick={sendTestimonial} disabled={!testimonialText.trim()}>Share</button>
                <button className="btn-ghost" style={{ flex: 1 }} onClick={dismissMilestone}>Not now</button>
              </div>
            </>
          ) : <strong style={{ fontSize: 14, color: 'var(--green)' }}>Thank you! 🙌</strong>}
        </div>
      )}

      {(pendingContracts > 0 || pendingForms > 0) && (
        <div className="card" style={{ borderLeft: '3px solid var(--orange)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--orange-hot)' }}>
            Your coach sent you {[pendingContracts > 0 && `${pendingContracts === 1 ? 'an agreement' : pendingContracts + ' agreements'} to sign`, pendingForms > 0 && `${pendingForms === 1 ? 'a form' : pendingForms + ' forms'} to fill in`].filter(Boolean).join(' and ')}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {pendingContracts > 0 && <Link to="/app/contracts" className="btn" style={{ textDecoration: 'none', padding: '7px 14px', fontSize: 13 }}>Review &amp; sign</Link>}
            {pendingForms > 0 && <Link to="/app/intake-forms" className={pendingContracts > 0 ? 'btn-ghost' : 'btn'} style={{ textDecoration: 'none', padding: '7px 14px', fontSize: 13 }}>Open {pendingForms === 1 ? 'form' : 'forms'}</Link>}
          </div>
        </div>
      )}

      {/* the check-in reminder is now pinned to the top of every screen (CheckinNag, Update 158) */}

      {!setupShown && <RemindersPrompt />}
    </div>
  )
}
