// Update 210: /api/auto-messages runs for the cron (CRON_SECRET) or the coach
// (Send now) — nobody else.
import { test, expect, vi, beforeEach } from 'vitest'
let who = null
vi.mock('../api/_push.js', () => ({
  admin: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 1, enabled: false } }) }), order: async () => ({ data: [] }) }) }) }),
  userFromReq: async () => who, sendToUsers: async () => ({ sent: 0 }), prefsFor: async () => ({}), localDateIn: () => '2026-12-04',
}))
vi.mock('../src/lib/autoMessages.js', () => ({ planToday: async () => ({ settings: { enabled: false }, coachId: 'c', plans: [] }) }))
import handler from '../api/auto-messages.js'

const call = async auth => {
  let code = 200, body
  const res = { status: c => { code = c; return res }, json: b => { body = b; return res } }
  await handler({ headers: auth ? { authorization: auth } : {} }, res)
  return { code, body }
}
beforeEach(() => { process.env.CRON_SECRET = 'shh'; who = null })

test('cron secret runs it', async () => { expect((await call('Bearer shh')).body.skipped).toBe('turned off') })
test('the coach can run it', async () => { who = { role: 'coach' }; expect((await call('Bearer user-token')).code).toBe(200) })
test('a client or nobody cannot', async () => {
  who = { role: 'client' }; expect((await call('Bearer user-token')).code).toBe(401)
  who = null; expect((await call()).code).toBe(401)
})
