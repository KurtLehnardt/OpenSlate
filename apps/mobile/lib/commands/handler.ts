/** What a kind of command brings with it. ./run.ts does everything that is the same for all. */
import type { Repos } from '../db/repos/types'
import type { HouseholdRecord } from '../db/rows'
import type { Action } from './rules'
import type { Outcome } from './types'

/** When and where it was said, for words such as "tomorrow at three". Both are checked. */
export interface SaidAt {
  createdAt: string
  timeZone: string
}

export interface WriteContext {
  /** The repositories of the transaction: the same ones that the screens write through. */
  repos: Repos
  household: HouseholdRecord
  newId: () => string
}

/** An answer, or something to write. Nothing is written before `write` is called, and that is after the claim. */
export type Decision = { outcome: Outcome } | { write: (context: WriteContext) => Promise<Outcome> }

export interface Handler<Wanted = unknown, Found = unknown> {
  /** The row of the rules table. */
  action: Action
  /** It only adds, so it may wait in the queue. A question, a change and a delete are over when they were not done at once. */
  adds: boolean
  /** Checks the values, which come from another process, and turns what was said into what is wanted. No database. */
  understand(command: Record<string, unknown>, said: SaidAt): { ok: true; wanted: Wanted } | { ok: false; sentence: string }
  /** Reads what the command is about. Writes nothing. */
  find(repos: Repos, household: HouseholdRecord, wanted: Wanted): Promise<Found>
  decide(wanted: Wanted, found: Found): Decision
}
