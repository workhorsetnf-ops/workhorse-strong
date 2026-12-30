// Coach-only: permanently delete a client account and everything attached to it
// (profile, logs, check-ins, messages... all cascade from the account).
// A group member's Stripe subscription is cancelled first (Update 247), so a
// deleted account can never keep getting charged.
//   POST { id, confirm }   confirm must match the client's name (or email if unnamed)
import { admin, userFromReq } from './_push.js'
import { stripe } from './_stripe.js'

const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  try {
    const sb = admin()
    return await runDeleteClient(sb, await userFromReq(sb, req), req.body || {}, res)
  } catch (e) { res.status(500).json({ error: e.message }) }
}

// true if a live subscription was cancelled, false if there was nothing to cancel
async function cancelSubscription(id, fetchFn) {
  let sub
  try { sub = await stripe(`subscriptions/${id}`, { method: 'GET', fetchFn }) }
  catch (e) { if (/no such subscription/i.test(e.message)) return false; throw e }
  if (['canceled', 'incomplete_expired'].includes(sub.status)) return false
  await stripe(`subscriptions/${id}`, { method: 'DELETE', fetchFn })
  return true
}

export async function runDeleteClient(sb, me, body, res, { fetchFn } = {}) {
  try {
    if (!me || me.role !== 'coach') return res.status(403).json({ error: 'Coach only.' })
    const { id, confirm } = body
    if (!id || id === me.id) return res.status(400).json({ error: 'You can’t delete this account.' })
    const { data: target } = await sb.from('profiles').select('id, role, full_name, email, plan, stripe_subscription_id').eq('id', id).maybeSingle()
    if (!target) return res.status(404).json({ error: 'Client not found. They may already be deleted.' })
    if (target.role !== 'client') return res.status(403).json({ error: 'Only client accounts can be deleted here.' })
    const expected = norm(target.full_name) || norm(target.email)
    if (!expected || norm(confirm) !== expected) return res.status(400).json({ error: 'The name you typed doesn’t match, so nothing was deleted.' })

    let subscriptionCancelled = false
    if (target.plan === 'group' && target.stripe_subscription_id) {
      try { subscriptionCancelled = await cancelSubscription(target.stripe_subscription_id, fetchFn) }
      catch (e) { return res.status(502).json({ error: `Couldn’t cancel their Stripe subscription, so nothing was deleted: ${e.message}` }) }
    }

    // tidy their photo files (the rows go with the account)
    try {
      const { data: files } = await sb.storage.from('avatars').list(id)
      if (files?.length) await sb.storage.from('avatars').remove(files.map(f => `${id}/${f.name}`))
    } catch { /* storage cleanup is best-effort */ }

    const { error } = await sb.auth.admin.deleteUser(id)
    if (error) return res.status(500).json({ error: 'Could not delete: ' + error.message })
    await sb.from('profiles').delete().eq('id', id)   // no-op when the cascade already removed it
    res.json({ ok: true, subscriptionCancelled })
  } catch (e) { res.status(500).json({ error: e.message }) }
}
