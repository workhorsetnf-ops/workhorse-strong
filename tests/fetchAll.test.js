import { test, expect } from 'vitest'
import { fetchAll } from '../src/lib/fetchAll.js'

// fake PostgREST: returns at most 1,000 rows per request, like Supabase
const fakeTable = rows => () => ({ range: async (a, b) => ({ data: rows.slice(a, Math.min(b, a + 999) + 1), error: null }) })

test('gets every row past the 1,000-row cap', async () => {
  const rows = Array.from({ length: 2345 }, (_, i) => ({ id: i }))
  const { data } = await fetchAll(fakeTable(rows))
  expect(data.length).toBe(2345)
  expect(data[2344].id).toBe(2344)
})
test('exactly 1,000 and empty both work', async () => {
  expect((await fetchAll(fakeTable(Array.from({ length: 1000 }, (_, i) => i)))).data.length).toBe(1000)
  expect((await fetchAll(fakeTable([]))).data).toEqual([])
})
test('an error comes back as an error', async () => {
  const r = await fetchAll(() => ({ range: async () => ({ data: null, error: { message: 'nope' } }) }))
  expect(r.error.message).toBe('nope')
})
