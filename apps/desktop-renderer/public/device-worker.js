/** Public renderer files only. Network responses for credentials, plugins and data never enter Cache Storage. */
const prefix = 'true-north-public-'
const cacheName = prefix + '__BUILD_ID__'
const offline = '/offline.html'
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.add(new Request(offline, { credentials: 'omit' }))))
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search) return
  if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/pair')) {
    event.respondWith(fetch(request).catch(async () => (await caches.open(cacheName)).match(offline)))
    return
  }
  if (!/^\/assets\/[\w.-]+-[\w-]{8,}\.(?:js|css|woff2|png|svg)$/.test(url.pathname)) return
  event.respondWith((async () => {
    const cache = await caches.open(cacheName)
    const hit = await cache.match(request)
    if (hit) return hit
    const response = await fetch(request, { credentials: 'omit', redirect: 'error' })
    if (response.status === 200 && response.headers.get('X-TN-Public') === 'asset') {
      try {
        await cache.put(request, response.clone())
      } catch (error) {
        console.warn('Static cache unavailable', error)
      }
    }
    return response
  })())
})
