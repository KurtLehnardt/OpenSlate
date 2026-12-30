/**
 * JS side of the commands that Swift hands over (App Intents: Siri and Shortcuts), iOS only.
 *
 * index.ts of the app calls startCommands() while the bundle loads, outside of React. So a command is answered
 * without a screen: iOS starts the app in the background for an intent, and no component is ever mounted then.
 * A handler must therefore not need React, a hook or a context.
 *
 * It imports no Expo module directly, because the app entry loads it before the startup guard
 * (lib/startup/native-startup.test.ts).
 */

import type { QueueNative } from '../../lib/commands/bridge'
import { lastMark, mark } from '../../lib/startup/trace'

/** `payload` is what the intent sent, JSON or empty. The answer is the text for the intent. */
export type CommandHandler = (payload: string) => string | Promise<string>
/** Runs a command of the command layer and ends the run itself, with `finish`. Never rejects. */
export type CommandRunner = (run: string, envelope: string) => Promise<void>

/** `unknown`: no handler for this kind. `failed`: the handler threw. An error's text stays here, it can hold household data. */
export type CommandFailure = 'unknown' | 'failed'

export interface CommandRequest {
  id: string
  kind: string
  payload: string
}

/** The kind of request that holds a command of the command layer (ios/SpokenCommand.swift). */
const COMMAND = 'command'

/** The queue and the claims are described in lib/commands/bridge.ts, the only file that uses them. */
export interface CommandsModule extends QueueNative {
  addListener(event: 'onCommand', listener: (request: CommandRequest) => void): { remove(): void }
  /** False when Swift no longer waits (time limit). */
  answer(id: string, text: string): boolean
  fail(id: string, code: CommandFailure): boolean
}

const handlers = new Map<string, CommandHandler>()
let runner: CommandRunner | null = null
let started = false

/** Adds the handler for a kind of command. A later one for the same kind replaces it. */
export function registerCommandHandler(kind: string, handler: CommandHandler): void {
  handlers.set(kind, handler)
}

/** Who runs the commands of the command layer: components/commands/commandRuntime.ts. Without one they fail, and stay in the queue. */
export function setCommandRunner(next: CommandRunner): void {
  runner = next
}

async function run(native: CommandsModule, { id, kind, payload }: CommandRequest): Promise<void> {
  try {
    if (kind === COMMAND && runner) return await runner(id, payload)
    const handler = handlers.get(kind)
    if (!handler) {
      native.fail(id, 'unknown')
      return
    }
    let text: string
    try {
      text = await handler(payload)
    } catch {
      native.fail(id, 'failed')
      return
    }
    native.answer(id, text)
  } catch {
    // The native side is gone (a reload in development). Swift's time limit ends the command.
  }
}

/** The native module, or null when this build does not contain it (Expo Go, Android, web, tests). */
export function commandsModule(): CommandsModule | null {
  try {
    return (require('expo') as typeof import('expo')).requireOptionalNativeModule<CommandsModule>('OpenSlateCommands')
  } catch {
    return null
  }
}

/** Listens for commands. Register the handlers first: commands that waited arrive right after this. Never throws. */
export function startCommands(native: CommandsModule | null = commandsModule()): void {
  if (started || !native) return
  try {
    native.addListener('onCommand', (request) => {
      // No step since the bundle loaded, so there is no view yet. Without this line the startup trace of a start for
      // a command would look like a start that got stuck.
      if (lastMark() === 'router-entry-loaded') mark('command', 'started for a command, no view yet')
      void run(native, request)
    })
    started = true
  } catch {
    // Without a listener every command ends at Swift's time limit. The app itself is not affected.
  }
}

/**
 * For the test intent (app-target/OpenSlateTestIntent.swift), which only a build with OPENSLATE_TEST_INTENT=1
 * contains. In any other build nothing asks for these kinds.
 */
export const TEST_WORD = 'pineapple'
registerCommandHandler('test.word', () => TEST_WORD)
registerCommandHandler('test.throw', () => {
  throw new Error('test')
})
registerCommandHandler('test.late', () => new Promise((resolve) => setTimeout(() => resolve(TEST_WORD), 4_000)))
