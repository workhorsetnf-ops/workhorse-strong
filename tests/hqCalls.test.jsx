// Update 224: calls booked in Workhorse HQ show up here
import { describe, it, expect } from 'vitest'
import handler, { syncCalls } from '../api/hq-calls.js'
import { bookingLink, buildAgenda, dueReminders } from '../src/lib/agenda.js'
import { makeSb, res } from './helpers/fakeSupabase.js'

const ID = '11111111-2222-3333-4444-555555555555'
const call = (o = {}) => ({ id: ID, emails: ['jo@a.com'], title: 'Coaching Call', start: '2027-01-05T18:00:00Z', end: '2027-01-05T18:30:00Z', status: 'booked', join_url: 'https://meet.google.com/abc', manage_url: 'https://workhorse-hq.vercel.app/book?m=x', ...o })
const db = () => makeSb({ profiles: [{ id: 'c1', email: 'jo@a.com', role: 'client' }, { id: 'c2', email: 'al@a.com', role: 'client' }, { id: 'me', email: 'coach@a.com', role: 'coach' }], bookings: [] })

describe('HQ calls', () => {
  it('saves a call once, however often it is sent', async () => {
    const sb = db()
    expect((await syncCalls(sb, [call()])).saved).toBe(1)
    expect((await syncCalls(sb, [call()])).unchanged).toBe(1)
    expect(sb.db.bookings).toHaveLength(1)
    expect(sb.db.bookings[0]).toMatchObject({ client_id: 'c1', status: 'booked', video_url: 'https://meet.google.com/abc', hq_title: 'Coaching Call' })
  })
  it('follows a reschedule and a cancellation', async () => {
    const sb = db(); await syncCalls(sb, [call()])
    await syncCalls(sb, [call({ start: '2027-01-06T18:00:00Z', end: '2027-01-06T18:30:00Z' })])
    expect(sb.db.bookings[0].starts_at).toBe('2027-01-06T18:00:00.000Z')
    expect((await syncCalls(sb, [call({ status: 'cancelled' })])).cancelled).toBe(1)
    expect(sb.db.bookings[0].status).toBe('cancelled')
  })
  it('leads, coaches and unknown cancellations are skipped', async () => {
    const sb = db()
    expect((await syncCalls(sb, [call({ emails: ['lead@x.com'] })])).skipped).toBe(1)
    expect((await syncCalls(sb, [call({ emails: ['coach@a.com'] })])).skipped).toBe(1)
    expect((await syncCalls(sb, [call({ status: 'cancelled' })])).skipped).toBe(1)
    expect(sb.db.bookings).toHaveLength(0)
  })
  it("matches a client's other email, and moves the call if HQ fixes who it's for", async () => {
    const sb = db(); await syncCalls(sb, [call({ emails: ['Pay@b.com', ' JO@a.com'] })])
    expect(sb.db.bookings[0].client_id).toBe('c1')
    await syncCalls(sb, [call({ emails: ['al@a.com'] })]); expect(sb.db.bookings[0].client_id).toBe('c2')
    await syncCalls(sb, [call({ emails: ['nobody@a.com'] })]); expect(sb.db.bookings[0].status).toBe('cancelled')
  })
  it('a call marked Done stays Done; only https links are kept', async () => {
    const sb = db(); await syncCalls(sb, [call({ join_url: 'javascript:alert(1)' })])
    expect(sb.db.bookings[0].video_url).toBe('')
    sb.db.bookings[0].status = 'completed'; await syncCalls(sb, [call()])
    expect(sb.db.bookings[0].status).toBe('completed')
  })
  it('needs the secret', async () => {
    process.env.HQ_SHARED_SECRET = 'x'.repeat(32)
    const r = res(); await handler({ method: 'POST', headers: { 'x-hq-secret': 'nope' }, body: {} }, r); expect(r.code).toBe(401)
  })
  it('shows its HQ name on Today and in reminders', () => {
    const b = { id: 'b', client_id: 'c1', status: 'booked', starts_at: '2027-01-05T18:00:00Z', ends_at: '2027-01-05T18:30:00Z', hq_title: 'Coaching Call', video_url: 'https://meet.google.com/abc', call_types: null }
    expect(buildAgenda({ bookings: [b], today: '2027-01-05', tz: 'America/New_York' }).timed[0].title).toBe('Coaching Call')
    const m = dueReminders({ now: new Date('2027-01-05T17:50:00Z'), tz: 'America/New_York', today: '2027-01-05', bookings: [b] })
    expect(m[0].title).toContain('coaching call'); expect(m[0].url).toBe('https://meet.google.com/abc')
  })
  it('fills in their details on the HQ page only', () => {
    const p = { full_name: 'Jo Smith', email: 'jo+x@a.com' }
    expect(new URL(bookingLink('https://workhorse-hq.vercel.app/book/coaching-call', p)).searchParams.get('email')).toBe('jo+x@a.com')
    expect(bookingLink('https://calendly.com/me', p)).toBe('https://calendly.com/me')
    expect(bookingLink('not a url', p)).toBe('not a url')
  })
})
