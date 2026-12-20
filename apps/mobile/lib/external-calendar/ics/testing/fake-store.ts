/** An in-memory store with the shape the refresher and the provider read, for tests that need no database. */
import { EVENT_COLOR_OPTIONS } from '../../../event-colors'
import type { IcsSubscription } from '../types'

export interface FakeCache {
  body: string
  fetched_at: string
}

export function makeSub(over: Partial<IcsSubscription> = {}): IcsSubscription {
  return {
    id: 's1',
    household_id: 'h1',
    url: 'https://example.com/private/SECRETTOKEN/basic.ics',
    name: 'Team',
    color: EVENT_COLOR_OPTIONS[0].value,
    memberIds: [],
    enabled: true,
    etag: null,
    last_modified: null,
    last_success_at: null,
    last_error: null,
    fetched_at: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...over,
  }
}

export function makeFakeStore(subs: IcsSubscription[], caches: Record<string, FakeCache> = {}) {
  const rows = new Map(subs.map((s) => [s.id, { ...s }]))
  const cache = new Map(Object.entries(caches))
  const store = {
    rows,
    cache,
    list: async () => [...rows.values()],
    get: async (id: string) => rows.get(id) ?? null,
    loadCache: async (id: string) => cache.get(id) ?? null,
    saveSuccess: async (id: string, p: { feed: { body: string; etag: string | null; lastModified: string | null } | null; at: string }) => {
      const r = rows.get(id)
      if (!r) return
      if (p.feed) {
        cache.set(id, { body: p.feed.body, fetched_at: p.at })
        r.fetched_at = p.at
        r.etag = p.feed.etag
        r.last_modified = p.feed.lastModified
      }
      r.last_success_at = p.at
      r.last_error = null
    },
    saveError: async (id: string, message: string) => {
      const r = rows.get(id)
      if (r) r.last_error = message
    },
  }
  return store
}
