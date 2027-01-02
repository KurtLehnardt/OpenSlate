/**
 * Keeps the server for Alexa and this device in step while the app is on the screen (docs/specs/smart-home.md, 10.5). Every
 * few seconds it asks what was said, does it, and says that it was done. The copy goes along when it has changed.
 *
 * A command is reported only after it was done or can never be done. When the app ends in between, it comes again, and the
 * command layer knows its id (lib/commands/applied.ts). So nothing is lost and nothing is done twice.
 *
 * No React, no timer of the system and no network of its own: everything is passed in.
 */
import type { AlexaCommand, AlexaSnapshot } from '@skylite/shared'
import type { AlexaClient, AlexaProblem } from './client'
import type { HouseholdSnapshot } from './snapshot'
import type { AlexaConnection } from './token'

/** How often it asks. Somebody who says "add milk" sees it on the wall within this time. */
export const ASK_MS = 20_000
/** A change waits this long for the next one. */
export const PAUSE_MS = 2_000
/** After the start and each return to the screen nothing is built for this long, while the screen is drawn. */
export const RETURN_MS = 4_000
/** When the server does not answer, it is asked less often. */
export const LONGEST_WAIT_MS = 5 * 60_000
/** Commands that bring others: so many requests follow each other at once. */
const ROUNDS = 4

/** The tables that the copy is made from. */
export const SNAPSHOT_TABLES: readonly string[] = [
  'households', 'members', 'lists', 'list_items', 'list_sections', 'meals', 'meal_series', 'tasks', 'task_members', 'task_completions',
]

export interface AlexaState {
  /** null until the Keychain was read. */
  connected: boolean | null
  /** `refused`: another device was connected instead, or the server has forgotten this one. */
  problem: AlexaProblem | 'failed' | null
  /** When the server answered last, in this run of the app. */
  lastAt: number | null
}

export interface AlexaSyncDeps {
  client: AlexaClient
  connection: {
    read(): Promise<AlexaConnection | null>
    save(connection: AlexaConnection): Promise<void>
    remove(): Promise<void>
  }
  build(): Promise<HouseholdSnapshot | null>
  /** The household's day now, by the time zone of the last copy. */
  dayNow(timeZone: string): string
  /** False when it has to come again later. Never rejects. */
  run(command: AlexaCommand): Promise<boolean>
  /** A backup, a restore, an erase or a join runs. */
  busy(): boolean
  now(): number
  /** Where a failure is noted. It gets the class of the error only. */
  failed(step: string, err: unknown): void
}

export interface AlexaSync {
  /** The app is on the screen. */
  start(): void
  /** It has left it. */
  stop(): void
  /** Something of the copy has changed. */
  changed(): void
  /** The Keychain may be another one: after a restore, an erase and a join. */
  reload(): Promise<void>
  connect(code: string): Promise<AlexaProblem | 'failed' | null>
  disconnect(): Promise<boolean>
  state: { get(): AlexaState; subscribe(listener: () => void): () => void }
}

export function createAlexaSync({ client, connection, build, dayNow, run, busy, now, failed }: AlexaSyncDeps): AlexaSync {
  let state: AlexaState = { connected: null, problem: null, lastAt: null }
  const listeners = new Set<() => void>()
  const show = (next: AlexaState): void => {
    if (next.connected === state.connected && next.problem === state.problem && next.lastAt === state.lastAt) return
    state = next
    for (const listener of [...listeners]) listener()
  }

  let held: AlexaConnection | null = null
  let loaded = false
  let onScreen = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let dueAt = Infinity
  let quietUntil = 0
  let failures = 0
  /** The copy has to be made again. */
  let stale = true
  let built: HouseholdSnapshot | null = null
  /** The copy that the server has. */
  let sent: string | null = null
  /** Done here, and the server does not know it yet. */
  const done = new Set<string>()
  /** One thing at a time: a request, a connect or a disconnect. */
  let queue: Promise<unknown> = Promise.resolve()
  const alone = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return next
  }

  const hold = (next: AlexaConnection | null): void => {
    held = next
    sent = null
    stale = true
    failures = 0
    done.clear()
  }

  async function load(): Promise<void> {
    if (loaded) return
    const before = held
    hold(await connection.read())
    loaded = true
    show({ connected: held !== null, problem: null, lastAt: null })
    // The Keychain was emptied by a restore or an erase. The server still has the copy.
    if (before && !held) await client.unlink(before.token)
  }

  async function forget(): Promise<void> {
    hold(null)
    await connection.remove()
  }

  const wake = (ms: number): void => {
    if (!onScreen) return
    const at = Math.max(now() + ms, quietUntil)
    if (timer !== null) {
      if (dueAt <= at) return
      clearTimeout(timer)
    }
    dueAt = at
    timer = setTimeout(() => {
      timer = null
      void alone(tick).then(wake, (err) => {
        failed('tick', err)
        wake(LONGEST_WAIT_MS)
      })
    }, Math.max(0, at - now()))
  }

  /** The copy, made again when it has to be. null when there is no household, or another one than the parent connected. */
  async function copy(mine: AlexaConnection): Promise<AlexaSnapshot | null> {
    if (stale || !built || dayNow(built.snapshot.timeZone) !== built.day) {
      stale = false
      try {
        built = await build()
      } catch (err) {
        stale = true
        throw err
      }
    }
    return built?.household === mine.household ? built.snapshot : null
  }

  /** One request, and what came with it. Gives back whether another one has to follow at once. */
  async function ask(mine: AlexaConnection): Promise<boolean | AlexaProblem> {
    const snapshot = await copy(mine)
    if (!snapshot) {
      // Another household is on this device now. Nothing of it may go to a server that a parent of the old one connected.
      await client.unlink(mine.token)
      await forget()
      return 'refused'
    }
    const text = JSON.stringify(snapshot)
    const reported = [...done].slice(0, 100)
    const answer = await client.sync(mine.token, { done: reported, ...(text !== sent && { snapshot }) })
    if (!answer.ok) {
      // The server may have it or not.
      if (answer.problem !== 'refused') sent = null
      return answer.problem
    }
    sent = answer.value.needsSnapshot ? null : text
    for (const id of reported) done.delete(id)
    let ran = false
    for (const command of answer.value.commands) {
      if (done.has(command.id) || busy()) continue
      if (await run(command)) {
        done.add(command.id)
        ran = true
      }
    }
    if (ran) stale = true
    return ran || answer.value.needsSnapshot
  }

  /** Gives back how long to wait for the next one. */
  async function tick(): Promise<number> {
    if (!onScreen) return ASK_MS
    if (busy()) return ASK_MS
    try {
      await load()
      if (!held) return LONGEST_WAIT_MS
      let more: boolean | AlexaProblem = true
      for (let i = 0; i < ROUNDS && more === true && held && !busy(); i++) more = await ask(held)
      if (typeof more !== 'string') {
        failures = 0
        show({ connected: true, problem: null, lastAt: now() })
        return ASK_MS
      }
      if (more === 'refused') {
        await forget()
        show({ connected: false, problem: 'refused', lastAt: state.lastAt })
        return LONGEST_WAIT_MS
      }
      show({ connected: true, problem: more, lastAt: state.lastAt })
    } catch (err) {
      failed('sync', err)
      show({ connected: held !== null, problem: 'failed', lastAt: state.lastAt })
    }
    failures++
    return Math.min(LONGEST_WAIT_MS, ASK_MS * 2 ** Math.min(failures - 1, 4))
  }

  return {
    start() {
      if (onScreen) return
      onScreen = true
      quietUntil = now() + RETURN_MS
      failures = 0
      wake(0)
    },
    stop() {
      onScreen = false
      if (timer !== null) clearTimeout(timer)
      timer = null
      dueAt = Infinity
    },
    changed() {
      stale = true
      if (held && failures === 0) wake(PAUSE_MS)
    },
    reload: () =>
      alone(async () => {
        loaded = false
        built = null
        await load()
        wake(0)
      }),
    connect: (code) =>
      alone(async () => {
        try {
          await load()
          const fresh = await build()
          if (!fresh) return 'failed'
          const answer = await client.link(code)
          if (!answer.ok) return answer.problem
          const before = held
          const next = { token: answer.value.token, household: fresh.household }
          await connection.save(next)
          hold(next)
          loaded = true
          // It was connected to another Amazon account. For the same one the server knows the old token no more.
          if (before) await client.unlink(before.token)
          show({ connected: true, problem: null, lastAt: null })
          return null
        } catch (err) {
          failed('connect', err)
          return 'failed'
        }
      }).then((problem) => {
        if (problem === null) wake(0)
        return problem
      }),
    disconnect: () =>
      alone(async () => {
        await load()
        if (!held) return true
        const answer = await client.unlink(held.token)
        // Not known there is as good as deleted. Without an answer the copy would stay, so the token stays too.
        if (!answer.ok && answer.problem !== 'refused') return false
        await forget()
        show({ connected: false, problem: null, lastAt: null })
        return true
      }),
    state: {
      get: () => state,
      subscribe(listener) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    },
  }
}
