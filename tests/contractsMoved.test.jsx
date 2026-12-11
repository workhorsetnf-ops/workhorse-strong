// @vitest-environment jsdom
// Contracts moved to Workhorse HQ: this page points there and keeps the ones already sent from here.
import { test, expect, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'

let sb
vi.mock('../src/lib/supabase', () => ({ supabase: { from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) } } }))
vi.mock('./../src/pages/coach/OnboardingSettings', () => ({ default: () => <div>old onboarding settings</div> }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
import CoachContracts from '../src/pages/coach/CoachContracts'

test('points to HQ, no more templates or sending here, old contracts still listed', async () => {
  sb = makeSb({
    profiles: [{ id: 'c1', role: 'client', full_name: 'Brett Johnson', status: 'active' }],
    contracts: [{ id: 'k1', client_id: 'c1', title: 'Training agreement', status: 'signed', sent_at: '2026-05-01T00:00:00Z', signed_at: '2026-05-02T00:00:00Z', signature_name: 'Brett Johnson' }],
    contract_templates: [{ id: 't1', name: 'Old template', body: 'x' }],
  })
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><CoachContracts /></MemoryRouter>) })
  await act(async () => { await new Promise(r => setTimeout(r, 40)) })
  expect(el.textContent).toContain('Contracts have moved to Workhorse HQ')
  expect(el.querySelector('a[href="https://workhorse-hq.vercel.app/#contracts"]')).toBeTruthy()
  expect(el.textContent).not.toContain('Send a contract')
  expect(el.textContent).not.toContain('New template')
  expect(el.textContent).toContain('Brett Johnson')
  expect(el.textContent).toContain('Signed')
})
