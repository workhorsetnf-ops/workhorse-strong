// Workhorse HQ asks for app access here, once a new client has paid and signed their agreement in HQ.
//   POST { email, name }  with header  x-hq-secret: <HQ_SHARED_SECRET>
//   → { ok, created: true,  link }   new account + a one-time "set your password" link (good for 14 days)
//   → { ok, created: false, link }   they already have an account: just the app link, nothing changed
// Only HQ knows the secret (same value in both apps' Vercel settings as HQ_SHARED_SECRET / STRONG_SHARED_SECRET).
// The contract was signed in HQ, so no contract or Kit emails are started here, and HQ sends the email itself.
import crypto from 'node:crypto'
import { admin } from './_push.js'
import { createClientAccount } from './_accounts.js'
import { issueSetupLink, appBase } from './_onboard.js'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function secretOk(given, want) {
  const a = Buffer.from(String(given || '')), b = Buffer.from(String(want || ''))
  return b.length >= 24 && a.length === b.length && crypto.timingSafeEqual(a, b)
}

export async function grantAccess(sb, { email, name }, deps = {}) {
  const mail = String(email || '').trim().toLowerCase()
  if (!EMAIL.test(mail)) return { status: 400, body: { error: 'A valid email is needed' } }
  const { data: existing } = await sb.from('profiles').select('id').eq('email', mail).limit(1).maybeSingle()
  if (existing) return { status: 200, body: { ok: true, created: false, link: `${appBase()}/app` } }
  const fullName = String(name || '').trim().slice(0, 120) || mail.split('@')[0]
  const r = await (deps.createAccount || createClientAccount)(sb, { name: fullName, mail, password: crypto.randomBytes(18).toString('base64url') })
  if (r.error) return r.status === 409 ? { status: 200, body: { ok: true, created: false, link: `${appBase()}/app` } } : { status: 400, body: { error: r.error } }
  await sb.from('profiles').update({ status: 'active', onboarding_source: 'hq' }).eq('id', r.user.id)
  const link = await (deps.issueSetupLink || issueSetupLink)(sb, r.user.id, deps.now)
  return { status: 200, body: { ok: true, created: true, link } }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  if (!secretOk(req.headers['x-hq-secret'], String(process.env.HQ_SHARED_SECRET || '').trim())) return res.status(401).json({ error: 'Not allowed' })
  try {
    const r = await grantAccess(admin(), req.body || {})
    res.status(r.status).json(r.body)
  } catch (e) { res.status(500).json({ error: e.message }) }
}
