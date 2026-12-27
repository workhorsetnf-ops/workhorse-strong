// Top of a client's page (Update 231): name, tags, and a compliance panel that
// folds away. Tapping a tag opens the part of the page it's about.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ChevronDown, MessageCircle, MoreVertical } from 'lucide-react'
import Avatar from '../Avatar'
import { CompliancePanel, StatusTag, useClientOverview } from './ClientCompliance'

const KEY = 'ws_client_stats'

export default function ClientStatusCard({ clientId, client, wide, refresh, onOpen, onDay }) {
  const { o, err, retry } = useClientOverview(clientId, refresh)
  const [menu, setMenu] = useState(false)
  const [open, setOpen] = useState(() => { try { const v = localStorage.getItem(KEY); return v ? v === '1' : wide } catch { return wide } })
  const toggle = () => { try { localStorage.setItem(KEY, open ? '0' : '1') } catch { /* private mode */ } setOpen(!open) }

  useEffect(() => {
    if (!menu) return
    const close = e => { if (e.key === 'Escape' || (e.type === 'mousedown' && !e.target.closest?.('.cs-more'))) setMenu(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [menu])

  return (
    <header className="cs" data-status-card>
      <div className="cs-top">
        <Link to="/coach/clients" aria-label="Back to clients" style={{ color: 'inherit', display: 'flex' }}><ArrowLeft size={22} /></Link>
        <span className="cs-av"><Avatar url={client?.avatar_url} name={client?.full_name} size={46} ring="2px solid var(--green)" /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1>{client?.full_name || client?.email || 'Client'}</h1>
          {client && <span className="muted" style={{ fontSize: 13 }}>{[client.phase && client.phase[0].toUpperCase() + client.phase.slice(1), client.goal].filter(Boolean).join(' · ')}</span>}
        </div>
        <button type="button" className="cs-icon" aria-label="Message" title="Message" onClick={() => onOpen('chat')}><MessageCircle size={22} /></button>
        <div className="cs-more">
          <button type="button" className="cs-icon" aria-label="More" aria-expanded={menu} onClick={() => setMenu(m => !m)}><MoreVertical size={22} /></button>
          {menu && (
            <div role="menu" className="cs-menu">
              <Link role="menuitem" to={`/coach/review/${clientId}`}>Weekly review</Link>
              <Link role="menuitem" to={`/coach/logs/${clientId}`}>All logs</Link>
              <a role="menuitem" href={`/coach/print/${clientId}`} target="_blank" rel="noreferrer">Print summary</a>
              <Link role="menuitem" to={`/coach/clients?edit=${clientId}`}>Edit client</Link>
            </div>
          )}
        </div>
      </div>

      {err && !o && <p className="muted" role="status" style={{ fontSize: 13.5 }}>Couldn’t load their stats. <button type="button" className="cs-link" onClick={retry}>Try again</button></p>}
      {o && <>
        {o.tags.length > 0 && (
          <div className="cs-tags">
            {o.tags.map(t => <StatusTag key={t.text} kind={t.kind} onClick={() => onOpen(t.goto)}>{t.text}</StatusTag>)}
          </div>
        )}
        <button type="button" className="cs-sum" aria-expanded={open} onClick={toggle}>
          <span>{o.last7.of ? <><b>{o.last7.hit} of last {o.last7.of}</b> workouts hit</> : 'No workouts due yet'}</span>
          {o.contact && <span><b>Last touchpoint:</b> {o.contact}</span>}
          <ChevronDown size={18} aria-label={open ? 'Hide compliance' : 'Show compliance'} style={{ marginLeft: 'auto', flexShrink: 0, transform: open ? 'rotate(180deg)' : 'none' }} />
        </button>
        {open && (
          <CompliancePanel o={o} onDay={onDay} />
        )}
      </>}
    </header>
  )
}
