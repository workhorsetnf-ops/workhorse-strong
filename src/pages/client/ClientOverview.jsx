// Screens that came off Home in Update 221, nothing dropped:
//   /app/overview (Progress → My week): to-do list, readiness, stat tiles, weight progress
//   /app/my-plan  (Profile → My plan):  macro breakdown, weekly split, profile details
import { Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import ClientDashboard from './ClientDashboard'
import ProgressTabs from './ProgressTabs'
import ReadinessCard from './ReadinessCard'

export default function ClientOverview() {
  const { profile } = useAuth()
  if (!profile) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <ProgressTabs />
      <h1 style={{ fontSize: 28 }}>My week</h1>
      {/* clients on an adherence tier rate recovery in the quick check-in instead */}
      {!profile.adherence_tier && <ReadinessCard profile={profile} />}
      <ClientDashboard profile={profile} show={['todo', 'tiles', 'progress']} />
    </div>
  )
}

export function ClientMyPlan() {
  const { profile } = useAuth()
  if (!profile) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <Link to="/app/profile" className="muted" style={{ fontSize: 14 }}>‹ Profile</Link>
      <h1 style={{ fontSize: 28 }}>My plan</h1>
      <ClientDashboard profile={profile} show={['macros', 'split', 'profile']} />
    </div>
  )
}
