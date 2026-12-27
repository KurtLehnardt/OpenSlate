/**
 * The split view's pane of the selected day (iPad) before OpenSlate's own events have answered for the first time.
 * In a file of its own, with one launch: the mocked query hook belongs to the first app that loads it.
 */
import { expect, it, vi } from 'vitest'
import { seedEverything } from '../dataflow/fixture'
import { renderApp } from '../harness/app'

const h = vi.hoisted(() => ({ unread: true }))
vi.mock('../../hooks/queries/useEventsQuery', async (original) => {
  const m = await original<typeof import('../../hooks/queries/useEventsQuery')>()
  const useEventsQuery = (start: string, end: string) => {
    const result = m.useEventsQuery(start, end)
    return h.unread ? { ...result, data: undefined } : result
  }
  return { ...m, useEventsQuery }
})

/** The subscription's events of Thursday, 3 December. */
const listed = () => ['Book fair', 'Bake sale'].filter((title) => document.querySelector(`[data-app-root] [aria-label^="${title}, "]`) !== null)

it('lists nothing of the day before its own events are read, never the external ones alone', async () => {
  const app = await renderApp({ seed: seedEverything })
  await app.press(/^December 3, /)
  await app.press('Next month')
  await app.press('Next month')
  expect(listed()).toEqual([])

  h.unread = false
  await app.press('Next month')
  expect(listed()).toEqual(['Book fair', 'Bake sale'])
  await app.advance(30_000)
})
