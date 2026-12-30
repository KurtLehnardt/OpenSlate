/** What was said to Siri and needs a person: the card on the first screen and on Lists (docs/specs/smart-home.md, section 4.4). */
import { expect, it } from 'vitest'
import { fakeQueue } from '../../lib/commands/testing/native-queue'
import type { CommandsModule } from '../../modules/openslate-commands'
import { renderApp } from '../harness/app'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const said = (n: number, command: object, createdAt: string) =>
  JSON.stringify({ version: 1, id: id(n), command, createdAt, timeZone: 'America/New_York', source: 'siri', locked: true, voiceOnly: null })

it('an old command is asked about; Add adds it, Discard and OK take it away, and nothing is there otherwise', async () => {
  const queue = fakeQueue()
  queue.put(id(1), said(1, { kind: 'grocery.add', items: 'milk' }, '2026-11-22T14:00:00Z'))
  queue.put(id(2), said(2, { kind: 'grocery.add', items: 'eggs' }, '2026-11-20T14:00:00Z'))
  queue.put(id(3), '{"broken')
  const app = await renderApp({ seed: 'household' })
  expect(app.screen.has('Discard')).toBe(false)
  // index.ts does this in the app.
  const { startCommandRuntime } = await import('../../components/commands/commandRuntime')
  const stop = startCommandRuntime(queue as unknown as CommandsModule)
  await app.waitForIdle()

  expect(app.screen.has('Add milk?')).toBe(true)
  expect(app.screen.has('You said this 9 days ago. 2 more after this.')).toBe(true)
  await app.press('Add')
  expect(app.db.all<{ text: string }>('SELECT text FROM list_items').map((r) => r.text)).toEqual(['Milk'])
  expect(app.natives.announcements).toContain('Added milk to Groceries.')

  await app.press('Lists tab')
  expect(app.screen.has('Add eggs?')).toBe(true)
  await app.press('Discard')
  expect(app.screen.has('Something you said could not be read.')).toBe(true)
  await app.press('OK')
  expect(app.screen.has('Something you said could not be read.')).toBe(false)
  expect(queue.files).toEqual([])
  expect(app.db.all('SELECT text FROM list_items')).toHaveLength(1)
  stop()
})
