// Client app colors (Update 249). A client picks one accent color and their side
// of the app uses it everywhere the orange would be. Black, white, the green
// "done" and red "missed" marks never change, so nothing gets harder to read.
// Red isn't offered because it would look the same as "missed".
//
// Adding a color: add it here AND to the list in set_my_theme() (migration 249).
// tests/themes.test.jsx checks both lists match and that text stays readable.
export const THEMES = [
  { id: 'orange', name: 'Workhorse Orange', accent: '#FF5500', hot: '#FF7A33' },
  { id: 'gold', name: 'Gold', accent: '#F0B429', hot: '#FFD066' },
  { id: 'green', name: 'Green', accent: '#5BC24A', hot: '#86DB78' },
  { id: 'teal', name: 'Teal', accent: '#22C7B0', hot: '#5FE0CE' },
  { id: 'blue', name: 'Blue', accent: '#3B9EFF', hot: '#74BBFF' },
  { id: 'purple', name: 'Purple', accent: '#A78BFA', hot: '#C4B1FF' },
  { id: 'pink', name: 'Pink', accent: '#FF5CA8', hot: '#FF8FC4' },
  { id: 'silver', name: 'Silver', accent: '#C9CED6', hot: '#E6E9EE' },
]
export const DEFAULT_THEME = 'orange'
export const themeOf = id => THEMES.find(t => t.id === id) || THEMES[0]

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
const darken = (hex, keep) => '#' + rgb(hex).map(v => Math.round(v * keep).toString(16).padStart(2, '0')).join('')

// Everything index.css calls the accent family, for one color. Orange returns
// nothing: the stylesheet's own values are the original look, untouched.
export function themeVars(id) {
  const t = themeOf(id)
  if (t.id === DEFAULT_THEME) return {}
  return {
    '--orange': t.accent,
    '--orange-hot': t.hot,
    '--accent-rgb': rgb(t.accent).join(' '),
    '--accent-hot-rgb': rgb(t.hot).join(' '),
    '--accent-deep': darken(t.accent, 0.88),
    '--bubble-from': darken(t.accent, 0.52),   // dark enough for white text
    '--bubble-to': darken(t.accent, 0.42),
    '--shell-glow': darken(t.accent, 0.29),
  }
}

const ALL_VARS = Object.keys(themeVars('blue'))
export function applyTheme(id, root = document.documentElement) {
  const vars = themeVars(id)
  for (const k of ALL_VARS) { if (vars[k]) root.style.setProperty(k, vars[k]); else root.style.removeProperty(k) }
}
