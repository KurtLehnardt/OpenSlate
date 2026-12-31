/**
 * The real pieces around the commands from Siri and Shortcuts (lib/commands/bridge.ts): the native queue, the one
 * connection to the database, the lock of backup, restore, erase and join, and the state of the app.
 *
 * index.ts starts it while the bundle loads, outside of React. When iOS starts the app in the background for a command,
 * no component is mounted and nothing else has opened the database. `getDb` opens it then, and a screen that comes later
 * gets the same connection.
 *
 * In a build without the native module (Expo Go, Android) nothing here does anything.
 */
import { AppState } from 'react-native'
import { currentBackupJob, subscribeBackupJob } from '../../lib/backup/busy'
import { noteAppliedOutside, noteStarted, wasApplied } from '../../lib/commands/applied'
import { createCommandBridge, type CommandBridge, type HeldStep } from '../../lib/commands/bridge'
import { readEventToChange } from '../../lib/commands/event-form'
import { describeHeld, type HeldClock, type HeldCommand } from '../../lib/commands/held'
import { SAY } from '../../lib/commands/sentences'
import { getDb } from '../../lib/db/client'
import { createRepos } from '../../lib/db/repos'
import { isPadDevice } from '../../lib/is-pad'
import { logError } from '../../lib/logger'
import { rescheduleNotifications } from '../../lib/notifications/run'
import { loadTimeFormat } from '../../lib/time-format-store'
import { eventToChange } from './eventToChange'
import { afterVoiceWrite } from './voiceWidgets'
import { commandsModule, registerCommandHandler, setCommandRunner, type CommandsModule } from '../../modules/openslate-commands'

const NONE: readonly HeldCommand[] = []

async function eventAdded(): Promise<void> {
  try {
    await rescheduleNotifications()
  } catch (err) {
    logError('notifications', err, { step: 'reschedule' })
  }
}

/**
 * How long after a write by voice on the screen the app may leave it and still sync at once. The run that the write asked
 * for comes about 3 seconds after it (docs/specs/household-sync.md 8.8), and leaving the screen cancels that run.
 */
export const LEFT_SOON_MS = 5000

/** When a command that was kept is tried once more, while the app stays on the screen. */
export const RETRY_MS = 5 * 60_000

let native: CommandsModule | null = null
let bridge: CommandBridge | null = null
let held: readonly HeldCommand[] = NONE
/** For the day and the time of an event on the card. null until it was read. */
let clock: HeldClock | null = null
const listeners = new Set<() => void>()

/** How many commands are to be done at the next chance. */
function waitingNow(): number {
  try {
    return native?.waiting().length ?? 0
  } catch {
    return 0
  }
}

/** Only when an event is held: a start in the background opens no database for this. */
async function readClock(): Promise<void> {
  if (currentBackupJob() !== null) return
  try {
    const db = await getDb()
    const household = await createRepos(db).households.get()
    if (!household) return
    const read = { zone: household.timezone, format: await loadTimeFormat(db) }
    if (clock?.zone === read.zone && clock.format === read.format) return
    clock = read
  } catch {
    // The time zone of the command and the usual form of the time are used. Add still reads out the event when it differs.
    return
  }
  show()
}

/** Reads again what a person has to see. The files are few and small. */
function refresh(): void {
  show()
  if (held.some((command) => command.event)) void readClock()
}

function show(): void {
  let next: readonly HeldCommand[] = NONE
  try {
    const now = Date.now()
    next = native?.held().map((file) => describeHeld(file, now, clock)) ?? NONE
  } catch {
    // Nothing to show is better than a screen that fails.
  }
  if (JSON.stringify(next) === JSON.stringify(held)) return
  held = next
  for (const fn of [...listeners]) fn()
}

/**
 * Listens for commands and empties the queue now, at each return to the foreground, after each command and after a
 * backup. What is still waiting then is tried once more some minutes later: the iPad on the wall can stay on the screen
 * for days. Returns what ends the listening. Only tests need that.
 */
export function startCommandRuntime(module: CommandsModule | null = commandsModule()): () => void {
  if (bridge || !module) return () => undefined
  native = module
  let away = true
  let wroteOnScreen = -Infinity
  // On the screen the household is synced as after any other change.
  const wrote = (): void => {
    if (away) void afterVoiceWrite(module, () => away)
    else wroteOnScreen = Date.now()
  }
  const made = createCommandBridge({ native: module, db: getDb, busy: () => currentBackupJob() !== null, changed: refresh, isPad: isPadDevice(), eventAdded, wrote })
  bridge = made
  let retry: ReturnType<typeof setTimeout> | null = null
  const cancelRetry = (): void => {
    if (retry !== null) clearTimeout(retry)
    retry = null
  }
  const drain = async (): Promise<void> => {
    await made.drain()
    if (waitingNow() === 0) cancelRetry()
    if (away || retry !== null || waitingNow() === 0) return
    retry = setTimeout(() => {
      retry = null
      // Not `drain`: a command that fails again waits for the next of the other occasions.
      void made.drain()
    }, RETRY_MS)
  }
  setCommandRunner(async (run, envelope) => {
    await made.fromIntent(run, envelope)
    // Not before the answer. What was said earlier is done now too, and what took longer than Siri waited.
    void drain()
  })
  // Siri has stopped asking about an event (SpokenEvent.swift): the card may show it now.
  registerCommandHandler('queue.changed', () => {
    refresh()
    return ''
  })
  // "Change it": the app is on the screen, or comes there now.
  registerCommandHandler('event.form', (payload) => {
    const event = readEventToChange(payload)
    if (event) eventToChange.set(event)
    return ''
  })
  // A start for a command has no screen: then the line above empties the queue. A start with one becomes active.
  // 'inactive' (Control Center, a prompt) is not a return to the foreground.
  const onState = (state: string): void => {
    if (state === 'background') {
      away = true
      cancelRetry()
      if (Date.now() - wroteOnScreen < LEFT_SOON_MS) void afterVoiceWrite(module, () => away)
      wroteOnScreen = -Infinity
    }
    if (state !== 'active' || !away) return
    away = false
    void drain()
  }
  const sub = AppState.addEventListener('change', onState)
  onState(AppState.currentState ?? '')
  const unsubscribe = subscribeBackupJob(() => {
    if (currentBackupJob() === null && !away) void drain()
  })
  return () => {
    cancelRetry()
    sub.remove()
    unsubscribe()
  }
}

/** What a person has to see: the commands to decide about, then the ones that cannot be done. For useSyncExternalStore. */
export const heldCommands = {
  get: (): readonly HeldCommand[] => held,
  subscribe(fn: () => void): () => void {
    listeners.add(fn)
    return () => void listeners.delete(fn)
  },
  /** `step` is the `next` of the answer before, when the person has read it. */
  add: (id: string, step?: HeldStep): ReturnType<CommandBridge['addHeld']> => bridge?.addHeld(id, step, held.find((h) => h.id === id)?.event) ?? Promise.resolve({ done: false, sentence: SAY.failed }),
  discard(id: string): void {
    native?.discard(id)
    refresh()
  },
  /**
   * Around the save of the event form that "Change it" opened. The form writes the event by itself, so the command is marked
   * as started before it. When the app ends in between, the card says that the event may already be there. Throws when the
   * command was done before: then the form must not save.
   */
  async formSaves(id: string): Promise<void> {
    await (await getDb()).tx(async (t) => {
      if (await wasApplied(t, id)) throw new Error(SAY.before)
      await noteStarted(t, id)
    })
  },
  async formSaved(id: string): Promise<void> {
    try {
      await (await getDb()).tx((t) => noteAppliedOutside(t, id))
    } catch (err) {
      // The event is there. The note before it still keeps it from being added again without a question.
      logError('commands', err, { step: 'form-saved' })
    }
    heldCommands.discard(id)
  },
}

/**
 * The commands that have not been done, for the flows that replace or erase the data of this device: such a command was
 * said about the household that goes. The question reads them, and only those are deleted. One that is said later was
 * called saved, and nobody was told that it would go, so it stays.
 */
export const waitingCommands = {
  /** Empty when that cannot be read: then the question does not mention them, and none is deleted. */
  ids(): readonly string[] {
    try {
      return native?.undone() ?? []
    } catch {
      return []
    }
  },
  /**
   * Deletes these. `withAside`: also what could not be done and is only shown, because after an erase nothing that was
   * said may be left. False when something is left.
   */
  clear(ids: readonly string[], { withAside = false } = {}): boolean {
    if (!native) return true
    try {
      const aside = withAside ? native.held().filter((file) => file.place === 'aside').map((file) => file.id) : []
      return native.clear([...ids, ...aside])
    } catch {
      return false
    } finally {
      refresh()
    }
  },
}
