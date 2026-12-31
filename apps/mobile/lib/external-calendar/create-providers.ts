/**
 * The providers of external events, made for a database that is given to them. No React, no hook and no database of its
 * own: ./providers.ts makes the app's from it, and a command that runs without a screen its own (lib/commands/agenda.ts).
 *
 * They open what they read by themselves. Never ask one from inside a transaction: it would wait for that transaction.
 */
import * as Calendar from 'expo-calendar'
import type { Driver } from '../db/driver'
import type { Repos } from '../db/repos/types'
import { deviceTimeZone } from '../wallclock'
import { loadDeviceCalendars } from './device/calendars'
import { getCalendarAccess } from './device/permission'
import { createDeviceProvider } from './device/provider'
import { loadDeviceSettings } from './device/settings'
import { createIcsProvider, TOO_COMPLEX_MESSAGE, type IcsProvider } from './ics/provider'
import { createMealSeriesProvider } from './meals/provider'
import type { ExternalEventProvider } from './types'

export interface ProviderSource {
  db: () => Promise<Driver>
  repos: () => Promise<Repos>
}

export interface ProviderOptions {
  /**
   * The device's calendars fail when some were chosen and iOS does not give them, so that the caller can say that they
   * are missing. Otherwise, as on the calendar screens, they are left out in silence: Settings, Calendars says why.
   * 'if allowed': only calendars that the person has not taken the access to fail.
   */
  deviceMustAnswer?: boolean | 'if allowed'
  /** The time the subscriptions may take for one answer (default: ics/expand.ts DEFAULT_BUDGET_MS). */
  feedsBudgetMs?: number
}

export interface ExternalProviders {
  device: ExternalEventProvider
  /** iCal subscriptions (Settings, Calendar subscriptions). */
  ics: IcsProvider
  /** Repeating meals (meal planner depth P7): read-only occurrences of meal_series, nothing written. */
  meals: ExternalEventProvider
}

export function createExternalProviders({ db, repos }: ProviderSource, { deviceMustAnswer = false, feedsBudgetMs }: ProviderOptions = {}): ExternalProviders {
  const settings = async () => loadDeviceSettings(await db())
  return {
    device: createDeviceProvider({
      async access() {
        const access = await getCalendarAccess()
        if (deviceMustAnswer === true && access !== 'granted' && (await settings()).selected.length > 0) throw new Error('No access to the calendars that were chosen')
        return access
      },
      // Asked only when a calendar was chosen, so none at all means that iOS did not answer.
      async calendars() {
        const calendars = await loadDeviceCalendars()
        if (deviceMustAnswer && calendars.length === 0) throw new Error('No calendar could be read')
        return calendars
      },
      settings,
      events: (ids, start, end) => Calendar.getEventsAsync(ids, start, end),
    }),
    ics: createIcsProvider({
      budgetMs: feedsBudgetMs,
      getContext: async () => {
        const household = await (await repos()).households.get()
        // All-day events sit on whole days of the calendar the iPad shows (the device zone), as the device provider's do.
        return household ? { householdId: household.id, timezone: household.timezone, allDayZone: deviceTimeZone() } : null
      },
      list: async (householdId) => (await repos()).icsSubscriptions.list(householdId),
      loadCache: async (id) => (await repos()).icsSubscriptions.loadCache(id),
      onTooComplex: async (id) => (await repos()).icsSubscriptions.saveError(id, TOO_COMPLEX_MESSAGE),
    }),
    meals: createMealSeriesProvider({
      getHousehold: async () => {
        const household = await (await repos()).households.get()
        return household ? { id: household.id, timezone: household.timezone, settings: household.settings } : null
      },
      listSeries: async (householdId, from, to) => (await repos()).mealSeries.listRange(householdId, from, to),
    }),
  }
}
