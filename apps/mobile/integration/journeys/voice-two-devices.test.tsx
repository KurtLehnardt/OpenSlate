/**
 * An item that is spoken to a phone reaches the iPad on the wall (docs/specs/smart-home.md 5.5). The iPad runs the whole
 * app, with its lists on the screen. The phone was started by iOS for the command and has no screen: it runs only what
 * index.ts starts outside of React. Both sync with the same fake iCloud, each through its own runtime.
 */
import { describe, expect, it, vi } from 'vitest'
import { fakeQueue } from '../../lib/commands/testing/native-queue'
import { makeDevice, seedHousehold, setupHousehold, type SimDevice } from '../../lib/sync/testing/device'
import { FakeCloudKit } from '../../lib/sync/testing/fake-cloudkit'
import { fakeNativeModule } from '../../lib/sync/testing/fake-native'
import type { CommandRequest, CommandsModule } from '../../modules/openslate-commands'
import { renderApp, type App } from '../harness/app'
import { createWorld, DEVICES, setWorld } from '../harness/world'

/** The household of both parents: the first iPad has uploaded it, and the phone has joined it. */
async function household(ck: FakeCloudKit): Promise<SimDevice> {
  const first = await makeDevice(ck, { name: 'first', user: 'owner', scope: 'private' })
  await seedHousehold(first)
  const phone = await makeDevice(ck, { name: 'phone', user: 'parent2', scope: 'shared' })
  await setupHousehold(ck, first, [phone])
  return phone
}

/** Waits without moving the clock: the timers of the iPad must not run while the phone is the current device. */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; !done(); i++) {
    if (i > 5000) throw new Error('the phone was not done')
    await vi.advanceTimersByTimeAsync(0)
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

/** Says something to the phone while its app is closed. Resolves to what Siri says when the phone is done with everything. */
async function sayToClosedPhone(ck: FakeCloudKit, phone: SimDevice, items: string, app: App): Promise<string | null> {
  const w = createWorld(DEVICES.iphone, app.natives.dbDir, ':memory:')
  w.appState.current = 'background'
  w.keychain.set('openslate.sync_device_marker', phone.deviceId)
  let send: (request: CommandRequest) => void = () => undefined
  const queue = fakeQueue()
  const module: CommandsModule = Object.assign(queue, { addListener: (_: string, fn: typeof send) => ((send = fn), { remove: () => undefined }), answer: () => true, fail: () => true })
  w.nativeModules = { OpenSlateHouseholdSync: fakeNativeModule(ck, 'parent2') }
  vi.resetModules()
  vi.doMock('../../lib/db/client', () => ({ getDb: async () => phone.db }))
  setWorld(w)
  try {
    ;(await import('../../modules/openslate-commands')).startCommands(module)
    const stop = (await import('../../components/commands/commandRuntime')).startCommandRuntime(module)
    const id = '00000000-0000-4000-8000-000000000001'
    const text = JSON.stringify({ version: 1, id, command: { kind: 'grocery.add', items }, createdAt: new Date().toISOString(), timeZone: 'America/New_York', source: 'siri', locked: true, voiceOnly: null })
    send({ id: queue.intent(id, text), kind: 'command', payload: text })
    await until(() => queue.said.length === 1 && queue.working.size === 0)
    // iOS suspends the phone now.
    ;(await import('../../components/sync/syncRuntime')).householdSyncRuntime()?.stop()
    stop()
    return queue.said[0].sentence
  } finally {
    vi.doUnmock('../../lib/db/client')
    setWorld(app.natives)
  }
}

describe('spoken to a phone, shown on the wall', () => {
  it('the item appears on the open list of the iPad with its next regular sync, and the phone is never opened', async () => {
    const ck = new FakeCloudKit()
    const phone = await household(ck)
    const app = await renderApp({ seed: 'fresh', device: 'ipad', natives: (w) => void (w.nativeModules.OpenSlateHouseholdSync = fakeNativeModule(ck, 'owner')) })
    const wall = await import('../../components/sync/syncRuntime')
    await app.press('Use the household in my iCloud')
    await app.press('Use the household in iCloud')
    await app.press('Choose Mom')
    await app.press('Lists tab')
    const shows = (item: string) => app.screen.queryByLabel(`${item}, unchecked`) !== null
    expect(shows('Milk')).toBe(true)

    expect(await sayToClosedPhone(ck, phone, 'eggs', app)).toBe('Added eggs to Groceries.')
    await app.waitForIdle()
    expect(shows('Eggs')).toBe(false)
    await app.advance(60_000)
    expect(shows('Eggs')).toBe(true)
    expect(app.db.all<{ text: string }>('SELECT text FROM list_items ORDER BY text').map((r) => r.text)).toEqual(['Eggs', 'Milk'])

    wall.householdSyncRuntime()?.stop()
    phone.db.close()
  })
})
