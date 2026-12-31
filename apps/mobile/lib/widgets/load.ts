/**
 * What the snapshot of the widgets is built from, read as the Today screen reads it (hooks/useCalendarEvents.ts,
 * hooks/queries/useTasksQuery.ts), but without a screen. Only a build with widgets loads this file (./run.ts).
 */
import { calendarEvents } from '../calendar-events'
import { wallClockRange } from '../calendar-layout'
import { formatHHmm } from '../dates'
import { getDb, getRepos } from '../db/client'
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGetAll } from '../db/kv'
import { appProviders } from '../external-calendar/app-providers'
import { createExternalProviders } from '../external-calendar/create-providers'
import { collectWithStatus, PROVIDER_TIMEOUT_MS } from '../external-calendar/merge'
import type { ExternalEvent, ExternalEventProvider } from '../external-calendar/types'
import { logWarn } from '../logger'
import { streakWindowStartIso } from '../streak-window'
import { usableZone } from '../taskDay'
import { effectiveMode } from '../theme-flags'
import { loadTimeFormat } from '../time-format-store'
import { loadThemeMode } from '../../theme/persistence'
import { resolveThemeName, THEMES } from '../../theme/themes'
import { createCalendarMemory } from './calendar-memory'
import { snapshotRange } from './snapshot'
import type { LoadedInput } from './writer'

/** How long one source of events may take while the app is not on the screen. */
export const OFF_SCREEN_WAIT_MS = 5000

/**
 * The device's calendars that iOS does not hand out count as unread, for example on a locked device after a Siri command.
 * Those that the person has taken the access to are left out in silence, as on Today (section 4.4).
 */
const { device } = createExternalProviders({ db: () => getDb(), repos: () => getRepos() }, { deviceMustAnswer: 'if allowed' })
const { ics, meals } = appProviders
const providers: readonly ExternalEventProvider[] = [device, ics, meals]

const memory = createCalendarMemory()
/** Empties what is remembered of the calendars. The next run reads them anew. */
export const forgetCalendars = (): void => memory.forget()

const routeFor = (event: ExternalEvent): string | null => providers.find((p) => p.kind === event.sourceKind)?.routeFor?.(event) ?? null

/** Everything in kv that changes what the file says. An event that a command wrote into a calendar of iOS leaves its note there. */
const CALENDAR_SETTINGS = [KV_KEYS.deviceCalendarSelected, KV_KEYS.deviceCalendarMembers, KV_KEYS.commandsApplied] as const
const SETTINGS = [KV_KEYS.timeFormat, KV_KEYS.themeMode, ...CALENDAR_SETTINGS] as const

const readSettings = async (d: Driver, keys: readonly (typeof SETTINGS)[number][] = SETTINGS): Promise<string> =>
  JSON.stringify(await kvGetAll(d, keys).then((found) => keys.map((key) => found[key] ?? null)))
let settings: string | null = null

/** Whether a setting that the file depends on is another one than at the last read of the household. Most settings are not. */
export async function settingsChanged(): Promise<boolean> {
  return settings === null || (await readSettings(await getDb())) !== settings
}

/**
 * `make` for all of `items`, and when that fails, for those with which it does not: one event that cannot be read must not
 * take the others with it. `lost` says that something is missing.
 */
export function withoutBroken<T, R>(items: readonly T[], make: (items: T[]) => R[]): { made: R[]; lost: boolean } {
  try {
    return { made: make([...items]), lost: false }
  } catch {
    const good = items.filter((item) => {
      try {
        make([item])
        return true
      } catch {
        return false
      }
    })
    return { made: make(good), lost: true }
  }
}

/** Null without a household: before the first setup, and after Erase all data. */
export async function loadSnapshotInput(now: number, { offScreen }: { offScreen: boolean }): Promise<LoadedInput | null> {
  const [db, repos] = [await getDb(), await getRepos()]
  const household = await repos.households.get()
  if (!household) return null
  const { id, timezone } = household
  const zone = usableZone(new Date(now), timezone)
  const range = snapshotRange(now, zone)
  const days = wallClockRange(range, zone)!

  // On the screen a change of our own tables does not read the calendars again. The repeating meals are in our own tables.
  // Off the screen everything is read: the memory is empty then, and there is no screen to keep smooth.
  const key = offScreen ? '' : JSON.stringify([days, zone, await readSettings(db, CALENDAR_SETTINGS)])
  const sources = offScreen ? providers : [memory.remembering(device, key), memory.remembering(ics, key), meals]

  // First what can take long, so that our own rows are as new as they can be.
  const external = await collectWithStatus(
    sources,
    days,
    (kind) => logWarn('widgets', 'calendar not read', { kind }),
    offScreen ? OFF_SCREEN_WAIT_MS : PROVIDER_TIMEOUT_MS
  )
  settings = await readSettings(db)
  const [rows, tasks, members, timeFormat, theme] = await Promise.all([
    repos.events.listRange(id, range.start, range.end),
    repos.tasks.listWithCompletions(id, { completionsSinceIso: streakWindowStartIso(zone) }),
    repos.members.list(id),
    loadTimeFormat(db),
    loadThemeMode(db),
  ])

  const began = Date.now()
  const context = { timezone: zone, members, settings: household.settings }
  const own = withoutBroken(rows, (some) => calendarEvents(some, [], range, context))
  const others = withoutBroken(external.events, (some) => calendarEvents([], some, range, context))
  return {
    now,
    timezone: zone,
    events: [...own.made, ...others.made],
    partial: external.partial || own.lost || others.lost,
    tasks,
    members,
    format: (value) => formatHHmm(value, timeFormat),
    // The widgets are drawn for light and dark in advance, so "Automatic" has one answer here.
    palette: THEMES[resolveThemeName(effectiveMode(theme), 'light')].palette,
    routeFor,
    ms: Date.now() - began,
  }
}
