/**
 * The device provider (R4): events of the selected iPad calendars, read live
 * from EventKit for the asked range. Nothing is stored. `createDeviceProvider`
 * takes its four reads as dependencies so it can be tested without the native
 * module.
 */
import * as Calendar from 'expo-calendar'
import { getDb } from '../../db/client'
import { calTrace, rangeDays } from '../../calendar-trace'
import type { ExternalEvent, ExternalEventProvider } from '../types'
import { loadDeviceCalendars, type DeviceCalendar } from './calendars'
import { encodeEventRef } from './event-ref'
import { mapDeviceEvent } from './map-event'
import { getCalendarAccess, type CalendarAccess } from './permission'
import { loadDeviceSettings, type DeviceCalendarSettings } from './settings'

export interface DeviceProviderDeps {
  access(): Promise<CalendarAccess>
  calendars(): Promise<DeviceCalendar[]>
  settings(): Promise<DeviceCalendarSettings>
  events(calendarIds: string[], start: Date, end: Date): Promise<Calendar.Event[]>
}

export function createDeviceProvider(deps: DeviceProviderDeps): ExternalEventProvider {
  return {
    kind: 'device',
    isActive: async () => (await deps.access()) === 'granted',
    selection: async () => JSON.stringify([await deps.access(), ...(await deps.settings()).selected]),
    async list(range): Promise<ExternalEvent[]> {
      const began = Date.now()
      // Without access nothing is read, so the app behaves as it did before this feature (R1.5).
      if ((await deps.access()) !== 'granted') return []
      const settings = await deps.settings()
      if (settings.selected.length === 0) return []
      const chosen = new Set(settings.selected)
      const calendars = (await deps.calendars()).filter((c) => chosen.has(c.id))
      if (calendars.length === 0) return []
      const byId = new Map(calendars.map((c) => [c.id, c]))
      const eventsStart = Date.now()
      const raw = await deps.events([...byId.keys()], range.start, range.end)
      const mapStart = Date.now()
      const out: ExternalEvent[] = []
      for (const r of raw) {
        const calendar = byId.get(r.calendarId)
        if (!calendar) continue
        const mapped = mapDeviceEvent(r, calendar, settings.members[calendar.id] ?? [])
        if (mapped) out.push(mapped)
      }
      // Calendar trace: the access, settings and calendar reads (setupMs), EventKit's getEventsAsync with its
      // native serialization and the hand-over to JS (eventsMs), and the mapping (mapMs). Counts only.
      calTrace('device.list', {
        cals: calendars.length,
        days: rangeDays(range.start, range.end),
        setupMs: eventsStart - began,
        eventsMs: mapStart - eventsStart,
        mapMs: Date.now() - mapStart,
        raw: raw.length,
        n: out.length,
      })
      return out
    },
    /** The shared event detail screen, by a reference to this occurrence (see event-ref.ts). */
    routeFor: (event) => `/event/${encodeURIComponent(encodeEventRef({ eventId: event.eventId, start: event.start.toISOString() }))}`,
  }
}

export const deviceProvider = createDeviceProvider({
  access: getCalendarAccess,
  calendars: loadDeviceCalendars,
  settings: async () => loadDeviceSettings(await getDb()),
  events: (ids, start, end) => Calendar.getEventsAsync(ids, start, end),
})
