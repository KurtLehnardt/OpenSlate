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
import type { CommandResult, QueueAdvice } from './types'

/** The part of the native module that is used here. Every function answers at once. */
export interface QueueNative {
  claim(run: string): boolean
  /** Ends a run: does with the file what `advice` says and gives `sentence` to Siri, or `lost` when there is no file to keep. */
  finish(run: string, advice: QueueAdvice, sentence: string, lost: string): boolean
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
  now?: () => number
}

export interface CommandBridge {
  /** A command from an intent. Never rejects. */
  fromIntent(run: string, envelope: string): Promise<void>
  /** Does everything that waits, once and in order. Called again meanwhile, it is the same pass. Never rejects. */
  drain(): Promise<void>
  /** A person wants a command that was held back. Resolves what to tell them; `done` is false when it is still held. */
  addHeld(id: string): Promise<{ done: boolean; sentence: string }>
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

export function createCommandBridge({ native, db, busy, changed, isPad, now }: BridgeDeps): CommandBridge {
  /** One run, from the claim to the end. `id` is given for a file of the queue, which must hold the command of its name. */
  async function run(runId: string, input: unknown, opts: { id?: string; allowOld?: boolean } = {}): Promise<CommandResult & { opened: boolean }> {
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
        result = await runCommand(input, { db: guarded, claim: () => native.claim(runId), isPad, allowOld: opts.allowOld, now })
        // What adds something says that it was saved. A question has to be asked again.
        if (blocked && result.queue === 'delete') result = { ...result, outcome: { kind: 'failed', sentence: SAY.busy } }
      }
    } finally {
      try {
        native.finish(runId, result.queue, result.outcome.sentence, SAY.failed)
        if (work !== null) native.endWork(work)
        changed()
      } catch {
        // The native side is gone (a reload in development). The file stays, and the note keeps it from being applied twice.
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

    async addHeld(id) {
      const taken = native.take(id)
      if (!taken) {
        changed()
        return { done: false, sentence: SAY.failed }
      }
      let input: unknown = null
      try {
        // The person is at the device now, and it is unlocked: the rules for a locked one were for when it was said.
        input = { ...JSON.parse(taken.text), locked: false, voiceOnly: false }
      } catch {
        // Not readable: it is set aside.
      }
      const { queue, outcome } = await run(taken.run, input, { id, allowOld: true })
      return { done: queue === 'delete', sentence: queue === 'keep' ? SAY.failed : outcome.sentence }
    },
  }
}
