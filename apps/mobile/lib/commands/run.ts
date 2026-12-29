/**
 * Runs one command: read, understand, find, decide, check the rules, claim, write, note, say
 * (docs/specs/smart-home.md, 4.2, 4.4 and 5).
 *
 * Everything from the first read of the database to the note is one transaction. So a second run of the same id, or a
 * second command that also needs the list Groceries, waits and then sees what the first one wrote. An error anywhere
 * leaves nothing behind.
 *
 * `runCommand` always ends with a sentence and never throws. Nothing that was said is logged, and no message of an error
 * either, because it can quote the text.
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

type Step = 'open' | 'find' | 'rules' | 'claim' | 'write' | 'note' | 'commit'

const failed = (sentence: string, queue: QueueAdvice): CommandResult => ({ outcome: { kind: 'failed', sentence }, wrote: false, queue })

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
  /** What becomes of the command when nothing was written this time. */
  const later: QueueAdvice = handler.adds ? 'keep' : 'delete'
  const repos = createRepos(t)
  const household = await repos.households.get()
  if (!household) return failed(SAY.notSetUp, later)
  const decision = handler.decide(wanted, await handler.find(repos, household, wanted))

  // After the decision, because it can need what was found, and before anything of it is said.
  at('rules')
  const verdict = ruleFor(handler.action, { mode: await storedDeviceMode(t), locked, voiceOnly })
  if (verdict !== 'allow') return { outcome: { kind: 'refused', sentence: REFUSALS[verdict] }, wrote: false, queue: 'delete' }
  if ('outcome' in decision) return { outcome: decision.outcome, wrote: false, queue: 'delete' }

  at('claim')
  if (!claimed(deps.claim, id)) return failed(SAY.failed, later)
  at('write')
  const outcome = await decision.write({ repos, household, newId: deps.newId })
  at('note')
  await noteApplied(t, id, deps.now())
  at('commit')
  return { outcome, wrote: true, queue: 'delete' }
}

/** `input` is an Envelope (./types.ts) or its JSON text, from another process and therefore not trusted. */
export async function runCommand(input: unknown, deps: CommandDeps): Promise<CommandResult> {
  const all: Required<CommandDeps> = { now: Date.now, newId: generateId, allowOld: false, ...deps }
  const started = all.now()
  let kind: CommandKind | 'unread' = 'unread'
  let step: Step = 'open'
  const finish = (result: CommandResult): CommandResult => {
    logInfo('commands', 'command', { kind, outcome: result.outcome.kind, ms: all.now() - started })
    return result
  }

  const read = readEnvelope(input)
  if (!read.ok) return finish(failed(read.reason === 'unknown' ? SAY.unknownCommand : SAY.unreadable, 'aside'))
  const { envelope } = read
  kind = envelope.command.kind
  const handler: Handler = HANDLERS[kind]
  const understood = handler.understand(envelope.command)
  if (!understood.ok) return finish(failed(understood.sentence, 'aside'))

  try {
    const db = await all.db()
    return finish(await db.tx((t) => apply(t, envelope, handler, understood.wanted, all, (s) => void (step = s))))
  } catch (err) {
    logWarn('commands', 'command failed', { kind, step, error: err instanceof Error ? err.name : typeof err, ms: all.now() - started })
    return failed(SAY.failed, handler.adds ? 'keep' : 'delete')
  }
}
