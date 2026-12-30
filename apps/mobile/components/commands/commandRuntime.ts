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
import { createCommandBridge, type CommandBridge } from '../../lib/commands/bridge'
import { describeHeld, type HeldCommand } from '../../lib/commands/held'
import { SAY } from '../../lib/commands/sentences'
import { getDb } from '../../lib/db/client'
import { commandsModule, setCommandRunner, type CommandsModule } from '../../modules/openslate-commands'

const NONE: readonly HeldCommand[] = []

let native: CommandsModule | null = null
let bridge: CommandBridge | null = null
let held: readonly HeldCommand[] = NONE
let stop: (() => void) | null = null
const listeners = new Set<() => void>()

/** Reads again what a person has to see. The files are few and small. */
function refresh(): void {
  let next: readonly HeldCommand[] = NONE
  try {
    const now = Date.now()
    next = native?.held().map((file) => describeHeld(file, now)) ?? NONE
  } catch {
    // Nothing to show is better than a screen that fails.
  }
  if (JSON.stringify(next) === JSON.stringify(held)) return
  held = next
  for (const fn of [...listeners]) fn()
}

/** Listens for commands and empties the queue now, at each return to the foreground, after each command and after a backup. */
export function startCommandRuntime(module: CommandsModule | null = commandsModule()): void {
  if (stop || !module) return
  native = module
  const made = createCommandBridge({ native: module, db: getDb, busy: () => currentBackupJob() !== null, changed: refresh })
  bridge = made
  setCommandRunner(async (run, envelope) => {
    await made.fromIntent(run, envelope)
    // Not before the answer. What was said earlier is done now too, and what took longer than Siri waited.
    void made.drain()
  })
  // A start for a command has no screen: then the line above empties the queue. A start with one becomes active.
  // 'inactive' (Control Center, a prompt) is not a return to the foreground.
  let away = true
  const onState = (state: string): void => {
    if (state === 'background') away = true
    if (state !== 'active' || !away) return
    away = false
    void made.drain()
  }
  const sub = AppState.addEventListener('change', onState)
  onState(AppState.currentState ?? '')
  const unsubscribe = subscribeBackupJob(() => {
    if (currentBackupJob() === null && !away) void made.drain()
  })
  stop = () => {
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
  add: (id: string): Promise<{ done: boolean; sentence: string }> => bridge?.addHeld(id) ?? Promise.resolve({ done: false, sentence: SAY.failed }),
  discard(id: string): void {
    native?.discard(id)
    refresh()
  },
}

/**
 * The commands that have not been done, for the flows that replace or erase the data of this device. They count them for
 * their question and delete them first: a command was said about the household that goes.
 */
export const waitingCommands = {
  /** 0 when that cannot be read: the question is only shorter then. */
  count(): number {
    try {
      return (native ?? commandsModule())?.count() ?? 0
    } catch {
      return 0
    }
  },
  /** Throws when something is left: it would be added to the household that comes. */
  clear(): void {
    const module = native ?? commandsModule()
    if (module && !module.clear()) throw new Error('The commands that wait could not be deleted. Nothing was changed. Please try again.')
    refresh()
  },
}

/** Forget the runtime (tests). */
export function resetCommandRuntimeForTests(): void {
  stop?.()
  stop = null
  native = null
  bridge = null
  held = NONE
  listeners.clear()
}
