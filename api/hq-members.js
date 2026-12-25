// Workhorse HQ asks who's on the $50/month Uprising membership and who has
// cancelled, so a cancelled member stops showing as a payment due there (Update 229).
//   POST {}  with header  x-hq-secret: <HQ_SHARED_SECRET>   (same secret as /api/hq-onboard)
//   → { ok, members: [{ email, name, status, cancelling, ends_at, status_at }] }
// Workhorse 90 is left out: it's a fixed 90 days, not a monthly subscription.
import { admin } from './_push.js'
import { secretOk } from './hq-onboard.js'

export async function monthlyMembers(sb) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('profiles')
      .select('id, email, full_name, group_status, group_status_at, group_tier, group_period_end, group_cancel_at_period_end')
      .eq('plan', 'group').order('id').range(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...(data || []))
    if ((data || []).length < 1000) break
  }
  return out
    .filter(p => p.group_tier !== 'w90' && ['active', 'past_due', 'canceled'].includes(p.group_status))
    .map(p => ({
      email: String(p.email || '').trim().toLowerCase(), name: p.full_name || '', status: p.group_status,
      cancelling: p.group_status !== 'canceled' && !!p.group_cancel_at_period_end,
      ends_at: p.group_period_end || null, status_at: p.group_status_at || null,
    }))
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  if (!secretOk(req.headers['x-hq-secret'], String(process.env.HQ_SHARED_SECRET || '').trim())) return res.status(401).json({ error: 'Not allowed' })
  try { res.status(200).json({ ok: true, members: await monthlyMembers(admin()) }) }
  catch (e) { res.status(500).json({ error: e.message }) }
}
