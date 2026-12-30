/** What a kind of command brings with it. ./run.ts does everything that is the same for all. */
import type { Driver } from '../db/driver'
import type { Repos } from '../db/repos/types'
import type { HouseholdRecord } from '../db/rows'
import type { Action } from './rules'
import type { EventDraft, Outcome } from './types'

/** When and where it was said, for words such as "tomorrow at three". Both are checked. */
export interface SaidAt {
  createdAt: string
  timeZone: string
}

export interface FindContext extends SaidAt {
  /** The transaction, for the settings in kv. In `before` it is the database itself. */
  db: Driver
  isPad: boolean
  /** Milliseconds since 1970. It can be much later than `createdAt`, for a command that waited. */
  now: number
}

export interface WriteContext {
  /** The repositories of the transaction: the same ones that the screens write through. */
  repos: Repos
  household: HouseholdRecord
  newId: () => string
}

/** What a person is asked before the write, where the rules want that. */
export interface Confirmation {
  sentence: string
  /** Everything that the yes is about. If any of it is different the next time, the person is asked again. */
  about: unknown
  event?: EventDraft
  warns?: true
}

/**
 * An answer, or something to write. Nothing is written before `write` or `writeOutside` is called, and that is after the
 * confirmation and the claim. `writeOutside` is for what is not our database, such as a calendar of iOS: it runs after
 * the transaction in which the command was marked as started. ./run.ts waits for it only for some seconds, and writes the
 * note that it was done also when it ends later.
 */
export type Decision =
  /** `nothingHeard`: no words that a card could show, so its file is deleted. */
  | { outcome: Outcome; nothingHeard?: boolean }
  | { write: (context: WriteContext) => Promise<Outcome>; confirm?: Confirmation }
  | { writeOutside: () => Promise<Outcome>; confirm?: Confirmation }

export interface Handler<Wanted = unknown, Found = unknown, Before = unknown> {
  /** The row of the rules table. */
  action: Action
  /** It only adds, so it may wait in the queue. A question, a change and a delete are over when they were not done at once. */
  adds: boolean
  /** Checks the values, which come from another process, and turns what was said into what is wanted. No database. */
  understand(command: Record<string, unknown>, said: SaidAt): { ok: true; wanted: Wanted } | { ok: false; sentence: string }
  /**
   * Reads what is not in our database, before the transaction: within it, a calendar of iOS that is slow would hold up the
   * whole app. Not called when the rules refuse the command.
   */
  before?(repos: Repos, household: HouseholdRecord, context: FindContext): Promise<Before>
  /** Reads what the command is about. Writes nothing. */
  find(repos: Repos, household: HouseholdRecord, wanted: Wanted, context: FindContext, before: Before): Promise<Found>
  decide(wanted: Wanted, found: Found): Decision
}
