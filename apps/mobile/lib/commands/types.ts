/**
 * The command layer (docs/specs/smart-home.md, section 5): Siri, a widget and later platforms hand over one typed
 * command and say the sentence that comes back. The rules, the matching and the words are here and nowhere else.
 *
 * This folder is plain TypeScript. It imports no React, no hook, no component and no screen, and it has no SQL of its
 * own (static.test.ts).
 */

export const COMMAND_VERSION = 1

/** Every command there is. A new one also needs a handler (./run.ts). */
export const COMMAND_KINDS = ['grocery.add', 'grocery.read'] as const
export type CommandKind = (typeof COMMAND_KINDS)[number]

export type Command =
  /** `items` is what was said or typed: "milk, eggs and bread". */
  { kind: 'grocery.add'; items: string } | { kind: 'grocery.read' }

/** Where a command comes from. */
export const COMMAND_SOURCES = ['siri', 'shortcuts', 'widget', 'app'] as const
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

/** `choose`, `confirm` and `open` are for the commands that follow (section 5). Every one has a sentence to say. */
export type Outcome =
  | { kind: 'done' | 'answer'; sentence: string }
  | { kind: 'choose'; sentence: string; options: { id: string; label: string }[] }
  | { kind: 'confirm'; sentence: string; token: string }
  | { kind: 'open'; sentence: string; route: string }
  | { kind: 'refused' | 'failed'; sentence: string }

/**
 * What to do with the command's file in the queue (section 4.4):
 * - `delete`: it is finished, now or in an earlier run;
 * - `keep`: nothing was written, and a later run does it. The sentence says that it was saved. The native side must let the
 *   command be claimed again;
 * - `ask`: it adds something, and it is too old to be done silently (after a person agreed, run it with `allowOld`) or a
 *   rule refused it. It is not lost: a person decides in the app;
 * - `aside`: it can never be done as it is.
 */
export type QueueAdvice = 'delete' | 'keep' | 'ask' | 'aside'

export interface CommandResult {
  outcome: Outcome
  /** This run wrote something. False for a question, and for a command that was applied before. */
  wrote: boolean
  queue: QueueAdvice
}
