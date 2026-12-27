/**
 * Binds the pure subscription logic (refresher, subscribe flow) to the real
 * database and network. One refresher is shared by the whole app, so a refresh
 * started from Settings and one started by the timer never run twice at once.
 */
import { getRepos } from '../../lib/db/client'
import type { Repos } from '../../lib/db/repos/types'
import { createRefresher, type Refresher } from '../../lib/external-calendar/ics/refresh'
import { subscribeToFeed, type SubscribeInput, type SubscribeResult } from '../../lib/external-calendar/ics/subscribe'
import { downloadFeed } from './icsFetch'

async function householdId(repos: Repos): Promise<string | null> {
  return (await repos.households.get())?.id ?? null
}

let refresher: Refresher | null = null

export function getIcsRefresher(): Refresher {
  if (!refresher) {
    refresher = createRefresher({
      now: () => new Date(),
      fetch: downloadFeed,
      store: {
        list: async () => {
          const repos = await getRepos()
          const id = await householdId(repos)
          return id ? repos.icsSubscriptions.list(id) : []
        },
        get: async (id) => (await getRepos()).icsSubscriptions.get(id),
        loadCache: async (id) => (await getRepos()).icsSubscriptions.loadCache(id),
        saveSuccess: async (id, result) => (await getRepos()).icsSubscriptions.saveSuccess(id, result),
        saveError: async (id, message) => (await getRepos()).icsSubscriptions.saveError(id, message),
      },
    })
  }
  return refresher
}

/**
 * Downloads the followed calendars that have no saved copy on this device, one after the other, because somebody asked
 * (Today's Try again). As "Refresh now" does, it joins a download that is running and does not wait for the pause after
 * a failure. True when one arrived. Never rejects.
 */
export async function downloadMissingFeeds(): Promise<boolean> {
  let arrived = false
  try {
    const repos = await getRepos()
    const id = await householdId(repos)
    const missing = id ? (await repos.icsSubscriptions.list(id)).filter((s) => s.enabled && s.fetched_at === null) : []
    for (const sub of missing) if ((await getIcsRefresher().refresh(sub.id)).ok) arrived = true
  } catch {
    // The list could not be read: the calendars on screen say so.
  }
  return arrived
}

/** Downloads and saves a new subscription. A failure saves nothing. */
export async function subscribeToCalendar(input: SubscribeInput, signal?: AbortSignal): Promise<SubscribeResult> {
  const repos = await getRepos()
  const id = await householdId(repos)
  if (!id) return { ok: false, field: 'url', message: 'Finish setting up the household first.' }
  return subscribeToFeed(
    {
      now: () => new Date(),
      fetch: downloadFeed,
      store: { create: (data, feed) => repos.icsSubscriptions.create({ ...data, household_id: id }, feed) },
    },
    input,
    { signal }
  )
}
