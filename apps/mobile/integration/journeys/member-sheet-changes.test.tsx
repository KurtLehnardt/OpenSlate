/**
 * The edit-member sheet saves only what the person changed in it (issue #497): a name, colour or role that arrives by
 * household sync while the sheet is open is not written back with the value the sheet was opened with.
 */
import { describe, expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { FakeCloudKit } from '../../lib/sync/testing/fake-cloudkit'
import { makeDevice, seedHousehold, setupHousehold, type SimDevice } from '../../lib/sync/testing/device'
import { fakeNativeModule } from '../../lib/sync/testing/fake-native'

/** The end of the app process for household sync, whose timer and listener outlive every screen. */
const endSync = async () => (await import('../../components/sync/syncRuntime')).householdSyncRuntime()?.stop()

const bo = (app: App) => app.db.get<{ name: string; color: string; role: string; avatar_url: string | null }>(`SELECT name, color, role, avatar_url FROM members WHERE id = 'm2'`)!
const nameField = (app: App) => (app.screen.getByLabel('Member name') as HTMLInputElement).value
const disabled = (app: App, label: string) => app.screen.getByLabel(label).getAttribute('aria-disabled') === 'true'

/** The owner's first device, sharing; the app is the same owner's iPad, with Mom chosen and Bo's sheet open. */
async function openBoOnTheIpad() {
  const ck = new FakeCloudKit()
  const first = await makeDevice(ck, { name: 'first', user: 'owner', scope: 'private' })
  await seedHousehold(first)
  await setupHousehold(ck, first)
  const app = await renderApp({ seed: 'fresh', natives: (w) => void (w.nativeModules.OpenSlateHouseholdSync = fakeNativeModule(ck, 'owner')) })
  await app.press('Use the household in my iCloud')
  await app.press('Use the household in iCloud')
  await app.press('Choose Mom')
  await app.navigate('/settings/household')
  await app.press('Edit Bo, Child')
  return { app, first }
}

/** A change made on the other device reaches this one while the sheet stays open. */
async function arrives(app: App, first: SimDevice, change: Record<string, string>) {
  await first.update('members', 'm2', change)
  expect((await first.sync()).kind).toBe('ok')
  await app.advance(5 * 60_000)
  expect(bo(app)).toMatchObject(change)
  expect(app.screen.queryByLabel('Member name')).not.toBeNull()
}

/** Save, and what the other device then has for Bo. */
async function saveAndReceive(app: App, first: SimDevice) {
  await app.press('Save member')
  expect(app.screen.dialogs()).toEqual([])
  await app.advance(10_000)
  expect((await first.sync()).kind).toBe('ok')
  const row = (await first.get('members', 'm2'))!
  return { name: row.name, color: row.color, role: row.role, avatar_url: row.avatar_url }
}

describe('a value that arrives by sync while the member sheet is open', () => {
  it('a colour stays when only the name was changed', async () => {
    const { app, first } = await openBoOnTheIpad()
    await arrives(app, first, { color: MEMBER_COLORS[5]! })
    await app.type('Member name', 'Robert')
    const received = await saveAndReceive(app, first)
    expect(bo(app)).toMatchObject({ name: 'Robert', color: MEMBER_COLORS[5], role: 'child' })
    expect(received).toMatchObject({ name: 'Robert', color: MEMBER_COLORS[5], role: 'child' })
    await endSync()
  })

  it('a name stays when only the colour and the picture were changed', async () => {
    const { app, first } = await openBoOnTheIpad()
    await arrives(app, first, { name: 'Bobby' })
    expect(nameField(app)).toBe('Bo')
    await app.press('Color Red')
    await app.press('Change avatar')
    await app.press('Fox')
    const received = await saveAndReceive(app, first)
    const color = bo(app).color
    expect(color).not.toBe(MEMBER_COLORS[1])
    expect(bo(app)).toMatchObject({ name: 'Bobby', role: 'child', avatar_url: 'emoji:🦊' })
    expect(received).toMatchObject({ name: 'Bobby', color, avatar_url: 'emoji:🦊' })
    await endSync()
  })

  it('a role stays when only the name was changed', async () => {
    const { app, first } = await openBoOnTheIpad()
    await arrives(app, first, { role: 'member' })
    await app.type('Member name', 'Robert')
    const received = await saveAndReceive(app, first)
    expect(bo(app)).toMatchObject({ name: 'Robert', role: 'member' })
    expect(received).toMatchObject({ name: 'Robert', role: 'member' })
    await endSync()
  })

  it('a field the person changed is saved over the one that arrived', async () => {
    const { app, first } = await openBoOnTheIpad()
    await arrives(app, first, { name: 'Bobby', role: 'member' })
    await app.type('Member name', 'Robert')
    const received = await saveAndReceive(app, first)
    expect(received).toMatchObject({ name: 'Robert', role: 'member' })
    await endSync()
  })
})

describe('the sheet judges the only-admin rule by a role the person picked', () => {
  it('a member who became the only admin while their sheet was open can still save their name', async () => {
    const app = await renderApp({ seed: 'household' })
    const repos = await app.repos()
    await app.navigate('/more')
    await app.press(/^Switch profile/)
    await app.press('Bo, Child')
    await app.navigate('/settings/household')
    await app.press('Edit Bo, Child')

    // Stands in for sync: the two swap roles on another device.
    const id = (name: string) => app.db.get<{ id: string }>('SELECT id FROM members WHERE name = ?', name)!.id
    await repos.members.update(id('Bo'), { role: 'admin' })
    await repos.members.update(id('Mom'), { role: 'child' })
    await app.waitForIdle()

    await app.type('Member name', 'Robert')
    expect(disabled(app, 'Save member')).toBe(false)
    await app.press('Save member')
    expect(app.screen.dialogs()).toEqual([])
    expect(app.db.get('SELECT name, role FROM members WHERE id = ?', id('Robert'))).toEqual({ name: 'Robert', role: 'admin' })
  })
})
