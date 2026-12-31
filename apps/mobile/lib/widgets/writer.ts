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

/** When the app leaves the screen, a file older than this is written again, so that its "As of" is not far off. */
export const OLD_FILE_MS = 15 * 60_000
/** How long an erase waits for a write that iOS has already been given. */
export const WRITE_WAIT_MS = 5000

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
  | { status: 'written' | 'unchanged'; next: number }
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

export interface WriterDeps {
  native: WidgetFileModule
  kinds: WidgetKinds
  /** What the snapshot is built from; null without a household. */
  load(now: number, options: { offScreen: boolean }): Promise<SnapshotInput | null>
  /** The lock of lib/backup/busy.ts is held. */
  busy(): boolean
  now?: () => number
  /** Told about each build: how long it took, and how large the file is. */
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
    chores: JSON.stringify([{ ...day, from: 0, note: '' }, laterDays]),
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
  /** The write that iOS was given last. Never rejects. */
  let writing: Promise<unknown> = Promise.resolve()

  const reload = (names: readonly string[]): void => {
    try {
      if (names.length > 0) native.reload([...new Set(names)])
    } catch {
      // The file counts. The widget reads it the next time that iOS asks.
    }
  }
  const everyKind = [...kinds.calendar, ...kinds.chores, ...kinds.everyWrite]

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
      await writing
      const text = await native.read()
      const before = partsOfText(text)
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
        if (text !== null) reload(everyKind)
        return { status: 'none' }
      }

      step = 'build'
      const began = now()
      const { snapshot, text: made } = buildSnapshot(input)
      const ms = now() - began
      built?.({ ms, events: input.events.length, bytes: utf8Bytes(made) })

      const after = partsOf(snapshot)
      const sameCalendar = before?.calendar === after.calendar
      const sameChores = before?.chores === after.chores
      const same = sameCalendar && sameChores
      const next = nextChange(snapshot, input)
      if (same && !(leaving && old)) return { status: 'unchanged', next }

      step = 'write'
      const write = native.write(made)
      writing = write.catch(() => undefined)
      if (!(await write)) throw new Error('refused')
      // The chores say when the file was written, so they are drawn again when only that is new. Also for a run that was
      // replaced meanwhile: the file is there, and the next run may find nothing to change in it.
      reload([...(sameCalendar ? [] : kinds.calendar), ...(sameChores && !same ? [] : kinds.chores), ...kinds.everyWrite])
      return mine === newest ? { status: 'written', next } : { status: 'stale' }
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
      // It would otherwise come after the delete.
      const ended = await within(WRITE_WAIT_MS, writing).then(() => true, () => false)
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
