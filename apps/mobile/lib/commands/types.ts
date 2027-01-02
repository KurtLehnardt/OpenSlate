/**
 * The command layer (docs/specs/smart-home.md, section 5): Siri, a widget and later platforms hand over one typed
 * command and say the sentence that comes back. The rules, the matching and the words are here and nowhere else.
 *
 * This folder is plain TypeScript. It imports no React, no hook, no component and no screen, and it has no SQL of its
 * own (static.test.ts).
 */

export const COMMAND_VERSION = 1

/** Every command there is. A new one also needs a handler (./run.ts). */
export const COMMAND_KINDS = ['grocery.add', 'grocery.read', 'event.add', 'agenda.read', 'dinner.read', 'chore.done'] as const
export type CommandKind = (typeof COMMAND_KINDS)[number]

/** The `token` of the `confirm` that a person said yes to. Without it, or with another one, the command asks. */
interface Confirmed {
  confirmed?: string
}

export type Command =
  /** `items` is what was said or typed: "milk, eggs and bread". */
  | { kind: 'grocery.add'; items: string }
  | { kind: 'grocery.read' }
  /** `text` is what was said: "dentist tomorrow at three". The answer to a `missing` is added to it after a comma. */
  | ({ kind: 'event.add'; text: string } & Confirmed)
  /**
   * The same from separate values. `start` and `end` are a day ('2027-05-03'), a time on the clock of the household
   * ('2027-05-03T15:00'), or an instant with its zone ('2027-05-03T19:00:00Z'). A day alone is an all-day event, and the
   * `end` of an all-day event is its last day.
   */
  | ({ kind: 'event.add'; title: string; start: string; end?: string; allDay?: boolean } & Confirmed)
  /** What is on today, and what is for dinner today: the day of the household when it was asked. */
  | { kind: 'agenda.read' }
  | { kind: 'dinner.read' }
  /** The ids of the chore and of the person who did it, on the household's day when it was said. Alexa finds both by name (10.5). */
  | { kind: 'chore.done'; chore: string; member: string }

/** Where a command comes from. */
export const COMMAND_SOURCES = ['siri', 'shortcuts', 'widget', 'app', 'alexa'] as const
export type CommandSource = (typeof COMMAND_SOURCES)[number]

/** What the native side sends, as an object or as its JSON text. Nothing in it is trusted (./envelope.ts). */
export interface Envelope {
  version: typeof COMMAND_VERSION
  /** A new random UUID for each command. The same id is never applied twice (./applied.ts). */
  id: string
  command: Command
  /** When it was said: ISO 8601 with a zone, such as 2026-12-29T15:04:05Z. */
  createdAt: string
  /** The time zone of the device, such as America/New_York. */
  timeZone: string
  source: CommandSource
  /** Whether the device is locked. null or absent: not known, which counts as locked. */
  locked?: boolean | null
  /** Whether the answer is only heard, as on a HomePod. null or absent: not known. It matters only on a locked device (./rules.ts). */
  voiceOnly?: boolean | null
}

/** What will be added, in the form of the event form: wall-clock strings of the household, an all-day event until 23:59:59. */
export interface EventDraft {
  title: string
  start: string
  end: string
  allDay: boolean
}

/**
 * Every one has a sentence to say. `choose` and `open` are for the commands that follow (section 5).
 *
 * `confirm`: nothing was written. After a yes, the same command comes again, with the same id and with `token` as its
 * `confirmed`. `event` is what the form shows when a person wants to change it first. `warns`: the sentence says more than
 * the event, which a person has to know: it has passed, it goes into another calendar, or its times are of another zone.
 * `missing`: nothing was written, because something was not said. For `title`, `day` and `time` the answer goes behind the
 * text, after a comma. For `again` the whole text is said anew.
 */
export type Outcome =
  | { kind: 'done' | 'answer'; sentence: string }
  | { kind: 'choose'; sentence: string; options: { id: string; label: string }[] }
  | { kind: 'confirm'; sentence: string; token: string; event?: EventDraft; warns?: true }
  | { kind: 'missing'; sentence: string; what: 'title' | 'day' | 'time' | 'again' }
  | { kind: 'open'; sentence: string; route: string }
  | { kind: 'refused' | 'failed'; sentence: string }

/**
 * What to do with the command's file in the queue (section 4.4):
 * - `delete`: it is finished, now or in an earlier run;
 * - `keep`: nothing was written, and a later run does it. The sentence says that it was saved. The native side must let the
 *   command be claimed again;
 * - `ask`: it adds something, and it is too old to be done silently (after a person agreed, run it with `allowOld`), a
 *   rule refused it, it is not confirmed or not complete yet, or it may have been done already (`unsure`). It is not lost:
 *   a person decides in the app;
 * - `aside`: it can never be done as it is.
 */
export type QueueAdvice = 'delete' | 'keep' | 'ask' | 'aside'

export interface CommandResult {
  outcome: Outcome
  /** This run wrote something. False for a question, and for a command that was applied before. */
  wrote: boolean
  queue: QueueAdvice
  /**
   * The command was started before and nobody knows whether it was done: "Was this added?" (section 4.4). It is only done
   * again with `allowStarted`, after a person said that it was not.
   */
  unsure?: true
}
