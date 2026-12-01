// Client side of metric tests (Update 200): Profile -> Performance tests
import { useAuth } from '../../context/AuthContext'
import MetricTests from '../MetricTests'

export default function ClientTests() {
  const { profile } = useAuth()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <header>
        <div className="eyebrow">Progress</div>
        <h1 style={{ fontSize: 24, marginTop: 4 }}>Performance tests</h1>
        <p className="muted" style={{ fontSize: 14, marginTop: 6 }}>Tap a test to see how to run it and log your result. Retest every few weeks and watch the numbers move.</p>
      </header>
      {profile?.id ? <MetricTests clientId={profile.id} /> : <p className="muted">Loading…</p>}
    </div>
  )
}
