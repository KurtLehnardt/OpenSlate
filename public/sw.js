const CACHE_NAME = 'skylite-v2'
const MAX_API_CACHE_ENTRIES = 100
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
 * After putting a response into the cache, trim API entries if over limit.
 * cache.keys() returns entries in insertion order, so we delete from the front.
 */
async function trimCache(cache, maxEntries) {
  const keys = await cache.keys()
  // Only count API-route entries (non-static)
  const apiKeys = keys.filter((req) => {
    const url = new URL(req.url)
    return isAPIRoute(url)
  })
  if (apiKeys.length > maxEntries) {
    const toDelete = apiKeys.slice(0, apiKeys.length - maxEntries)
    await Promise.all(toDelete.map((req) => cache.delete(req)))
  }
}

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

  // Only handle GET requests for caching
  if (event.request.method !== 'GET') return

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

  // API / data routes: true stale-while-revalidate with cache size management
  if (isAPIRoute(url)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(cache => {
        return cache.match(event.request).then(cached => {
          const fetchPromise = fetch(event.request).then(response => {
            if (response.ok) {
              cache.put(event.request, response.clone()).then(() => trimCache(cache, MAX_API_CACHE_ENTRIES))
            }
            return response
          }).catch(() => cached) // if network fails and we have cache, return cache
          return cached || fetchPromise // return cached immediately, update in background
        })
      })
    )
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
