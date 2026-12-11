import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import OnboardingSettings from './OnboardingSettings'

function StatusBadge({ status }) {
  const map = {
    sent: { label: 'Awaiting signature', bg: 'rgba(255,85,0,0.15)', color: 'var(--orange-hot)' },
    signed: { label: 'Signed', bg: 'rgba(76,175,109,0.15)', color: 'var(--green)' },
    void: { label: 'Void', bg: 'var(--steel)', color: 'var(--muted)' },
  }
  const s = map[status] || map.sent
  return (
    <span style={{ fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.06em', padding: '3px 9px', borderRadius: 20, background: s.bg, color: s.color, whiteSpace: 'nowrap' }}>
      {s.label}
    </span>
  )
}

// Contracts now live in Workhorse HQ (Contracts page there): templates, sending, signing and the
// coaching agreement in onboarding. This page keeps the ones already sent from here, to view, print or void.
const HQ_URL = (import.meta.env.VITE_HQ_URL || 'https://workhorse-hq.vercel.app').replace(/\/$/, '')

export default function CoachContracts() {
  const [clients, setClients] = useState([])
  const [contracts, setContracts] = useState([])

  async function load() {
    const [{ data: c }, { data: k }] = await Promise.all([
      supabase.from('profiles').select('id, full_name, status').eq('role', 'client').order('full_name'),
      supabase.from('contracts').select('*').order('sent_at', { ascending: false }),
    ])
    setClients(c || []); setContracts(k || [])
  }
  useEffect(() => { load() }, [])

  async function voidContract(id) {
    if (!confirm('Void this contract? The client will no longer be able to sign it.')) return
    await supabase.from('contracts').update({ status: 'void' }).eq('id', id)
    load()
  }

  const clientsById = Object.fromEntries(clients.map(c => [c.id, c]))

  return (
    <div>
      <div className="eyebrow">Paperwork</div>
      <h1 style={{ fontSize: 28, margin: '6px 0 20px' }}>Contracts</h1>

      <div className="card" style={{ marginBottom: 20, borderColor: 'var(--orange-hot)' }}>
        <strong style={{ fontSize: 15 }}>Contracts have moved to Workhorse HQ</strong>
        <p className="muted" style={{ fontSize: 13.5, margin: '6px 0 12px', lineHeight: 1.5 }}>
          Write templates, send contracts and see who's signed on HQ's Contracts page. Clients sign from an emailed link, no app login needed,
          and new clients get the coaching agreement automatically after they pay. Contracts already sent from here are below.
        </p>
        <a className="btn" href={`${HQ_URL}/#contracts`} target="_blank" rel="noreferrer" style={{ textDecoration: 'none', display: 'inline-block' }}>Open Contracts in HQ</a>
      </div>

      <details style={{ marginBottom: 24 }}>
        <summary className="muted" style={{ cursor: 'pointer', fontSize: 13.5 }}>Old auto-onboarding (keep this switched off: HQ handles onboarding now)</summary>
        <div style={{ marginTop: 12 }}><OnboardingSettings /></div>
      </details>

      <h2 style={{ fontSize: 18, marginBottom: 12 }}>Sent from Workhorse Strong</h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {contracts.map(k => (
          <div className="card" key={k.id}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong style={{ fontSize: 14.5 }}>{clientsById[k.client_id]?.full_name || 'Client'}</strong>
                <span className="muted" style={{ fontSize: 13, marginLeft: 8 }}>{k.title}</span>
              </div>
              <StatusBadge status={k.status} />
            </div>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>
              Sent {new Date(k.sent_at).toLocaleDateString()}
              {k.status === 'signed' && k.signed_at && <> · Signed {new Date(k.signed_at).toLocaleDateString()} by {k.signature_name}</>}
            </div>
            {k.status === 'signed' && k.signature_image && (
              <div style={{ background: '#fff', borderRadius: 8, padding: '4px 10px', display: 'inline-block', marginTop: 8 }}>
                <img src={k.signature_image} alt={`${k.signature_name}'s signature`} style={{ display: 'block', maxHeight: 44, maxWidth: 180 }} />
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <Link to={`/coach/contracts/print/${k.id}`} target="_blank" className="btn-ghost" style={{ textDecoration: 'none' }}>View / Print</Link>
              {k.status === 'sent' && <button className="btn-ghost" style={{ color: 'var(--red)' }} onClick={() => voidContract(k.id)}>Void</button>}
            </div>
          </div>
        ))}
        {contracts.length === 0 && <div className="card muted">Nothing was sent from here.</div>}
      </div>
    </div>
  )
}
