// Client app colors (Update 249). A client picks one accent color, plus Night
// (the original black) or Day (light), and their side of the app follows. The
// green "done" and red "missed" marks stay green and red in all of them.
// Red isn't offered as an accent because it would look the same as "missed".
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
  { id: 'silver', name: 'Silver', accent: '#C9CED6', hot: '#E6E9EE', day: '#A7AFBB' },
]
export const DEFAULT_THEME = 'orange'
export const themeOf = id => THEMES.find(t => t.id === id) || THEMES[0]
export const modeOf = m => (m === 'day' ? 'day' : 'night')

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
const mix = (hex, other, keep) => { const o = rgb(other); return '#' + rgb(hex).map((v, i) => Math.round(v * keep + o[i] * (1 - keep)).toString(16).padStart(2, '0')).join('') }
const darken = (hex, keep) => mix(hex, '#000000', keep)
const lum = hex => rgb(hex).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }

// Day: same names as the stylesheet, so --white is "the text color" and
// --black is "the page", whatever they look like.
const DAY = {
  '--black': '#F4F2EE', '--coal': '#FFFFFF', '--steel': '#ECE9E3', '--line': '#D3CEC4',
  '--white': '#17140F', '--muted': '#5F594F',
  '--green': '#26803F', '--red': '#C93636', '--alert': '#C22F2F', '--blue': '#1B75B5',
  '--purple': '#6A52D9', '--teal': '#1B7F6D', '--pink': '#B93A86', '--gold': '#856200',
  '--conditioning': '#2776AC', '--lifestyle': '#2B7566', '--ring': '#A09A8F',
  '--wash-rgb': '0 0 0', '--card-shadow': '0 3px 12px rgba(40,30,15,0.10)', '--cover': 'rgba(244,242,238,0.98)', '--nav-shadow': '0 -3px 12px rgba(40,30,15,0.08)', '--vivid': '58%',
}

// Everything index.css calls the accent family, for one color in one mode.
// Orange at night returns nothing: the stylesheet's own values are the original
// look, untouched.
export function themeVars(id, mode) {
  const t = themeOf(id), day = modeOf(mode) === 'day'
  if (t.id === DEFAULT_THEME && !day) return {}
  const accent = (day && t.day) || t.accent
  let text = t.hot   // the accent as text and icons
  if (day) for (let k = 1; k > 0.2 && contrast(text = darken(accent, k), DAY['--steel']) < 4.7; k -= 0.02);
  return {
    ...(day ? DAY : {}),
    '--orange': accent,
    '--orange-hot': text,
    '--accent-rgb': rgb(accent).join(' '),
    '--accent-hot-rgb': rgb(t.hot).join(' '),
    '--accent-deep': darken(accent, 0.88),
    '--btn-top': t.hot,
    // bubbles carry the normal text color: white at night, near-black by day
    '--bubble-from': day ? mix(accent, '#FFFFFF', 0.38) : darken(accent, 0.52),
    '--bubble-to': day ? mix(accent, '#FFFFFF', 0.46) : darken(accent, 0.42),
    '--shell-glow': day ? mix(accent, DAY['--black'], 0.38) : darken(accent, 0.29),
    '--rx-block': day ? mix(accent, '#FFFFFF', 0.13) : darken(accent, 0.24),
    '--bar': (day ? DAY['--black'] : darken(accent, 0.09)) + 'F2',   // F2: 95% solid
  }
}

const ALL_VARS = Object.keys(themeVars('orange', 'day'))
export function applyTheme(id, mode, root = document.documentElement) {
  const vars = themeVars(id, mode)
  for (const k of ALL_VARS) { if (vars[k]) root.style.setProperty(k, vars[k]); else root.style.removeProperty(k) }
  // the phone's status bar strip
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', vars['--black'] || '#000000')
}
