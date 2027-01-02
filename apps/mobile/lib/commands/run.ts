/**
 * Runs one command: read, understand, find, decide, check the rules, claim, write, note, say
 * (docs/specs/smart-home.md, 4.2, 4.4 and 5).
 *
 * Everything from the first read of the database to the note is one transaction. So a second run of the same id, or a
 * second command that also needs the list Groceries, waits and then sees what the first one wrote. An error anywhere
 * leaves nothing behind.
 *
 * Two things cannot be in it, because they are not our database. What a handler reads of iOS is read `before`. What it
 * writes there comes after: the transaction then ends with the note that the command was started, and a started command is
 * never done again by itself.
 *
 * `runCommand` always ends with a sentence and never rejects, whatever it is given. Nothing that was said is logged, and
 * no message of an error either, because it can quote the text.
 */
import type { Driver } from '../db/driver'
import { createRepos } from '../db/repos'
import { storedDeviceMode } from '../device-mode-store'
import { logInfo, logWarn } from '../logger'
import { generateId } from '../utils'
import { agendaRead } from './agenda'
import { isTooOld, noteApplied, noteAppliedOutside, noteStarted, wasApplied, wasStarted } from './applied'
import { choreDone } from './chores'
import { confirmationToken } from './confirm'
import { dinnerRead } from './dinner'
import { readEnvelope, type ReadEnvelope } from './envelope'
import { eventAdd } from './events'
import { groceryAdd, groceryRead } from './groceries'
import type { Handler } from './handler'
import { RULES, ruleFor, type Verdict } from './rules'
import { REFUSALS, SAY } from './sentences'
import { loadOutLoud } from './settings'
import type { CommandKind, CommandResult, Outcome, QueueAdvice } from './types'
import { within } from './within'

const HANDLERS: Readonly<Record<CommandKind, Handler<any, any, any>>> = {
  'grocery.add': groceryAdd,
  'grocery.read': groceryRead,
  'event.add': eventAdd,
  'agenda.read': agendaRead,
  'dinner.read': dinnerRead,
  'chore.done': choreDone,
}

/**
 * How long iOS may take to save something. With what is read of it before, both can happen in one run, and the native side
 * waits 10 seconds in all, with the start of the app.
 */
export const OUTSIDE_WAIT_MS = 4000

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
  /** Whether this device is an iPad. Only there is a Today screen, and what its dinner tile shows is not in the agenda. */
  isPad: boolean
  /** The ids of new rows. */
  newId?: () => string
  /** A person was asked and wants a command that is older than the queue keeps one. */
  allowOld?: boolean
  /** A person was asked and says that a command that was started (`unsure`) was not done. */
  allowStarted?: boolean
}

type Step = 'understand' | 'open' | 'before' | 'find' | 'rules' | 'claim' | 'write' | 'note' | 'commit'

const failed = (sentence: string, queue: QueueAdvice): CommandResult => ({ outcome: { kind: 'failed', sentence }, wrote: false, queue })

/** Nothing was written this time. What adds something waits in the queue, and `saved` says so. For a question it is null. */
const notNow = (saved: string | null, sentence: string): CommandResult => (saved ? failed(saved, 'keep') : failed(sentence, 'delete'))

/** It may have been done, and it is not done again by itself (section 4.4). */
const unsure = (): CommandResult => ({ ...failed(SAY.unsure, 'ask'), unsure: true })

/**
 * The commands whose write outside of our database has not ended yet. While one is open, "it was not done" cannot be true
 * for sure, so not even a person's word starts it again. When the app ends, the open write ends too.
 */
const writing = new Set<string>()

/** What is still to do after the transaction, with the note that it was done, whenever that is. */
async function writeAfter(db: Driver, id: string, writeOutside: () => Promise<Outcome>, broken: (err: unknown) => void): Promise<CommandResult> {
  const note = async () => {
    try {
      await db.tx((t) => noteAppliedOutside(t, id))
    } catch (err) {
      // It is done. Without the note it still counts as started, so it is not done again.
      broken(err)
    }
  }
  const key = id.toLowerCase()
  writing.add(key)
  const ended = () => void writing.delete(key)
  const written = (async () => writeOutside())()
  // Also when nobody waits for it any more.
  const noted = written.then(note)
  noted.then(ended, ended)
  try {
    const outcome = await within(OUTSIDE_WAIT_MS, written)
    await noted
    return { outcome, wrote: true, queue: 'delete' }
  } catch (err) {
    broken(err)
    return unsure()
  }
}

function claimed(claim: CommandDeps['claim'], id: string): boolean {
  try {
    return claim(id) === true
  } catch {
    return false
  }
}

/** The rule for this device now. `setting` is answered here: what stays `setting` was not allowed. */
async function verdictOf(d: Driver, handler: Handler, { locked, voiceOnly }: ReadEnvelope): Promise<Verdict> {
  const verdict = ruleFor(handler.action, { mode: await storedDeviceMode(d), locked, voiceOnly })
  return verdict === 'setting' && (await loadOutLoud(d)) === 'locked' ? 'allow' : verdict
}

const refuses = (verdict: Verdict): verdict is Exclude<Verdict, 'allow' | 'confirm'> => verdict !== 'allow' && verdict !== 'confirm'

/** What the handler reads outside of our database. null when the command will not need it: `apply` then says why. */
async function readBefore(db: Driver, envelope: ReadEnvelope, handler: Handler, { now, isPad }: { now: number; isPad: boolean }): Promise<{ read: unknown } | null> {
  if (!handler.before) return { read: undefined }
  const repos = createRepos(db)
  const household = await repos.households.get()
  if (!household || refuses(await verdictOf(db, handler, envelope)) || (await wasApplied(db, envelope.id))) return null
  return { read: await handler.before(repos, household, { db, now, isPad, createdAt: envelope.createdAt, timeZone: envelope.timeZone }) }
}

interface Plan {
  handler: Handler
  wanted: unknown
  before: { read: unknown } | null
  saved: string | null
}

/** The transaction. `writeOutside` is what is still to do after it. */
async function apply(
  t: Driver,
  envelope: ReadEnvelope,
  { handler, wanted, before, saved }: Plan,
  deps: Required<CommandDeps>,
  at: (step: Step) => void
): Promise<CommandResult | { writeOutside: () => Promise<Outcome> }> {
  const { id, createdAt, timeZone, command } = envelope
  const over: QueueAdvice = handler.adds ? 'ask' : 'delete'
  at('find')
  if (await wasApplied(t, id)) return { outcome: { kind: 'done', sentence: SAY.before }, wrote: false, queue: 'delete' }
  if (writing.has(id.toLowerCase()) || (!deps.allowStarted && (await wasStarted(t, id)))) return unsure()
  if (handler.adds && !deps.allowOld && isTooOld(createdAt, deps.now())) return failed(SAY.old, 'ask')
  const repos = createRepos(t)
  const household = await repos.households.get()
  if (!household) return notNow(saved, SAY.notSetUp)
  const verdict = await verdictOf(t, handler, envelope)
  const refused = (v: Exclude<Verdict, 'allow'>): CommandResult => ({ outcome: { kind: 'refused', sentence: REFUSALS[v] }, wrote: false, queue: over })
  if (!before) return refuses(verdict) ? refused(verdict) : notNow(saved, SAY.failed)
  const decision = handler.decide(wanted, await handler.find(repos, household, wanted, { db: t, now: deps.now(), isPad: deps.isPad, createdAt, timeZone }, before.read))

  // After the decision, because it can need what was found, and before anything of it is said.
  at('rules')
  if (refuses(verdict)) return refused(verdict)
  // What cannot be done as it was said is set aside. What a person can still complete is not lost.
  if ('outcome' in decision) return { outcome: decision.outcome, wrote: false, queue: decision.nothingHeard ? 'delete' : handler.adds && decision.outcome.kind === 'failed' ? 'aside' : over }
  if (verdict === 'confirm') {
    if (!decision.confirm) return refused(verdict)
    const { sentence, about, event, warns } = decision.confirm
    const token = confirmationToken(id, command.kind, about)
    if (command.confirmed !== token) return { outcome: { kind: 'confirm', sentence, token, ...(event && { event }), ...(warns && { warns }) }, wrote: false, queue: over }
  }

  at('claim')
  if (!claimed(deps.claim, id)) return notNow(saved, SAY.failed)
  at('write')
  if ('writeOutside' in decision) {
    await noteStarted(t, id)
    at('commit')
    return decision
  }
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
  let saved: string | null = null
  /** Never throws: after the commit, a broken clock or log must not turn a command that was done into one that failed. */
  const log = (write: (ms: number | null) => void): void => {
    try {
      write(started === null ? null : clock() - started)
    } catch {
      // The command counts, not its line in the log.
    }
  }
  const broken = (err: unknown): void => log((ms) => logWarn('commands', 'command failed', { kind, step, error: err instanceof Error ? err.name : typeof err, ms }))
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
    // What was not confirmed yet is not added when the app opens: a person is asked then.
    const asks = Object.values(RULES[handler.action]).includes('confirm') && envelope.command.confirmed == null
    saved = handler.adds ? (asks ? SAY.savedToAsk : SAY.saved) : null
    const understood = handler.understand(envelope.command, { createdAt: envelope.createdAt, timeZone: envelope.timeZone })
    // Nothing heard leaves nothing to show a person, so no card. What else cannot be understood is set aside.
    if (!understood.ok) return finish(failed(understood.sentence, understood.sentence === SAY.nothingHeard ? 'delete' : 'aside'))

    step = 'open'
    started = clock()
    const all: Required<CommandDeps> = {
      db: deps.db, claim: deps.claim, now: clock, newId: deps.newId ?? generateId, allowOld: deps.allowOld === true,
      allowStarted: deps.allowStarted === true, isPad: deps.isPad === true,
    }
    const db = await all.db()
    step = 'before'
    const before = await readBefore(db, envelope, handler, { now: all.now(), isPad: all.isPad })
    const plan: Plan = { handler, wanted: understood.wanted, before, saved }
    const applied = await db.tx((t) => apply(t, envelope, plan, all, (s) => void (step = s)))
    if (!('writeOutside' in applied)) return finish(applied)

    step = 'write'
    return finish(await writeAfter(db, envelope.id, applied.writeOutside, broken))
  } catch (err) {
    broken(err)
    // What cannot be understood now cannot be understood later. Everything else is tried again.
    return step === 'understand' ? failed(SAY.unreadable, 'aside') : notNow(saved, SAY.failed)
  }
}
