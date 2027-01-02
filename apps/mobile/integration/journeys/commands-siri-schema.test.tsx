/**
 * Issue #565 on the real screens: what "Add milk to my groceries in OpenSlate" becomes after Apple's reminders schema
 * (docs/specs/smart-home.md, 5.8). The Swift side hands the title over as the words of "Add to Groceries", and gives an
 * item back to Siri only when `done` is true (modules/openslate-commands/app-target/ReminderSchemas.swift).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fakeQueue, type FakeQueue } from '../../lib/commands/testing/native-queue'
import type { CommandsModule } from '../../modules/openslate-commands'
import { renderApp, type App } from '../harness/app'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
/** As SpokenCommand.swift writes it for the schema intent (bridge.test.ts of the module reads the real text). */
const spoken = (n: number, title: string) =>
  JSON.stringify({ version: 1, id: id(n), command: { kind: 'grocery.add', items: title }, createdAt: new Date().toISOString(), timeZone: 'America/New_York', source: 'siri', locked: true, voiceOnly: null })

let stop = (): void => undefined
// Before the harness looks for listeners that were left.
afterEach(() => stop())

async function start(): Promise<{ app: App; queue: FakeQueue; siri: (n: number, title: string, opts?: { saved?: boolean }) => Promise<{ sentence: string | null; done: boolean }> }> {
  const queue = fakeQueue()
  let deliver!: (request: { id: string; kind: string; payload: string }) => void
  const native = {
    ...queue,
    addListener: (_event: string, listener: typeof deliver) => {
      deliver = listener
      return { remove: () => undefined }
    },
  }
  const app = await renderApp({ seed: 'household' })
  const { startCommandRuntime } = await import('../../components/commands/commandRuntime')
  const { startCommands } = await import('../../modules/openslate-commands')
  stop = startCommandRuntime(native as unknown as CommandsModule)
  startCommands(native as unknown as CommandsModule)
  await app.waitForIdle()
  return {
    app,
    queue,
    async siri(n, title, opts) {
      const text = spoken(n, title)
      const before = queue.said.length
      deliver({ id: queue.intent(id(n), text, opts), kind: 'command', payload: text })
      for (let i = 0; queue.said.length === before && i < 5000; i++) await new Promise<void>((done) => setImmediate(done))
      await app.waitForIdle()
      return { sentence: queue.said.at(-1)!.sentence, done: queue.done.at(-1)! }
    },
  }
}

describe('a reminder that Siri AI makes in OpenSlate', () => {
  it('is an item on the list of "Add to Groceries", split as there, once, and also on a locked device', async () => {
    const { app, queue, siri } = await start()
    await app.press('Lists tab')
    expect(await siri(1, 'milk')).toEqual({ sentence: 'Added milk to Groceries.', done: true })
    expect(await siri(2, 'eggs and bread')).toEqual({ sentence: 'Added 2 things to Groceries: eggs and bread.', done: true })
    expect(await siri(2, 'eggs and bread')).toEqual({ sentence: 'That was already done.', done: true })
    expect(app.screen.getByLabel('Groceries, Shopping list, 0/3 done')).toBeTruthy()
    for (const item of ['Milk', 'Eggs', 'Bread']) expect(app.screen.getByLabel(`${item}, unchecked`)).toBeTruthy()
    expect(app.db.all<{ text: string }>('SELECT text FROM list_items ORDER BY sort_order').map((r) => r.text)).toEqual(['Milk', 'Eggs', 'Bread'])
    expect(queue.files).toEqual([])
  })

  it('is not done while the app is busy: it waits in the queue and is added once afterwards', async () => {
    const { app, queue, siri } = await start()
    const { endBackupJob, tryStartBackupJob } = await import('../../lib/backup/busy')
    expect(tryStartBackupJob('backup')).toBe(true)
    expect(await siri(1, 'milk')).toEqual({ sentence: 'I saved that. OpenSlate will add it when it opens next.', done: false })
    // Siri tries again: the same wish has the same id (orWaiting in SpokenCommand.swift), and so the same file.
    expect((await siri(1, 'milk', { saved: false })).done).toBe(false)
    expect(queue.files).toHaveLength(1)
    expect(app.db.all('SELECT text FROM list_items')).toEqual([])
    endBackupJob('backup')
    for (let i = 0; queue.files.length > 0 && i < 5000; i++) await new Promise<void>((done) => setImmediate(done))
    await app.waitForIdle()
    expect(app.db.all<{ text: string }>('SELECT text FROM list_items').map((r) => r.text)).toEqual(['Milk'])
    expect(queue.files).toEqual([])
  })
})
