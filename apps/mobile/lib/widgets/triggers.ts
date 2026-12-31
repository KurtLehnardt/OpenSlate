/**
 * When the widgets' file is written while the app has a screen (docs/specs/widgets.md, section 4.1). No React and no React
 * Native, so that tests need neither. hooks/useWidgetSnapshot.ts starts it, and only in a build with widgets.
 *
 * Building the file takes longer than a frame on the wall iPad (6th generation), all of it on the JavaScript thread. So
 * nothing is built for each change, but once a second has passed without another one, and not in the first seconds after the
 * app came to the screen, when that thread draws the screen and reads the calendars.
 */
import { ALL_TABLES } from '../db/bus'
import type { RunResult, WidgetWriter } from './writer'

/** A change waits this long for the next one. */
export const PAUSE_MS = 1000
/** But no change waits longer than this, when others keep coming (a sync that brings a lot). */
export const LONGEST_PAUSE_MS = 15_000
/** After the start and after each return to the screen nothing is built for this long. */
export const RETURN_MS = 3000
/** A state that ends sooner is written with the next one. */
export const MIN_WAIT_MS = 60_000
/** After a failure, and while a calendar could not be read. */
export const RETRY_MS = 5 * 60_000
/**
 * So often in a row is a calendar that could not be read tried again by itself. One that never answers must not be read all
 * day. After that a change, the clock, a leave or a return reads it again, as they do anyway.
 */
export const PARTIAL_TRIES = 3

/** The tables that the file is made from. `kv` is asked further (WidgetTriggerDeps.settingsChanged). */
export const SNAPSHOT_TABLES: readonly string[] = [
  'events',
  'event_members',
  'tasks',
  'task_members',
  'task_completions',
  'members',
  'households',
  // A meal can have an event of the calendar, which goes with it.
  'meals',
  'meal_series',
  'ics_subscriptions',
]

export interface WidgetTriggerDeps {
  writer: WidgetWriter
  /** The db bus: every change made here, and what sync brings. */
  tables(listener: (table: string) => void): () => void
  /** Whether what changed in kv is something that the file depends on. */
  settingsChanged(): Promise<boolean>
  /** The external calendars as the screens read them: at the return to the screen, and by the poll. */
  calendars: {
    /** Called when a read has found other events than the one before. */
    changed(listener: () => void): () => void
    /** A read is on its way. */
    reading(): boolean
    /** The writer forgets what it remembers of them, so that its next run reads them anew. */
    forget(): void
  }
  app: {
    state(): string
    subscribe(listener: (state: string) => void): () => void
  }
  /** The lock of lib/backup/busy.ts. */
  lock: {
    held(): boolean
    subscribe(listener: () => void): () => void
  }
  /** Does `work` within the time that iOS gives an app that has left the screen. */
  offScreen(work: () => Promise<unknown>): Promise<unknown>
  now?: () => number
}

/** Returns what ends it. */
export function startWidgetTriggers({ writer, tables, settingsChanged, calendars, app, lock, offScreen, now = Date.now }: WidgetTriggerDeps): () => void {
  let stopped = false
  let away = app.state() === 'background'
  /** Something has changed that no run has read yet. */
  let waiting = false
  /** Runs that have begun on the screen and not ended. */
  let running = 0
  let quietUntil = now() + RETURN_MS
  /** The first change that no run has read yet (epoch ms). */
  let since: number | null = null
  /** Runs in a row that ended without some calendar. */
  let partials = 0
  let pause: ReturnType<typeof setTimeout> | null = null
  let clock: ReturnType<typeof setTimeout> | null = null

  const stopTimers = (): void => {
    if (pause !== null) clearTimeout(pause)
    if (clock !== null) clearTimeout(clock)
    pause = clock = null
  }

  /** Off the screen it only waits: no timer of ours would fire in time, and one that fires late does so at the return. */
  const ask = (): void => {
    waiting = true
    if (away || stopped) return
    since ??= now()
    pauseFor(Math.max(Math.min(PAUSE_MS, since + LONGEST_PAUSE_MS - now()), quietUntil - now(), 0))
  }

  const pauseFor = (ms: number): void => {
    if (pause !== null) clearTimeout(pause)
    pause = setTimeout(due, ms)
  }

  const wakeAt = (at: number): void => {
    if (clock !== null) clearTimeout(clock)
    clock = setTimeout(() => {
      clock = null
      ask()
    }, Math.max(MIN_WAIT_MS, at - now()))
  }

  const after = (result: RunResult): void => {
    const read = result.status === 'written' || result.status === 'unchanged'
    if (read) partials = result.partial ? partials + 1 : 0
    const again = read && result.partial && partials <= PARTIAL_TRIES
    if (again || result.status === 'busy' || result.status === 'failed') waiting = true
    if (stopped || away) return
    // After a `busy` the end of the job asks again, after a `stale` the newer run answers.
    if (read) wakeAt(again ? Math.min(result.next, now() + RETRY_MS) : result.next)
    else if (result.status === 'failed') wakeAt(now() + RETRY_MS)
    // The job can have ended while the answer was on its way.
    else if (result.status === 'busy' && !lock.held()) ask()
  }

  function due(): void {
    pause = null
    // Every calendar answers or is given up on within seconds, so this ends.
    if (calendars.reading()) return pauseFor(PAUSE_MS)
    waiting = false
    since = null
    running++
    void writer.run().then((result) => {
      running--
      after(result)
    })
  }

  const leave = (): void => {
    away = true
    calendars.forget()
    stopTimers()
    since = null
    // A run that has begun may not end before iOS suspends the app, so this one takes over.
    const nothingNew = !waiting && running === 0
    waiting = false
    void offScreen(async () => after(await writer.run({ offScreen: true, leaving: true, nothingNew }))).catch(() => void (waiting = true))
  }

  const back = (): void => {
    away = false
    partials = 0
    // What was suspended in the middle would go on now.
    writer.drop()
    quietUntil = now() + RETURN_MS
    ask()
  }

  const onState = (state: string): void => {
    // 'inactive' (Control Center, a prompt) is neither a leave nor a return.
    if (state === 'background' && !away) leave()
    else if (state === 'active' && away) back()
  }

  /** In the calendars themselves. Any other change leaves what was read of them. */
  const calendarChange = (): void => {
    calendars.forget()
    ask()
  }

  const onTable = (table: string): void => {
    if (table === ALL_TABLES || table === 'ics_subscriptions') calendarChange()
    else if (SNAPSHOT_TABLES.includes(table)) ask()
    // When a run is about to begin anyway, there is nothing to find out.
    else if (table === 'kv' && pause === null) {
      if (away || lock.held()) waiting = true
      else void settingsChanged().then((changed) => changed && ask(), ask)
    }
  }

  const ends = [
    tables(onTable),
    calendars.changed(calendarChange),
    app.subscribe(onState),
    lock.subscribe(() => {
      // A restore, an erase or a join replaces the family's data, and nothing of the old may stay.
      if (lock.held()) calendars.forget()
      else if (waiting) ask()
    }),
  ]
  // One that began before there was a screen, for a command, would build while the first screen is drawn.
  if (!away) writer.drop()
  ask()

  return () => {
    stopped = true
    calendars.forget()
    stopTimers()
    for (const end of ends) end()
  }
}
