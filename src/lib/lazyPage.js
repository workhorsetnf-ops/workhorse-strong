// Pages that load when they're first opened (Update 218). After an update the
// old file name is gone from the server, so a page that was open since before
// it would fail to load: reload once to pick up the new version.
import { createElement as h, lazy } from 'react'

const FLAG = 'ws-reloaded-for-page'
const flag = v => { try { return v === undefined ? sessionStorage.getItem(FLAG) : v ? sessionStorage.setItem(FLAG, '1') : sessionStorage.removeItem(FLAG) } catch { return '1' } }

export async function loadPage(load, reload = () => window.location.reload()) {
  try {
    const m = await load()
    flag(false)
    return m
  } catch (e) {
    if (navigator.onLine === false) return { default: NoSignal }
    if (flag()) { flag(false); throw e }
    flag(true)
    reload()
    return new Promise(() => {})   // the page is going away
  }
}
function NoSignal() {
  return h('div', { className: 'card', style: { display: 'flex', flexDirection: 'column', gap: 12 } },
    h('strong', null, 'This page needs signal'),
    h('span', { className: 'muted', style: { fontSize: 14 } }, 'It hasn’t been opened on this phone yet. Your workout still works: tap Home, then today’s workout.'),
    h('button', { className: 'btn-ghost', style: { alignSelf: 'flex-start' }, onClick: () => window.location.reload() }, 'Try again'))
}
export const lazyPage = load => lazy(() => loadPage(load))
