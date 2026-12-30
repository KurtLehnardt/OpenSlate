/**
 * The one run that household sync does while the app is not on the screen (SyncRuntime.syncOffScreen; docs/specs/smart-home.md
 * 5.5), on the simulated family of ./testing/family: what it leaves for the screen, and that it can be cut off anywhere.
 * What starts it is in components/commands/voiceSync.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Family } from './testing/family/family'
import type { FamilyDevice } from './testing/family/household'

vi.mock('expo-secure-store', () => import('./testing/family/keychain'))
vi.mock('../db/expo-driver', () => ({
  openExpoDriver: async () => {
    throw new Error('a simulated device opens its own database')
  },
}))

const setDate = (ms: number | null) => void (ms === null ? vi.useRealTimers() : vi.setSystemTime(ms))
let f: Family
afterEach(() => f.dispose())

/** iOS starts the app for a command. */
async function startForCommand(d: FamilyDevice): Promise<void> {
  d.close()
  await d.start({ onScreen: false })
}
/** The run; undefined when the app was closed in the middle of it. */
const offScreen = async (d: FamilyDevice) => {
  const result = await d.call(() => d.rt.syncOffScreen()).catch(() => undefined)
  await f.house.settle()
  return result
}
const requests = (d: FamilyDevice, from: number) => f.house.ck.calls.slice(from).filter((c) => c.user === d.user)
const items = (d: FamilyDevice) => d.read<{ text: string }>('SELECT text FROM list_items ORDER BY text').map((r) => r.text)

async function allWell(): Promise<void> {
  await f.everybodyBack()
  expect(await f.faults(), f.story()).toEqual([])
}

describe('a run off the screen', () => {
  it('can be cut off at any step: the next normal run completes it, nothing is lost and nothing is there twice', async () => {
    f = await Family.sharing({ setDate })
    const list = (await f.wall.addList('Groceries'))!
    await f.sync()
    const want: string[] = []
    let closed = 0
    for (let step = 0; ; step++) {
      await f.wall.addItem(list.id, `wall ${step}`)
      await f.house.wait(5_000)
      await startForCommand(f.phoneB)
      await f.ben.addItem(list.id, `ben ${step}`)
      want.push(`ben ${step}`, `wall ${step}`)
      f.phoneB.closeAfter(step)
      await offScreen(f.phoneB)
      if (f.phoneB.running) {
        f.phoneB.keepOpen()
        break
      }
      closed++
      await f.phoneB.openApp()
      await f.house.wait(5_000)
    }
    expect(closed).toBeGreaterThan(30)
    await allWell()
    for (const d of f.devices) expect(items(d)).toEqual(want.sort())
  }, 60_000)

  it('whose answer from iCloud never comes, because iOS suspended the app: the item is there once', async () => {
    f = await Family.sharing({ setDate })
    const list = (await f.wall.addList('Groceries'))!
    await f.sync()
    await startForCommand(f.phoneB)
    await f.ben.addItem(list.id, 'Milk')
    f.phoneB.loseAnswerOf = 'modifyAtomic'
    expect(await offScreen(f.phoneB)).toMatchObject({ kind: 'error', code: 'responseLost' })
    await f.phoneB.openApp()
    await allWell()
    for (const d of f.devices) expect(items(d)).toEqual(['Milk'])
  })

  it('leaves photos for the screen, in both directions, and the run on the screen moves them', async () => {
    f = await Family.sharing({ setDate })
    await f.wall.addPhoto(null, 'from the wall')
    await f.ipad.sync()
    await startForCommand(f.phoneB)
    await f.ben.addPhoto(null, 'from the phone')
    const from = f.house.ck.calls.length
    expect(await offScreen(f.phoneB)).toMatchObject({ kind: 'ok' })
    expect(requests(f.phoneB, from).map((c) => c.method)).toContain('modifyAtomic')
    expect(requests(f.phoneB, from).filter((c) => c.file)).toEqual([])
    await f.phoneB.openApp()
    await f.phoneB.sync()
    expect(requests(f.phoneB, from).filter((c) => c.file).map((c) => c.method).sort()).toEqual(['downloadFile', 'saveFile'])
    await allWell()
  })

  it.each([
    { way: 'uploads', method: 'saveFile' },
    { way: 'downloads', method: 'downloadFile' },
  ] as const)('comes after the one photo under way when the app leaves during $way, and the screen goes on with the rest', async ({ way, method }) => {
    f = await Family.sharing({ setDate })
    const list = (await f.wall.addList('Groceries'))!
    await f.sync()
    const d = f.phoneB
    await d.leaveApp()
    for (let i = 0; i < 5; i++) await (way === 'uploads' ? f.ben : f.wall).addPhoto(null, `photo ${i}`)
    if (way === 'downloads') await f.ipad.sync()
    let from = -1
    let run: ReturnType<typeof d.rt.syncOffScreen> | undefined
    d.onRequest = async (called, when) => {
      if (called !== method || when !== 'before') return
      d.onRequest = null
      d.leave()
      from = f.house.ck.calls.length
      await f.ben.addItem(list.id, 'spoken')
      run = d.call(() => d.rt.syncOffScreen())
    }
    await d.openApp()
    expect(from).toBeGreaterThan(0)
    expect(await run).toMatchObject({ kind: 'ok' })
    await f.house.settle()
    const after = requests(d, from).map((c) => c.method)
    expect(after.filter((m) => m === 'saveFile' || m === 'downloadFile').length).toBeLessThanOrEqual(1)
    expect(after).toContain('modifyAtomic')
    // The other four wait as they were: neither done nor failed.
    const waiting = way === 'uploads' ? 'upload' : 'download'
    const files = d.read<{ state: string; attempts: number; last_error: string | null }>('SELECT state, attempts, last_error FROM sync_files')
    expect(files.filter((e) => e.state === waiting)).toEqual(Array(4).fill({ state: waiting, attempts: 0, last_error: null }))
    expect(files.filter((e) => e.state === 'done')).toHaveLength(1)

    await d.openApp()
    expect(d.read('SELECT name FROM sync_files WHERE state <> ?', 'done')).toEqual([])
    await allWell()
    expect(items(f.ipad)).toEqual(['spoken'])
  })

  it('does not go on with a first upload: the screen does', async () => {
    f = await Family.atHome({ setDate })
    f.ipad.onRequest = async (method, when) => {
      if (method === 'modifyAtomic' && when === 'after') f.ipad.close()
    }
    await f.turnOn(f.wall, 'use')
    expect(f.ipad.running).toBe(false)
    expect(f.ipad.kv('sync.upload')).not.toBeNull()
    f.ipad.onRequest = null
    await f.ipad.start({ onScreen: false })
    const from = f.house.ck.calls.length
    expect(await offScreen(f.ipad)).toBeNull()
    expect(requests(f.ipad, from)).toEqual([])
    await f.ipad.openApp()
    expect(f.ipad.kv('sync.upload')).toBeNull()
    expect(f.ipad.syncOn).toBe(true)
  })

  it('is left out when the app is on the screen', async () => {
    f = await Family.sharing({ setDate })
    const from = f.house.ck.calls.length
    expect(await offScreen(f.phoneB)).toBeNull()
    expect(requests(f.phoneB, from)).toEqual([])
  })
})

describe('an invitation that was tapped before', () => {
  it('is not taken without a screen, and is asked about when the app is opened', async () => {
    f = await Family.sharing({ setDate })
    const { ck } = f.house
    await startForCommand(f.phoneB)
    const taken = () => ck.sharingCalls.filter((c) => c.user === f.phoneB.user && c.method === 'takePendingInvitation').length
    const before = taken()
    await offScreen(f.phoneB)
    expect(taken()).toBe(before)
    await f.phoneB.openApp()
    expect(taken()).toBe(before + 1)
  })
})
