// Update 214: Workhorse HQ creates app access after a new client signs their agreement in HQ.
import { describe, it, expect } from 'vitest'
import { secretOk, grantAccess } from '../api/hq-onboard.js'

function fakeSb(profiles = []) {
  const updates = []
  return {
    updates,
    from: () => ({
      select: () => ({ eq: (_, v) => ({ limit: () => ({ maybeSingle: async () => ({ data: profiles.find(p => p.email === v) || null }) }) }) }),
      update: patch => ({ eq: async (_, id) => { updates.push({ id, ...patch }); return {} } }),
    }),
  }
}

describe('HQ → app access', () => {
  const SECRET = 'x'.repeat(32)
  it('only the right secret gets in, and short secrets are never accepted', () => {
    expect(secretOk(SECRET, SECRET)).toBe(true)
    expect(secretOk('y'.repeat(32), SECRET)).toBe(false)
    expect(secretOk('', SECRET)).toBe(false)
    expect(secretOk('short', 'short')).toBe(false)
    expect(secretOk(undefined, '')).toBe(false)
  })
  it('new client: account created, marked from HQ, one-time setup link returned', async () => {
    const sb = fakeSb(); const made = []
    const r = await grantAccess(sb, { email: ' Jo@A.com ', name: 'Jo Smith' }, {
      createAccount: async (_, a) => { made.push(a); return { user: { id: 'u1' } } },
      issueSetupLink: async (_, id) => `https://app/welcome/tok-${id}`,
    })
    expect(r.body).toEqual({ ok: true, created: true, link: 'https://app/welcome/tok-u1' })
    expect(made[0].mail).toBe('jo@a.com'); expect(made[0].name).toBe('Jo Smith'); expect(made[0].password.length).toBeGreaterThan(20)
    expect(sb.updates[0]).toMatchObject({ id: 'u1', status: 'active', onboarding_source: 'hq' })
    expect(sb.updates[0].onboarding_started_at).toBeUndefined()   // Strong's own Kit onboarding never starts
  })
  it('already has an account: nothing created or changed, just the app link', async () => {
    const sb = fakeSb([{ id: 'u9', email: 'jo@a.com' }]); let made = false
    const r = await grantAccess(sb, { email: 'jo@a.com', name: 'Jo' }, { createAccount: async () => { made = true } })
    expect(r.body.created).toBe(false); expect(r.body.link).toMatch(/\/app$/); expect(made).toBe(false); expect(sb.updates).toEqual([])
  })
  it('bad email refused', async () => {
    expect((await grantAccess(fakeSb(), { email: 'nope' })).status).toBe(400)
  })
})
