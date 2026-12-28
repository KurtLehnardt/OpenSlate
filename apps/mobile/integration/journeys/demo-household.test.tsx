/**
 * The demo household for the store screenshots (issue #258), in a build with household sync that is signed in to an
 * Apple Account with iCloud. One tap on the welcome screen creates it, the app lands on its first screen, a restart
 * goes straight there, and nothing of it reaches iCloud. That a release has no such button: lib/demo/not-in-release.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { renderApp } from '../harness/app'
import { FakeCloudKit } from '../../lib/sync/testing/fake-cloudkit'
import { fakeNativeModule } from '../../lib/sync/testing/fake-native'

/** Household sync's timer lasts as long as the process, not a screen. */
const endSync = async () => (await import('../../components/sync/syncRuntime')).householdSyncRuntime()?.stop()

describe('the demo household', () => {
  it.each([
    ['ipad', '/today'],
    ['iphone', '/calendar'],
  ] as const)('%s: one tap creates it, it shows on %s, and iCloud is never written', async (device, home) => {
    const ck = new FakeCloudKit()
    const app = await renderApp({
      seed: 'fresh',
      device,
      now: '2026-12-28T10:00:00',
      natives: (w) => void (w.nativeModules.OpenSlateHouseholdSync = fakeNativeModule(ck, 'owner')),
    })
    expect(app.route().pathname).toBe('/onboarding')
    await app.press('Create the demo household')
    expect(app.route().pathname).toBe(home)
    expect(app.screen.dialogs()).toEqual([])
    expect(app.screen.has('Call the plumber')).toBe(true)
    expect(app.db.all('SELECT name FROM households')).toEqual([{ name: 'Maple House' }])

    await endSync()
    await app.relaunch()
    expect(app.route().pathname).toBe(home)

    await app.navigate('/settings/sharing')
    expect(app.screen.queryByText(/Sign in to iCloud/)).toBeTruthy()
    expect(ck.calls).toEqual([])
    await endSync()
  })
})
