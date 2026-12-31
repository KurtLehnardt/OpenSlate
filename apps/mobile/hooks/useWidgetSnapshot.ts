import { useEffect } from 'react'
import { useQueryClient, type Query, type QueryClient } from '@tanstack/react-query'
import { AppState } from 'react-native'
import { currentBackupJob, subscribeBackupJob } from '../lib/backup/busy'
import { subscribe } from '../lib/db/bus'
import { EXTERNAL_EVENTS_KEY } from '../lib/external-calendar/refresh'
import { inBackgroundTime } from '../lib/widgets/background-time'
import { forgetWidgetCalendars, widgetSettingsChanged, widgetWriter } from '../lib/widgets/run'
import { startWidgetTriggers } from '../lib/widgets/triggers'
import { commandsModule } from '../modules/openslate-commands'

/** The days that the file is made from (snapshotRange in lib/widgets/snapshot.ts). A screen can show other months. */
const FILE_DAYS_MS = 14 * 86_400_000

/** Whether this is a read of an external calendar for days that the file is made from (providerEventsKey). */
function isRead({ queryKey: [name, start, end] }: Pick<Query, 'queryKey'>): boolean {
  if (name !== EXTERNAL_EVENTS_KEY || typeof start !== 'number' || typeof end !== 'number') return false
  const now = Date.now()
  return end > now && start < now + FILE_DAYS_MS
}

/** The reads of the external calendars that the screens make. */
export function calendarReads(client: QueryClient) {
  return {
    changed(listener: () => void): () => void {
      // A read that finds the same events keeps the list (shareExternalEvents), so another list is another content.
      const cache = client.getQueryCache()
      const seen = new WeakMap<object, unknown>(cache.getAll().map((query) => [query, query.state.data]))
      return cache.subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'success' || !isRead(event.query)) return
        const { data } = event.query.state
        const before = seen.get(event.query)
        seen.set(event.query, data)
        // The first read of a range says nothing of a change. It comes in the middle of a swipe to another month, where
        // nothing may be built.
        if (before !== undefined && before !== data) listener()
      })
    },
    reading: () => client.isFetching({ predicate: isRead }) > 0,
  }
}

/**
 * Keeps the file of the Home Screen widgets in step with the household while the app has a screen (issue #253,
 * docs/specs/widgets.md, section 4.1). Mount it once near the root. It never draws anything again.
 *
 * In a build without widgets it asks for the writer, gets null and does nothing else.
 */
export function useWidgetSnapshot(): void {
  const client = useQueryClient()
  useEffect(() => {
    const writer = widgetWriter()
    if (!writer) return
    return startWidgetTriggers({
      writer,
      tables: subscribe,
      settingsChanged: widgetSettingsChanged,
      calendars: { ...calendarReads(client), forget: forgetWidgetCalendars },
      app: {
        state: () => AppState.currentState,
        subscribe: (listener) => {
          const sub = AppState.addEventListener('change', listener)
          return () => sub.remove()
        },
      },
      lock: { held: () => currentBackupJob() !== null, subscribe: subscribeBackupJob },
      offScreen: (work) => inBackgroundTime(commandsModule(), work),
    })
  }, [client])
}
