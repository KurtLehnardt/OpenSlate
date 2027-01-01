/**
 * One run of the writer: reads the household, builds the snapshot and puts it into the shared file when it says something
 * else than the one that is there (docs/specs/widgets.md, sections 2.5 and 4.1). When a run is made is not decided here
 * (./triggers.ts and components/commands/voiceWidgets.ts). What the app gives it is in ./run.ts.
 *
 * Nothing here throws or rejects, except `erase`, whose caller has to tell the person. An error is reported by its step and
 * class alone, because its message can quote a title.
 */
import { SNAPSHOT_VERSION, type WidgetFileModule, type WidgetKinds } from '../../modules/openslate-widgets'
import { within } from '../commands/within'
import { nextHouseholdMidnight } from '../notifications/schedule-timer'
import { usableZone } from '../taskDay'
import { buildSnapshot, utf8Bytes, type Snapshot, type SnapshotInput } from './snapshot'

/**
 * A file older than this is written again with nothing new in it, so that its "As of" is not far off. On the screen, where a
 * reload of the widgets is free; at the leave only when the visit was too short for that.
 */
export const OLD_FILE_MS = 15 * 60_000
/** How long anybody waits for one call to iOS. One that hangs must not stop all that come later. */
export const NATIVE_WAIT_MS = 5000

export interface RunOptions {
  /** The app is not on the screen, so the time is short: the calendars get less of it. */
  offScreen?: boolean
  /** The app leaves the screen: a file older than OLD_FILE_MS is written again, also when nothing else is new. */
  leaving?: boolean
  /** With `leaving`: nothing has changed since the last run, so a younger file needs no look at the household. */
  nothingNew?: boolean
}

export type RunResult =
  /** `next`: when the clock alone makes the first state another one (epoch ms), the household's midnight at the latest. */
  | { status: 'written' | 'unchanged'; next: number; /** Some calendar could not be read. */ partial: boolean }
  /** `stale`: a newer run or an erase has taken over. `busy`: a backup, a restore, an erase or a join runs. */
  | { status: 'young' | 'none' | 'stale' | 'busy' | 'failed' }

export interface WidgetWriter {
  /** Only the newest run writes. Never rejects. */
  run(options?: RunOptions): Promise<RunResult>
  /** The run that has begun writes nothing any more. */
  drop(): void
  /** Erase all data: also drops a run. Rejects when the file is, or may be, still there. */
  erase(): Promise<void>
}

/** `ms`: the time on the JavaScript thread that it took to make this of what was read. */
export type LoadedInput = SnapshotInput & { ms?: number }

export interface WriterDeps {
  native: WidgetFileModule
  kinds: WidgetKinds
  /** What the snapshot is built from; null without a household. */
  load(now: number, options: { offScreen: boolean }): Promise<LoadedInput | null>
  /** The lock of lib/backup/busy.ts is held. */
  busy(): boolean
  now?: () => number
  /**
   * Told about each build: how large the file is, and how long the JavaScript thread was busy with it, from the events as
   * they were read to the comparison with the old file. Reading the calendars is not in it: the trace has lines for that.
   */
  built?(info: { ms: number; events: number; bytes: number }): void
  failed?(step: Step, err: unknown): void
}

type Step = 'read' | 'load' | 'build' | 'write' | 'clear'

/** What each kind of widget draws, without the time of writing: two files with the same parts look the same. */
export interface Parts {
  builtAt: number
  calendar: string
  chores: string
}

/**
 * Only the time of writing differs when all of this is equal: `builtAt`, the `from` of the first state and of the first
 * chore day, and that day's "As of 3:40 PM" are left out. A new day has another first state.
 */
export function partsOf({ builtAt, until, events, states, chores }: Snapshot): Parts {
  const [state, ...laterStates] = states
  const [day, ...laterDays] = chores
  return {
    builtAt: builtAt * 1000,
    calendar: JSON.stringify([until, events, { ...state, from: 0 }, laterStates]),
    // The chore widget says "Open OpenSlate to update" at the end of the file, so another end is drawn again too.
    chores: JSON.stringify([until, { ...day, from: 0, note: '' }, laterDays]),
  }
}

/** The parts of the file that is there; null when it is none of ours: broken, or from another version. */
function partsOfText(text: string | null): Parts | null {
  if (text === null) return null
  try {
    const file = JSON.parse(text) as Snapshot
    return file.version === SNAPSHOT_VERSION ? partsOf(file) : null
  } catch {
    return null
  }
}

export function createWidgetWriter({ native, kinds, load, busy, now = Date.now, built, failed }: WriterDeps): WidgetWriter {
  let newest = 0
  /** The write that iOS was given last, however long it takes. Never rejects. */
  let writing: Promise<unknown> = Promise.resolve()
  let erases = 0

  const reload = (names: readonly string[]): void => {
    try {
      if (names.length > 0) native.reload([...new Set(names)])
    } catch {
      // The file counts. The widget reads it the next time that iOS asks.
    }
  }
  const everyKind = [...kinds.calendar, ...kinds.chores, ...kinds.everyWrite]
  /** No run on the screen has ended since the app started. */
  let firstOnScreen = true
  /**
   * The first run on the screen draws every widget, also with nothing new: one that iOS asked for before the first unlock
   * shows "–" until it is asked again (section 2.4). Reloads cost nothing there.
   */
  const draw = (names: readonly string[], offScreen: boolean): void => {
    const all = firstOnScreen && !offScreen
    if (all) firstOnScreen = false
    reload(all ? everyKind : names)
  }

  /** Rejects when iOS does not answer in time. Such a write can still land, and then nobody waits for it any more. */
  async function write(text: string): Promise<void> {
    const [erased, given] = [erases, native.write(text)]
    let late = false
    const landed: Promise<void> = given
      .then((ok) => {
        // An erase that gave up on it could not delete it. A later write has replaced it, and is not to be deleted.
        if (ok && erased !== erases && writing === landed) native.clear()
        if (ok && (late || erased !== erases)) reload(everyKind)
      })
      .catch(() => undefined)
    writing = landed
    const ok = await within(NATIVE_WAIT_MS, given).catch((err) => {
      late = true
      throw err
    })
    if (!ok) throw new Error('refused')
  }

  async function run({ offScreen = false, leaving = false, nothingNew = false }: RunOptions = {}): Promise<RunResult> {
    if (busy()) return { status: 'busy' }
    const mine = ++newest
    /** Why this run has to end, asked after everything that was waited for. */
    const over = (): RunResult | null => (mine !== newest ? { status: 'stale' } : busy() ? { status: 'busy' } : null)
    let step: Step = 'read'
    try {
      const at = now()
      // The file itself is compared, not a memory of it: it can be from an earlier start of the app, or from a run that
      // this one has replaced while iOS was already writing.
      await within(NATIVE_WAIT_MS, writing).catch(() => undefined)
      const text = await within(NATIVE_WAIT_MS, native.read())
      const parsing = now()
      const before = partsOfText(text)
      const parsed = now() - parsing
      const old = !before || at - before.builtAt >= OLD_FILE_MS
      if (leaving && nothingNew && !old) return over() ?? { status: 'young' }

      step = 'load'
      const input = await load(at, { offScreen })
      const ended = over()
      if (ended) return ended

      if (!input) {
        step = 'clear'
        // Also what an erase could not delete, or a build before this one left.
        if (!native.clear()) throw new Error('left')
        draw(text !== null ? everyKind : [], offScreen)
        return { status: 'none' }
      }

      step = 'build'
      const began = now()
      const { snapshot, text: made } = buildSnapshot(input)
      const after = partsOf(snapshot)
      const sameCalendar = before?.calendar === after.calendar
      const sameChores = before?.chores === after.chores
      const same = sameCalendar && sameChores
      const answer = { next: nextChange(snapshot, input), partial: input.partial }
      built?.({ ms: parsed + (input.ms ?? 0) + now() - began, events: input.events.length, bytes: utf8Bytes(made) })
      // Not after a command without a screen, which costs a reload that iOS counts. Nor on the screen while a calendar is
      // missing: that is tried again and again.
      const refresh = old && (leaving || (!offScreen && !input.partial))
      if (same && !refresh) {
        draw([], offScreen)
        return { status: 'unchanged', ...answer }
      }

      step = 'write'
      await write(made)
      // The chores say when the file was written, so they are drawn again when only that is new. Also for a run that was
      // replaced meanwhile: the file is there, and the next run may find nothing to change in it.
      draw([...(sameCalendar ? [] : kinds.calendar), ...(sameChores && !same ? [] : kinds.chores), ...kinds.everyWrite], offScreen)
      return mine === newest ? { status: 'written', ...answer } : { status: 'stale' }
    } catch (err) {
      // A run that nobody waits for any more may fail because of what replaced it.
      if (mine !== newest) return { status: 'stale' }
      failed?.(step, err)
      return { status: 'failed' }
    }
  }

  return {
    run,
    drop: () => void newest++,
    async erase() {
      newest++
      erases++
      // It would otherwise come after the delete. One that comes later still is deleted when it has landed.
      const ended = await within(NATIVE_WAIT_MS, writing).then(() => true, () => false)
      const gone = native.clear()
      reload(everyKind)
      if (!ended || !gone) throw new Error('The file for the widgets could not be deleted.')
    },
  }
}

/** The second state begins when the first one is over. Without one in reach, the day ends it. */
function nextChange({ states }: Snapshot, { now, timezone }: SnapshotInput): number {
  const at = new Date(now)
  const midnight = nextHouseholdMidnight(at, usableZone(at, timezone)).getTime()
  return Math.min(states[1] ? states[1].from * 1000 : midnight, midnight)
}
