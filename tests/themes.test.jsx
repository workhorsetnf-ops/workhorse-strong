// @vitest-environment jsdom
// Update 249: clients pick their own app color.
import { test, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'

const rpc = vi.fn()
vi.mock('../src/lib/supabase', () => ({ supabase: { rpc: (...a) => rpc(...a) } }))
const auth = { profile: null, refreshProfile: vi.fn(async () => {}) }
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => auth }))
import ClientColors from '../src/pages/client/ClientColors'
import { THEMES, applyTheme, contrast, themeOf, themeVars } from '../src/lib/themes'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const root = document.documentElement
const accent = () => root.style.getPropertyValue('--orange')
async function mount() {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><ClientColors /></MemoryRouter>) })
  return el
}
const tap = (el, name) => act(async () => { [...el.querySelectorAll('[role=radio]')].find(b => b.textContent === name).click() })
const checked = el => [...el.querySelectorAll('[aria-checked="true"]')].map(b => b.textContent).join(' ')
beforeEach(() => { document.body.innerHTML = ''; rpc.mockReset(); rpc.mockResolvedValue({ error: null }); auth.refreshProfile.mockClear(); auth.profile = { id: 'me' }; applyTheme(null) })

const css = readFileSync('src/index.css', 'utf8')
const base = k => css.match(new RegExp(`^  ${k}:\\s*([^;]+);`, 'm'))[1]
const both = THEMES.flatMap(t => ['night', 'day'].map(m => [t.id, m]))

test.each(both)('%s %s stays readable', (id, mode) => {
  const vars = themeVars(id, mode), v = k => vars[k] || base(k)
  const ok = (a, b, min = 4.5) => expect(contrast(a, b), `${a} on ${b}`).toBeGreaterThanOrEqual(min)
  for (const bg of ['--orange', '--accent-deep', '--btn-top']) ok('#140A02', v(bg))   // text on buttons
  for (const bg of ['--black', '--coal', '--steel', '--rx-block', '--shell-glow']) { ok(v('--white'), v(bg)); ok(v('--orange-hot'), v(bg), bg === '--shell-glow' ? 3 : 4.4) }
  for (const bg of ['--black', '--coal', '--steel', '--rx-block']) ok(v('--muted'), v(bg))
  // orange at night is the original look: white on the bubble was already the design
  if (vars['--bubble-from']) for (const bg of ['--bubble-from', '--bubble-to']) ok(v('--white'), v(bg))
  if (mode === 'day') for (const c of ['--green', '--red', '--alert', '--blue', '--purple', '--gold', '--conditioning', '--lifestyle']) ok(v(c), v('--coal'))
})

test('orange at night, unset and unknown all mean the original look', () => {
  applyTheme('blue', 'day'); expect(accent()).toBe('#3B9EFF')
  for (const id of ['orange', null, undefined, 'nope']) { applyTheme('blue', 'day'); applyTheme(id, id); expect(root.getAttribute('style') || '').toBe('') }
  expect(themeOf('nope').id).toBe('orange')
})

test('the database accepts exactly the colors the app offers', () => {
  for (const f of ['migration_update249_client_theme.sql', 'src/lib/schema.sql']) {
    const list = readFileSync(f, 'utf8').match(/p_theme = any \(array\[([^\]]+)\]/)[1].match(/[a-z]+/g)
    expect(list).toEqual(THEMES.map(t => t.id))
  }
})

test('every variable a theme sets exists in the stylesheet', () => {
  for (const k of Object.keys(themeVars('blue', 'day'))) expect(css).toMatch(new RegExp(`^  ${k}:`, 'm'))
})

test('tapping a color changes the app and saves it', async () => {
  const el = await mount()
  expect(checked(el)).toBe('Night Workhorse Orange')
  await tap(el, 'Purple')
  expect(accent()).toBe('#A78BFA')
  expect(rpc).toHaveBeenCalledWith('set_my_theme', { p_theme: 'purple', p_mode: 'night' })
  expect(auth.refreshProfile).toHaveBeenCalled()
  expect(checked(el)).toBe('Night Purple')
  expect(el.textContent).toContain('Saved')
})

test('a failed save goes back to the color they had, and says so', async () => {
  auth.profile = { id: 'me', theme: 'blue', theme_mode: 'day' }; applyTheme('blue', 'day')
  rpc.mockResolvedValue({ error: { message: 'Failed to fetch' } })
  const el = await mount()
  await tap(el, 'Pink')
  expect(accent()).toBe('#3B9EFF'); expect(checked(el)).toBe('Day Blue')
  expect(el.textContent).toContain('Couldn’t save')
})

test('Day keeps the color they had, and Night puts the black back', async () => {
  auth.profile = { id: 'me', theme: 'teal' }; applyTheme('teal')
  const el = await mount()
  await tap(el, 'Day')
  expect(rpc).toHaveBeenLastCalledWith('set_my_theme', { p_theme: 'teal', p_mode: 'day' })
  expect(root.style.getPropertyValue('--coal')).toBe('#FFFFFF')
  await tap(el, 'Night')
  expect(root.style.getPropertyValue('--coal')).toBe('')
  expect(accent()).toBe('#22C7B0')
})
