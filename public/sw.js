// Workhorse Strong service worker: shows push notifications and opens the right
// screen when one is tapped, and (Update 218) keeps the app itself on the phone
// so it opens with no signal. The client's data is handled in src/lib/offline.js,
// never here.
//
// Pages: network first, so an update is picked up as soon as there's signal; the
// saved copy is only used when the network fails or takes over 4 seconds.
// /assets/ files have a new name every time they change, so a saved one is
// always right.
const APP = 'ws-app-v1'
const KEEP_FILES = 120

const isPage = r => r && r.ok && (r.headers.get('content-type') || '').includes('text/html')
// a missing file comes back as the home page (200, HTML): never save that as a script
const isFile = r => r && r.ok && !(r.headers.get('content-type') || '').includes('text/html')

async function addFiles(urls) {
  const c = await caches.open(APP)
  await Promise.all([...new Set(urls)].map(async u => {
    if (await c.match(u)) return
    try { const r = await fetch(u); if (isFile(r)) await c.put(u, r) } catch { /* next time */ }
  }))
  const files = (await c.keys()).filter(k => new URL(k.url).pathname.startsWith('/assets/'))
  await Promise.all(files.slice(0, Math.max(0, files.length - KEEP_FILES)).map(k => c.delete(k)))
}
async function savePage(res) {
  const html = await res.clone().text()
  await addFiles([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]))
  await (await caches.open(APP)).put('/', res)
}

self.addEventListener('install', e => {
  self.skipWaiting()
  e.waitUntil(fetch('/', { cache: 'no-store' }).then(async r => { if (isPage(r)) await savePage(r) }).catch(() => {}))
})
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))

// the app tells us which files it loaded, so pages split into their own files are kept too
self.addEventListener('message', e => {
  if (e.data?.type === 'keep-files') e.waitUntil(addFiles((e.data.urls || []).filter(u => u.startsWith(self.location.origin + '/assets/')).map(u => new URL(u).pathname)))
})

async function page(event) {
  const c = await caches.open(APP)
  const fresh = fetch(event.request).then(r => {
    if (isPage(r)) event.waitUntil(savePage(r.clone()).catch(() => {}))
    return r
  })
  event.waitUntil(fresh.catch(() => {}))
  const old = await c.match('/')
  if (!old) return fresh
  const slow = new Promise(done => setTimeout(() => done(old), 4000))
  return Promise.race([fresh.catch(() => old), slow])
}
async function file(event) {
  const c = await caches.open(APP)
  const old = await c.match(event.request.url)
  if (old) return old
  const r = await fetch(event.request)
  if (isFile(r)) event.waitUntil(c.put(event.request.url, r.clone()).catch(() => {}))
  return r
}
self.addEventListener('fetch', event => {
  const r = event.request, u = new URL(r.url)
  if (r.method !== 'GET' || u.origin !== self.location.origin || u.pathname.startsWith('/api/')) return
  if (r.mode === 'navigate') event.respondWith(page(event))
  else if (u.pathname.startsWith('/assets/') || /^\/(logo|icon-192|favicon-32)\.png$/.test(u.pathname)) event.respondWith(file(event))
})

self.addEventListener('push', event => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = { body: event.data && event.data.text() } }
  const title = data.title || 'Workhorse Strong'
  // Update 158: a check-in reminder also puts a number on the app icon,
  // so it shows on the home screen before the app is even opened.
  if (data.badge && self.navigator && self.navigator.setAppBadge) self.navigator.setAppBadge(data.badge).catch(() => {})
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: data.tag || undefined,          // same tag replaces instead of stacking
    renotify: !!data.tag,
    data: { url: data.url || '/' },
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href
  // A call link (Jitsi, Zoom, Meet...) opens on its own instead of pulling the
  // app away from whatever screen it's on.
  if (!url.startsWith(self.location.origin)) {
    event.waitUntil(self.clients.openWindow(url))
    return
  }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const w of wins) {
      if (w.url.startsWith(self.location.origin)) { await w.focus(); if ('navigate' in w) return w.navigate(url); return }
    }
    return self.clients.openWindow(url)
  })())
})
