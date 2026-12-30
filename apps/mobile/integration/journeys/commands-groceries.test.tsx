/**
 * A spoken grocery command while the app is open (docs/specs/smart-home.md, section 5): the screen that shows the list
 * follows by itself, and the item is stored like one that was typed.
 */
import { describe, expect, it } from 'vitest'
import type { Envelope } from '../../lib/commands/types'
import { renderApp, type App } from '../harness/app'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const envelope = (n: number, command: Envelope['command']): Envelope => ({
  version: 1, id: id(n), command, createdAt: '2026-12-01T14:00:00Z', timeZone: 'America/New_York', source: 'siri', locked: false, voiceOnly: false,
})

/** What the native bridge does, on the database of the running app. */
async function say(app: App, message: Envelope) {
  const { runCommand } = await import('../../lib/commands/run')
  const { getDb } = await import('../../lib/db/client')
  const result = await runCommand(message, { db: getDb, claim: () => true, isPad: true })
  await app.waitForIdle()
  return result.outcome.sentence
}

describe('a spoken grocery command', () => {
  it('shows on the open list at once, beside what was typed, and once', async () => {
    const app = await renderApp({ seed: 'household' })
    await app.press('Lists tab')
    expect(app.screen.has('No lists yet')).toBe(true)

    expect(await say(app, envelope(1, { kind: 'grocery.add', items: 'milk and eggs' }))).toBe('Added 2 things to Groceries: milk and eggs.')
    expect(app.screen.getByLabel('Groceries, Shopping list, 0/2 done')).toBeTruthy()
    expect(app.screen.getByLabel('Milk, unchecked')).toBeTruthy()

    await app.type('Add item to list', 'Tea')
    await app.press('Add item')
    await app.press('Milk, unchecked')
    expect(await say(app, envelope(2, { kind: 'grocery.add', items: 'mac and cheese' }))).toBe('Added one thing to Groceries: mac and cheese.')
    expect(await say(app, envelope(2, { kind: 'grocery.add', items: 'mac and cheese' }))).toBe('That was already done.')
    expect(app.screen.getByLabel('Mac and cheese, unchecked')).toBeTruthy()
    expect(app.screen.getByLabel('Groceries, Shopping list, 1/4 done')).toBeTruthy()
    expect(await say(app, envelope(3, { kind: 'grocery.read' }))).toBe('There are 3 things on Groceries: eggs, tea, and mac and cheese.')

    const rows = app.db.all<{ text: string; section_id: string | null; sort_order: number }>('SELECT text, section_id, sort_order FROM list_items ORDER BY sort_order')
    expect(rows).toEqual(['Milk', 'Eggs', 'Tea', 'Mac and cheese'].map((text, sort_order) => ({ text, section_id: null, sort_order })))
  })
})
