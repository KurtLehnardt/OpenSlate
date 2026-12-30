/** What was said to Siri and needs a person: the card on the first screen and on Lists (docs/specs/smart-home.md, section 4.4). */
import { expect, it } from 'vitest'
import { fakeQueue } from '../../lib/commands/testing/native-queue'
import type { CommandsModule } from '../../modules/openslate-commands'
import { saveTodaySettings } from '../../lib/today/store'
import { renderApp } from '../harness/app'
import { seedHousehold } from '../harness/seed'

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

it.each([
  ['Today', '/today', 0],
  ['the calendar', '/calendar', 1],
] as const)('with the Today tab, on an app that opens on %s: the card is on that screen, on Today and on Lists', async (_, path, onCalendar) => {
  const queue = fakeQueue()
  const items = Array.from({ length: 30 }, (_, n) => `number ${n} of a very long list that somebody said in one breath`).join(', ')
  queue.put(id(1), said(1, { kind: 'grocery.add', items }, '2026-11-22T14:00:00Z'))
  const app = await renderApp({
    seed: async (ctx) => {
      await seedHousehold(ctx)
      await saveTodaySettings(ctx.driver, { show: true, start: path === '/today' })
    },
  })
  const { startCommandRuntime } = await import('../../components/commands/commandRuntime')
  const stop = startCommandRuntime(queue as unknown as CommandsModule)
  await app.waitForIdle()
  // Hidden tabs are not counted.
  const cards = () => (app.screen.has('Discard') ? app.screen.getAllByLabel('Discard').length : 0)
  expect(app.route().pathname).toBe(path)
  expect(cards()).toBe(1)
  await app.press('Calendar tab')
  expect(cards()).toBe(onCalendar)
  await app.press('Today tab')
  expect(cards()).toBe(1)
  // The number comes first, because the end of a long question is cut off.
  expect(app.screen.getAllByText(/^Add 30 things: number 0 /)).toHaveLength(1)
  await app.press('Lists tab')
  expect(cards()).toBe(1)
  stop()
})

it('an event that waited is named with its day and time, and is added once after Add', async () => {
  const queue = fakeQueue()
  queue.put(id(1), said(1, { kind: 'event.add', text: 'Dentist on December 30 at three' }, '2026-12-01T14:00:00Z'))
  const app = await renderApp({ seed: 'household' })
  const { startCommandRuntime } = await import('../../components/commands/commandRuntime')
  const stop = startCommandRuntime(queue as unknown as CommandsModule)
  await app.waitForIdle()
  const dentist = () => app.db.all<{ start_time: string }>("SELECT start_time FROM events WHERE title = 'Dentist'")

  expect(app.screen.getAllByText(/^Add Dentist, .*Wednesday, December 30, at 3 PM\?$/)).toHaveLength(1)
  expect(dentist()).toEqual([])
  await app.press('Add')
  expect(dentist()).toEqual([{ start_time: '2026-12-30T15:00:00' }])
  expect(app.screen.has('Discard')).toBe(false)
  expect(queue.files).toEqual([])
  stop()
})

it('an event that has passed is read out on the card first, and only the second Add adds it', async () => {
  const queue = fakeQueue()
  queue.put(id(1), said(1, { kind: 'event.add', text: 'Dentist tomorrow at three' }, '2026-11-20T14:00:00Z'))
  queue.put(id(2), said(2, { kind: 'event.add', text: 'Party tomorrow evening' }, '2026-11-30T14:00:00Z'))
  const app = await renderApp({ seed: 'household' })
  const { startCommandRuntime } = await import('../../components/commands/commandRuntime')
  const stop = startCommandRuntime(queue as unknown as CommandsModule)
  await app.waitForIdle()
  const dentist = () => app.db.all("SELECT id FROM events WHERE title = 'Dentist'")

  await app.press('Add')
  expect(dentist()).toEqual([])
  expect(app.screen.getAllByText(/^Dentist, Saturday, November 21, at 3 PM\. That has already passed\. Shall I add it\?/)).toHaveLength(1)
  await app.press('Add')
  expect(dentist()).toHaveLength(1)
  // The time was never said, so there is nothing that a tap could add.
  expect(app.screen.has('This could not be added: “Party tomorrow evening”')).toBe(true)
  expect(app.screen.has('Add')).toBe(false)
  await app.press('OK')
  expect(queue.files).toEqual([])
  stop()
})

it('Settings, Siri shows the same events, and there too the second Add adds what was read out', async () => {
  const queue = fakeQueue()
  queue.put(id(1), said(1, { kind: 'event.add', text: 'Dentist tomorrow at three' }, '2026-11-20T14:00:00Z'))
  queue.put(id(2), said(2, { kind: 'grocery.add', items: 'milk' }, '2026-11-22T14:00:00Z'))
  const app = await renderApp({ seed: 'household' })
  const { startCommandRuntime } = await import('../../components/commands/commandRuntime')
  const stop = startCommandRuntime(queue as unknown as CommandsModule)
  await app.navigate('/settings/siri')
  await app.waitForIdle()
  const dentist = () => app.db.all("SELECT id FROM events WHERE title = 'Dentist'")
  const addFirst = async () => app.press(app.screen.getAllByLabel('Add')[0]!)

  expect(app.screen.getAllByText(/^Add Dentist, Saturday, November 21, at 3 PM\?$/)).toHaveLength(1)
  expect(app.screen.has('Add milk?')).toBe(true)
  await addFirst()
  expect(dentist()).toEqual([])
  expect(app.screen.getAllByText(/^Dentist, Saturday, November 21, at 3 PM\. That has already passed\. Shall I add it\?/)).toHaveLength(1)
  await addFirst()
  expect(dentist()).toHaveLength(1)
  expect(app.screen.has('Add milk?')).toBe(true)
  await app.press('Discard')
  expect(app.screen.has('Nothing needs your decision.')).toBe(true)
  expect(queue.files).toEqual([])
  stop()
})
