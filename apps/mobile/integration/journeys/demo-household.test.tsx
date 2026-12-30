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
    ['ipad', 'Today tab', 'Swimming lesson', '/today'],
    ['iphone', 'Tasks tab', 'Feed the cat', '/calendar'],
  ] as const)('%s: one tap creates it, the %s shows it, and iCloud is never written', async (device, tab, shown, home) => {
    const ck = new FakeCloudKit()
    const app = await renderApp({
      seed: 'fresh',
      device,
      now: '2026-12-28T10:00:00',
      natives: (w) => void (w.nativeModules.OpenSlateHouseholdSync = fakeNativeModule(ck, 'owner')),
    })
    try {
      expect(app.route().pathname).toBe('/onboarding')
      await app.press('Create the demo household')
      expect(app.route().pathname).toBe(home)
      expect(app.screen.dialogs()).toEqual([])
      await app.press(tab)
      expect(app.screen.text()).toContain(shown)
      expect(app.db.all('SELECT name FROM households')).toEqual([{ name: 'Maple House' }])

      await endSync()
      await app.relaunch()
      expect(app.route().pathname).not.toBe('/onboarding')

      await app.navigate('/settings/sharing')
      await app.press('Turn on')
      expect(app.natives.alerts.at(-1)?.title ?? app.screen.text()).toBe('Sign in to iCloud')
      await app.answerAlert('OK')
      expect(ck.calls).toEqual([])
    } finally {
      await endSync()
    }
  })
})
