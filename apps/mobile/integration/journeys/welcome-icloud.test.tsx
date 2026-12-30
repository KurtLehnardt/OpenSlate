/**
 * The owner's second device (issue #479): the app runs as a build with household sync, its
 * CloudKit module backed by FakeCloudKit, on a fresh install signed in to the Apple Account
 * whose iCloud has the household. It takes the household from the welcome screen, asks who the
 * person is and lands on the home tab; and nothing it does before the yes reaches iCloud. The
 * states of the look-up are in lib/sync/welcome-icloud.test.ts and
 * components/sync/join-icloud.test.tsx.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { FakeCloudKit, type FakeMethod } from '../../lib/sync/testing/fake-cloudkit'
import { makeDevice, seedHousehold, setupHousehold } from '../../lib/sync/testing/device'
import { fakeNativeModule, pastedLink } from '../../lib/sync/testing/fake-native'

const WRITES: ReadonlySet<FakeMethod> = new Set<FakeMethod>(['createZone', 'deleteZone', 'createMeta', 'saveMeta', 'modifyAtomic', 'saveFile'])
const writes = (ck: FakeCloudKit) => ck.calls.filter((c) => WRITES.has(c.method)).length

/** The household in the owner's iCloud, uploaded by the owner's first device. */
async function householdInICloud(ck: FakeCloudKit) {
  const first = await makeDevice(ck, { name: 'first', user: 'owner', scope: 'private' })
  await seedHousehold(first)
  return setupHousehold(ck, first)
}

/** The app process ends: household sync's timer and its AppState listener last as long as the process, not a screen. */
const endSync = async () => (await import('../../components/sync/syncRuntime')).householdSyncRuntime()?.stop()

const launch = (ck: FakeCloudKit, user: string, kind: 'ipad' | 'iphone') =>
  renderApp({ seed: 'fresh', device: kind, natives: (w) => void (w.nativeModules.OpenSlateHouseholdSync = fakeNativeModule(ck, user)) })

const households = (app: App) => app.db.all<{ id: string }>('SELECT id FROM households').map((h) => h.id)

describe('the household in my iCloud, from the welcome screen', () => {
  it.each(['iphone', 'ipad'] as const)('%s: looks, asks once, joins, asks who you are, and lands on the home tab; a restart goes straight there', async (kind) => {
    const home = kind === 'ipad' ? '/today' : '/calendar'
    const ck = new FakeCloudKit()
    await householdInICloud(ck)
    const before = writes(ck)
    const app = await launch(ck, 'owner', kind)
    expect(app.route().pathname).toBe('/onboarding')

    await app.press('Use the household in my iCloud')
    expect(app.screen.has('Use Home?')).toBe(true)
    expect(households(app)).toEqual([])
    await app.press('Use the household in iCloud')
    expect(app.screen.has('Who are you?')).toBe(true)
    expect(households(app)).toEqual(['h1'])
    // Joining sent nothing to iCloud.
    expect(writes(ck)).toBe(before)

    await app.press('Choose Mom')
    expect(app.route().pathname).toBe(home)
    expect(app.screen.dialogs()).toEqual([])
    expect(app.db.get<{ value: string }>(`SELECT value FROM kv WHERE key = 'current_member_id'`)?.value).toBeTruthy()

    await endSync()
    await app.relaunch()
    expect(app.route().pathname).toBe(home)
    expect(app.screen.dialogs()).toEqual([])
    await endSync()
  })

  it('the app is closed at the question, and again before anyone is chosen: the welcome screen, then the whole household with the usual profile picker', async () => {
    const ck = new FakeCloudKit()
    await householdInICloud(ck)
    const app = await launch(ck, 'owner', 'iphone')
    await app.press('Use the household in my iCloud')
    await endSync()
    await app.relaunch()
    expect(app.route().pathname).toBe('/onboarding')
    expect(app.screen.dialogs()).toEqual([])
    expect(households(app)).toEqual([])

    await app.press('Use the household in my iCloud')
    await app.press('Use the household in iCloud')
    expect(app.screen.has('Who are you?')).toBe(true)
    await endSync()
    await app.relaunch()
    expect(app.route().pathname).toBe('/calendar')
    expect(households(app)).toEqual(['h1'])
    expect(app.screen.has('Switch profile')).toBe(true)
    await endSync()
  })

  it('a household appears on the device while the question is up (a restore finished): it stays, and the full question follows', async () => {
    const ck = new FakeCloudKit()
    await householdInICloud(ck)
    const app = await launch(ck, 'owner', 'iphone')
    await app.press('Use the household in my iCloud')
    const repos = await app.repos()
    const { kvSet } = await import('../../lib/db/kv')
    const { getDb } = await import('../../lib/db/client')
    await act(async () => {
      const h = await repos.households.create({ name: 'Restored home', timezone: 'America/New_York' })
      await repos.members.create({ household_id: h.id, name: 'Local', color: '#336699', role: 'admin' })
      await repos.lists.create({ household_id: h.id, name: 'Local list' })
      await kvSet(await getDb(), 'onboarding_complete', '1')
    })
    const mine = households(app)
    expect(mine).toHaveLength(1)
    await app.press('Use the household in iCloud')
    expect(households(app)).toEqual(mine)
    expect(app.db.all<{ name: string }>('SELECT name FROM lists').map((l) => l.name)).toEqual(['Local list'])
    expect(app.screen.has('Use a different household?')).toBe(true)
    expect(app.screen.buttons()).toEqual(expect.arrayContaining(['Use the household in iCloud', 'Back up first', 'Cancel']))
    await app.press('Cancel')
    expect(households(app)).toEqual(mine)
    await endSync()
  })

  it('nothing in iCloud: it says so, nothing is created there, and setting up a new household goes on', async () => {
    const ck = new FakeCloudKit()
    const app = await launch(ck, 'owner', 'iphone')
    await app.press('Use the household in my iCloud')
    expect(app.screen.has('No household in your iCloud')).toBe(true)
    await app.press('Set up a new household')
    expect(app.screen.dialogs()).toEqual([])
    await app.type('Household name', 'New')
    await app.press('Next')
    expect(app.screen.has('Who lives here?')).toBe(true)
    expect(writes(ck)).toBe(0)
    await endSync()
  })

  it('the owner\'s own invitation, pasted on the new device, leads to the same question', async () => {
    const ck = new FakeCloudKit()
    const zone = await householdInICloud(ck)
    ck.onShareSheet = (ref) => ck.invite(ref, 'parent2')
    const { url } = await ck.sharing('owner').ensureShare(zone, 'Home')
    const app = await launch(ck, 'owner', 'iphone')
    await app.press('Join a household')
    await app.type('Invitation link', pastedLink(url))
    await app.press('Continue')
    expect(app.screen.has('This is your household')).toBe(true)
    await app.press('Use the household in my iCloud')
    expect(app.screen.has('Use Home?')).toBe(true)
    await app.press('Use the household in iCloud')
    expect(app.screen.has('Who are you?')).toBe(true)
    expect(households(app)).toEqual(['h1'])
    await endSync()
  })
})
