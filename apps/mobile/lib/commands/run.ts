/**
 * Runs one command: read, understand, find, decide, check the rules, claim, write, note, say
 * (docs/specs/smart-home.md, 4.2, 4.4 and 5).
 *
 * Everything from the first read of the database to the note is one transaction. So a second run of the same id, or a
 * second command that also needs the list Groceries, waits and then sees what the first one wrote. An error anywhere
 * leaves nothing behind.
 *
 * `runCommand` always ends with a sentence and never rejects, whatever it is given. Nothing that was said is logged, and
 * no message of an error either, because it can quote the text.
 */
import type { Driver } from '../db/driver'
import { createRepos } from '../db/repos'
import { storedDeviceMode } from '../device-mode-store'
import { logInfo, logWarn } from '../logger'
import { generateId } from '../utils'
import { isTooOld, noteApplied, wasApplied } from './applied'
import { readEnvelope, type ReadEnvelope } from './envelope'
import { groceryAdd, groceryRead } from './groceries'
import type { Handler } from './handler'
import { ruleFor } from './rules'
import { REFUSALS, SAY } from './sentences'
import type { CommandKind, CommandResult, QueueAdvice } from './types'

const HANDLERS: Readonly<Record<CommandKind, Handler<any, any>>> = {
  'grocery.add': groceryAdd,
  'grocery.read': groceryRead,
}

export interface CommandDeps {
  /** The database of the app: `getDb` of lib/db/client.ts. */
  db: () => Promise<Driver>
  /**
   * Asks the native side for this command, directly before the write. Only `true` lets it be written. It gets the id as
   * it was sent. It must answer at once and not with a promise: it runs within the transaction, where waiting would hold
   * up the whole app, and where only the write itself comes after it.
   */
  claim: (id: string) => boolean
  /** Milliseconds since 1970. */
  now?: () => number
  /** The ids of new rows. */
  newId?: () => string
  /** A person was asked and wants a command that is older than the queue keeps one. */
  allowOld?: boolean
}

type Step = 'understand' | 'open' | 'find' | 'rules' | 'claim' | 'write' | 'note' | 'commit'

const failed = (sentence: string, queue: QueueAdvice): CommandResult => ({ outcome: { kind: 'failed', sentence }, wrote: false, queue })

/** Nothing was written this time. What adds something waits in the queue, and the sentence says so. */
const notNow = (adds: boolean, sentence: string): CommandResult => (adds ? failed(SAY.saved, 'keep') : failed(sentence, 'delete'))

function claimed(claim: CommandDeps['claim'], id: string): boolean {
  try {
    return claim(id) === true
  } catch {
    return false
  }
}

async function apply(
  t: Driver,
  { id, createdAt, locked, voiceOnly }: ReadEnvelope,
  handler: Handler,
  wanted: unknown,
  deps: Required<CommandDeps>,
  at: (step: Step) => void
): Promise<CommandResult> {
  at('find')
  if (await wasApplied(t, id)) return { outcome: { kind: 'done', sentence: SAY.before }, wrote: false, queue: 'delete' }
  if (handler.adds && !deps.allowOld && isTooOld(createdAt, deps.now())) return failed(SAY.old, 'ask')
  const repos = createRepos(t)
  const household = await repos.households.get()
  if (!household) return notNow(handler.adds, SAY.notSetUp)
  const decision = handler.decide(wanted, await handler.find(repos, household, wanted))

  // After the decision, because it can need what was found, and before anything of it is said.
  at('rules')
  const verdict = ruleFor(handler.action, { mode: await storedDeviceMode(t), locked, voiceOnly })
  if (verdict !== 'allow') {
    return { outcome: { kind: 'refused', sentence: REFUSALS[verdict] }, wrote: false, queue: handler.adds ? 'ask' : 'delete' }
  }
  if ('outcome' in decision) return { outcome: decision.outcome, wrote: false, queue: 'delete' }

  at('claim')
  if (!claimed(deps.claim, id)) return notNow(handler.adds, SAY.failed)
  at('write')
  const outcome = await decision.write({ repos, household, newId: deps.newId })
  at('note')
  await noteApplied(t, id)
  at('commit')
  return { outcome, wrote: true, queue: 'delete' }
}

/** `input` is an Envelope (./types.ts) or its JSON text, from another process and therefore not trusted. */
export async function runCommand(input: unknown, deps: CommandDeps): Promise<CommandResult> {
  const clock = (): number => (deps?.now ?? Date.now)()
  let started: number | null = null
  let kind: CommandKind | 'unread' = 'unread'
  let step: Step = 'understand'
  let adds = false
  /** Never throws: after the commit, a broken clock or log must not turn a command that was done into one that failed. */
  const log = (write: (ms: number | null) => void): void => {
    try {
      write(started === null ? null : clock() - started)
    } catch {
      // The command counts, not its line in the log.
    }
  }
  const finish = (result: CommandResult): CommandResult => {
    log((ms) => logInfo('commands', 'command', { kind, outcome: result.outcome.kind, ms }))
    return result
  }

  try {
    const read = readEnvelope(input)
    if (!read.ok) return finish(failed(read.reason === 'unknown' ? SAY.unknownCommand : SAY.unreadable, 'aside'))
    const { envelope } = read
    kind = envelope.command.kind
    const handler: Handler = HANDLERS[kind]
    adds = handler.adds
    const understood = handler.understand(envelope.command, { createdAt: envelope.createdAt, timeZone: envelope.timeZone })
    // Nothing heard leaves nothing to show a person, so no card. What else cannot be understood is set aside.
    if (!understood.ok) return finish(failed(understood.sentence, understood.sentence === SAY.nothingHeard ? 'delete' : 'aside'))

    step = 'open'
    started = clock()
    const all: Required<CommandDeps> = {
      db: deps.db, claim: deps.claim, now: clock, newId: deps.newId ?? generateId, allowOld: deps.allowOld === true,
    }
    const db = await all.db()
    return finish(await db.tx((t) => apply(t, envelope, handler, understood.wanted, all, (s) => void (step = s))))
  } catch (err) {
    log((ms) => logWarn('commands', 'command failed', { kind, step, error: err instanceof Error ? err.name : typeof err, ms }))
    // What cannot be understood now cannot be understood later. Everything else is tried again.
    return step === 'understand' ? failed(SAY.unreadable, 'aside') : notNow(adds, SAY.failed)
  }
}
