import type { App } from './app'
import type { Repos } from '../../lib/db/repos/types'

/**
 * Calls `on` before each part of the meal history is read (lib/recipe-ideas/history.ts), with the first day of the
 * part. They are the only reads of meals that start more than half a year before the journeys' December 2026. The
 * history is read in a transaction, which has repositories of its own, so both kinds are watched.
 */
export async function onHistoryRead(app: App, on: (from: string) => void | Promise<void>): Promise<void> {
  const watch = (r: Repos) => {
    const listRange = r.meals.listRange.bind(r.meals)
    r.meals.listRange = async (householdId, from, to) => {
      if (from < '2026-06-01') await on(from)
      return listRange(householdId, from, to)
    }
    return r
  }
  const repos = watch(await app.repos())
  const tx = repos.tx.bind(repos)
  repos.tx = (fn) => tx((r) => fn(watch(r)))
}

/** Starts `write` at the first part of the history, after its repeating meals were read, and gives it time to land and to be announced. */
export async function writeDuringHistoryRead(app: App, write: () => Promise<unknown>): Promise<void> {
  let written = false
  await onHistoryRead(app, async () => {
    if (written) return
    written = true
    // Not awaited: where the history is one transaction, the write waits for the end of it.
    void write()
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve))
    // The change bus tells the screens in a timer of 0 ms.
    await new Promise((resolve) => setTimeout(resolve, 0))
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve))
  })
}
