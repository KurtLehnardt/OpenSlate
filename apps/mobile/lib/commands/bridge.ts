/**
 * Between the native queue and the command layer (docs/specs/smart-home.md, 4.2 and 4.4): runs a command that an intent
 * handed over, empties the queue, and does what a person decided about a command that was held back.
 *
 * Who may write is decided by the native side alone (modules/openslate-commands/ios/CommandBridge.swift). Each command
 * that is handed over is a run. `claim` gives it the right to write, and `finish` ends it.
 *
 * NO COMMAND RUNS WHILE THE DATA IS REPLACED OR COPIED. The check is made within the transaction of the command, because a
 * restore, an erase or a join may begin after an earlier one. It asks for the lock of lib/backup/busy.ts. A join takes
 * that lock before it writes `sync.join` and gives it back after it has deleted it, so the lock covers the key. The key
 * itself is not asked: an app that ended during a join leaves it behind, and commands would then wait for ever.
 */
import type { Driver } from '../db/driver'
import { readEnvelope } from './envelope'
import type { HeldFile } from './held'
import { runCommand } from './run'
import { SAY } from './sentences'
import type { CommandResult, EventDraft, Outcome, QueueAdvice } from './types'
import { within } from './within'

/**
 * What Siri has to ask before the command can go on, for the native side (CommandQuestion in CommandBridge.swift). Only
 * texts: `event` is the EventDraft as JSON. It comes back as it was, for the form (./event-form.ts).
 */
export type QueueQuestion = { kind: 'confirm'; token: string; event?: string } | { kind: 'missing'; what: string }

/** The part of the native module that is used here. Every function answers at once. */
export interface QueueNative {
  claim(run: string): boolean
  /**
   * Ends a run: does with the file what `advice` says and gives `sentence` to Siri, or `lost` when there is no file to keep.
   * With `question` the sentence is a question, and Siri sends the command again with the answer. `done`: the command is
   * done, now or in an earlier run. An intent that gives back what it added needs to know that.
   */
  finish(run: string, advice: QueueAdvice, sentence: string, lost: string, question: QueueQuestion | null, done: boolean): boolean
  /** The ids of the commands to do now, in order. */
  waiting(): string[]
  /** Begins a run for one of them, or for one that a person was asked about. null: gone, not readable, or in another run. */
  take(id: string): { run: string; text: string } | null
  held(): HeldFile[]
  discard(id: string): void
  /** The ids of the commands that would still be done: the waiting ones and those that a person is asked about. */
  undone(): string[]
  /** Deletes these, wherever they are, and no other. False when one of them is left. */
  clear(ids: readonly string[]): boolean
  /** Time from iOS to finish something in the background. */
  beginWork(): number
  endWork(id: number): void
}

export interface BridgeDeps {
  native: QueueNative
  /** The database of the app: `getDb` of lib/db/client.ts. */
  db: () => Promise<Driver>
  /** A backup, a restore, an erase or a join is running. */
  busy: () => boolean
  /** A run has ended, so the queue may look different. */
  changed: () => void
  /** Whether this device is an iPad (CommandDeps). */
  isPad: boolean
  /** An event was added: plans the reminders again, because without a screen nothing else does. */
  eventAdded: () => Promise<void>
  /**
   * A command wrote something. Called after the answer and the reminders, and before the time from iOS for this command
   * ends, so that whoever needs more time can ask for it. Not for a command that a person added on the screen.
   */
  wrote?: () => void
  now?: () => number
}

/** What a person has seen by now, so that the next Add may go on: the event that was read out, or that it may be there. */
export interface HeldStep {
  confirmed?: string
  allowStarted?: true
}

export interface CommandBridge {
  /** A command from an intent. Never rejects. */
  fromIntent(run: string, envelope: string): Promise<void>
  /** Does everything that waits, once and in order. Called again meanwhile, it is the same pass. Never rejects. */
  drain(): Promise<void>
  /**
   * A person wants a command that was held back. Resolves what to tell them; `done` is false when it is still held. With
   * `next` the sentence is a question, and Add after it comes with that step. `shown` is the event that the card names:
   * when it is the one that will be added, and there is nothing more to say, Add is the yes to it.
   */
  addHeld(id: string, step?: HeldStep, shown?: EventDraft): Promise<{ done: boolean; sentence: string; next?: HeldStep }>
}

/** How long iOS may take to plan the reminders. The next command of the queue waits for it. */
const REMINDERS_WAIT_MS = 5000

const sameEvent = (a: EventDraft, b: EventDraft): boolean => a.title === b.title && a.start === b.start && a.end === b.end && a.allDay === b.allDay

function questionOf(outcome: Outcome): QueueQuestion | null {
  if (outcome.kind === 'missing') return { kind: 'missing', what: outcome.what }
  if (outcome.kind !== 'confirm') return null
  return { kind: 'confirm', token: outcome.token, ...(outcome.event && { event: JSON.stringify(outcome.event) }) }
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

function isEvent(input: unknown): boolean {
  const read = readEnvelope(input)
  return read.ok && read.envelope.command.kind === 'event.add'
}

export function createCommandBridge({ native, db, busy, changed, isPad, eventAdded, wrote, now }: BridgeDeps): CommandBridge {
  /** One run, from the claim to the end. `id` is given for a file of the queue, which must hold the command of its name. */
  async function run(runId: string, input: unknown, opts: { id?: string; allowOld?: boolean; allowStarted?: boolean } = {}): Promise<CommandResult & { opened: boolean }> {
    let work: number | null = null
    let opened = true
    let blocked = false
    let result: CommandResult = { outcome: { kind: 'failed', sentence: SAY.failed }, wrote: false, queue: 'keep' }
    try {
      work = native.beginWork()
    } catch {
      // Without extra time it is only more likely that iOS stops the app before the end.
    }
    try {
      const read = opts.id === undefined ? null : readEnvelope(input)
      if (read?.ok && !same(read.envelope.id, opts.id!)) {
        result = { outcome: { kind: 'failed', sentence: SAY.unreadable }, wrote: false, queue: 'aside' }
      } else {
        const guarded = async (): Promise<Driver> => {
          opened = false
          const d = await db()
          opened = true
          return {
            ...d,
            tx: (fn) =>
              d.tx((t) => {
                blocked = busy()
                if (blocked) throw new Error('busy')
                return fn(t)
              }),
          }
        }
        result = await runCommand(input, { db: guarded, claim: () => native.claim(runId), isPad, allowOld: opts.allowOld, allowStarted: opts.allowStarted, now })
        // What adds something says that it was saved. A question has to be asked again. An event that went into a calendar of
        // iOS was added, also when the note after it was blocked: "Please try again" would make a second one.
        if (blocked && result.queue === 'delete' && !result.wrote) result = { ...result, outcome: { kind: 'failed', sentence: SAY.busy } }
      }
    } finally {
      try {
        native.finish(runId, result.queue, result.outcome.sentence, SAY.failed, questionOf(result.outcome), result.outcome.kind === 'done')
        changed()
      } catch {
        // The native side is gone (a reload in development). The file stays, and the note keeps it from being applied twice.
      }
      // After the answer, and still within the time that iOS gives.
      if (result.wrote && isEvent(input)) await within(REMINDERS_WAIT_MS, eventAdded()).catch(() => undefined)
      try {
        // Only a person at the screen may add an old command (addHeld).
        if (result.wrote && !opts.allowOld) wrote?.()
      } catch {
        // The household is synced later, by the next normal run.
      }
      try {
        if (work !== null) native.endWork(work)
      } catch {
        // As above.
      }
    }
    return { ...result, opened }
  }

  async function drainAll(): Promise<void> {
    /** Each command once per pass, whatever becomes of it: one that is kept must not come round again and again. */
    const seen = new Set<string>()
    for (;;) {
      const next = native.waiting().filter((id) => !seen.has(id))
      if (next.length === 0) return
      for (const id of next) {
        if (busy()) return
        seen.add(id)
        const taken = native.take(id)
        // The others need the same database, and each try to open it takes time.
        if (taken && !(await run(taken.run, taken.text, { id })).opened) return
      }
    }
  }

  let draining: Promise<void> | null = null
  const drain = (): Promise<void> => {
    draining ??= drainAll()
      .catch(() => undefined) // The native side is gone.
      .finally(() => {
        draining = null
        changed()
      })
    return draining
  }

  return {
    drain,

    async fromIntent(runId, envelope) {
      try {
        await run(runId, envelope)
      } catch {
        // Nothing of run() rejects. The time limit of Swift would end it.
      }
    },

    async addHeld(id, step = {}, shown) {
      for (let given = step; ; ) {
        const taken = native.take(id)
        if (!taken) {
          changed()
          return { done: false, sentence: SAY.failed }
        }
        let input: unknown = null
        try {
          const envelope = JSON.parse(taken.text)
          // The person is at the device now, and it is unlocked: the rules for a locked one were for when it was said.
          input = { ...envelope, locked: false, voiceOnly: false, ...(given.confirmed && { command: { ...envelope.command, confirmed: given.confirmed } }) }
        } catch {
          // Not readable: it is set aside.
        }
        const { queue, outcome, unsure } = await run(taken.run, input, { id, allowOld: true, allowStarted: given.allowStarted })
        if (unsure) return { done: false, sentence: SAY.maybeThere, next: { ...given, allowStarted: true } }
        if (outcome.kind !== 'confirm') return { done: queue === 'delete', sentence: queue === 'keep' ? SAY.failed : outcome.sentence }
        const next = { ...given, confirmed: outcome.token }
        const wasShown = shown !== undefined && outcome.event !== undefined && sameEvent(shown, outcome.event) && !outcome.warns
        // Asked again after a yes, something has changed in between: then the new sentence has to be read.
        if (given.confirmed || !wasShown) return { done: false, sentence: outcome.sentence, next }
        given = next
      }
    },
  }
}
