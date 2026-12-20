const CACHE_NAME = 'skylite-v2'
const MAX_CACHE_AGE_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

const STATIC_ASSETS = [
  '/',
  '/dashboard',
  '/calendar',
  '/tasks',
  '/lists',
  '/manifest.json',
  '/icons/icon.svg',
]

/**
 * Remove cache entries older than MAX_CACHE_AGE_MS based on the Date header.
 */
async function evictStaleEntries(cache) {
  const keys = await cache.keys()
  const now = Date.now()
  await Promise.all(
    keys.map(async (request) => {
      const response = await cache.match(request)
      if (!response) return
      const dateHeader = response.headers.get('date')
      if (dateHeader) {
        const age = now - new Date(dateHeader).getTime()
        if (age > MAX_CACHE_AGE_MS) {
          await cache.delete(request)
        }
      }
    })
  )
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  )
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(async (keys) => {
      // Delete old cache versions
      await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      // Evict stale entries from the current cache
      const cache = await caches.open(CACHE_NAME)
      await evictStaleEntries(cache)
    })
  )
  self.clients.claim()
})

self.addEventListener('push', (event) => {
  const data = event.data?.json() || { title: 'Skylite', body: 'New notification' }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: data.icon || '/icons/icon-192x192.png',
      badge: '/icons/icon-72x72.png',
      tag: data.tag,
      data: { url: data.url || '/' }
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data?.url || '/'
  event.waitUntil(
    clients.matchAll({ type: 'window' }).then(windowClients => {
      for (const client of windowClients) {
        if (client.url.includes(url) && 'focus' in client) return client.focus()
      }
      if (clients.openWindow) return clients.openWindow(url)
    })
  )
})

// Cache strategy helpers
function isStaticAsset(url) {
  return (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.match(/\.(js|css|woff2?|ttf|otf|png|jpg|jpeg|svg|webp|ico)$/)
  )
}

function isAPIRoute(url) {
  return (
    url.pathname.startsWith('/api/') ||
    url.pathname.includes('supabase') ||
    url.hostname !== self.location.hostname
  )
}

function isNavigationOrPage(request) {
  return request.mode === 'navigate' || request.headers.get('accept')?.includes('text/html')
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)

  // Only handle GET requests for http/https schemes
  if (event.request.method !== 'GET') return
  if (!url.protocol.startsWith('http')) return

  // Never intercept Next.js dev server or webpack chunks — they break caching
  if (url.pathname.startsWith('/_next/')) return
  if (url.pathname.startsWith('/__nextjs')) return
  // Self-hosted OCR engine/data (~7 MB per device): the browser HTTP cache and
  // tesseract's own IndexedDB cache hold them; do not duplicate in this cache.
  if (url.pathname.startsWith('/ocr/')) return
  if (url.searchParams.has('v')) return // versioned dev assets

  // Static assets: CacheFirst
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached
        return fetch(event.request).then((response) => {
          if (response.ok) {
            const clone = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone))
          }
          return response
        }).catch(() => caches.match(event.request))
      })
    )
    return
  }

  // API / cross-origin routes (Supabase, etc.): always go to network, never cache.
  // Caching authenticated API responses could leak data between users on shared devices.
  if (isAPIRoute(url)) {
    return
  }

  // Navigation / HTML pages: NetworkFirst with cache fallback
  if (isNavigationOrPage(event.request)) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone))
          }
          return response
        })
        .catch(() =>
          caches.match(event.request).then((cached) => cached || caches.match('/'))
        )
    )
    return
  }

  // Default: NetworkFirst
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const clone = response.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone))
        }
        return response
      })
      .catch(() => caches.match(event.request))
  )
})
