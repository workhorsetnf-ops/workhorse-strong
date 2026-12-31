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
import { THEMES, applyTheme, themeOf, themeVars } from '../src/lib/themes'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const root = document.documentElement
const accent = () => root.style.getPropertyValue('--orange')
async function mount() {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><ClientColors /></MemoryRouter>) })
  return el
}
const tap = (el, name) => act(async () => { [...el.querySelectorAll('[role=radio]')].find(b => b.textContent === name).click() })
const checked = el => el.querySelector('[aria-checked="true"]').textContent
beforeEach(() => { document.body.innerHTML = ''; rpc.mockReset(); rpc.mockResolvedValue({ error: null }); auth.refreshProfile.mockClear(); auth.profile = { id: 'me' }; applyTheme(null) })

const lum = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }

test('every color stays readable', () => {
  for (const t of THEMES) {
    expect(contrast(t.accent, '#140A02'), t.id + ' button text').toBeGreaterThan(4.5)
    expect(contrast(t.hot, '#232323'), t.id + ' accent text on a card').toBeGreaterThan(4.5)
    if (t.id === 'orange') continue
    const v = themeVars(t.id)
    expect(contrast(v['--accent-deep'], '#140A02'), t.id).toBeGreaterThan(4.5)
    expect(contrast(v['--bubble-from'], '#FFFFFF'), t.id + ' chat bubble').toBeGreaterThan(4.5)
    expect(contrast(v['--shell-glow'], '#FFFFFF'), t.id).toBeGreaterThan(4.5)
  }
})

test('orange, unset and unknown all mean the original look', () => {
  applyTheme('blue'); expect(accent()).toBe('#3B9EFF')
  for (const id of ['orange', null, undefined, 'nope']) { applyTheme('blue'); applyTheme(id); expect(root.getAttribute('style') || '').toBe('') }
  expect(themeOf('nope').id).toBe('orange')
})

test('the database accepts exactly the colors the app offers', () => {
  for (const f of ['migration_update249_client_theme.sql', 'src/lib/schema.sql']) {
    const list = readFileSync(f, 'utf8').match(/p_theme = any \(array\[([^\]]+)\]/)[1].match(/[a-z]+/g)
    expect(list).toEqual(THEMES.map(t => t.id))
  }
})

test('every variable a theme sets exists in the stylesheet', () => {
  const css = readFileSync('src/index.css', 'utf8')
  for (const k of Object.keys(themeVars('blue'))) expect(css).toMatch(new RegExp(`^  ${k}:`, 'm'))
})

test('tapping a color changes the app and saves it', async () => {
  const el = await mount()
  expect(checked(el)).toBe('Workhorse Orange')
  await tap(el, 'Purple')
  expect(accent()).toBe('#A78BFA')
  expect(rpc).toHaveBeenCalledWith('set_my_theme', { p_theme: 'purple' })
  expect(auth.refreshProfile).toHaveBeenCalled()
  expect(checked(el)).toBe('Purple')
  expect(el.textContent).toContain('Saved')
})

test('a failed save goes back to the color they had, and says so', async () => {
  auth.profile = { id: 'me', theme: 'blue' }; applyTheme('blue')
  rpc.mockResolvedValue({ error: { message: 'Failed to fetch' } })
  const el = await mount()
  await tap(el, 'Pink')
  expect(accent()).toBe('#3B9EFF'); expect(checked(el)).toBe('Blue')
  expect(el.textContent).toContain('Couldn’t save')
})
