/**
 * The harness checks itself: a relaunch is a real cold start that keeps the
 * device, the clock moves every app clock, Modals and Alerts block what is
 * behind them, the router follows expo-router 6, and the leak guard fails a
 * test for each thing it promises to catch.
 */
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderApp } from './app'
import { leftListeners } from './leaks'

describe('integration harness', () => {
  it('loads every route under app/ and starts on the index route', async () => {
    const app = await renderApp({ seed: 'household' })
    // app/index.tsx redirected; the first-run gate agreed.
    expect(app.route()).toMatchObject({ file: 'app/(tabs)/calendar/index.tsx', segments: ['(tabs)', 'calendar'] })
  })

  it('relaunch() is a cold start on the same database file and Keychain', async () => {
    const app = await renderApp({ seed: 'household' })
    const client = app.natives.queryClients[0]
    const bus = await import('../../lib/db/bus')
    app.natives.keychain.set('probe', 'kept')
    const before = app.db.all('SELECT id, name FROM members ORDER BY sort_order')

    await app.relaunch()

    // New module graph: a new QueryClient (app/_layout.tsx) and a new change bus.
    expect(app.natives.queryClients).toHaveLength(1)
    expect(app.natives.queryClients[0]).not.toBe(client)
    expect(await import('../../lib/db/bus')).not.toBe(bus)
    // The device kept its Keychain and its database file.
    expect(app.natives.keychain.get('probe')).toBe('kept')
    expect(app.db.all('SELECT id, name FROM members ORDER BY sort_order')).toEqual(before)
    expect(app.route().pathname).toBe('/calendar')
    // The dead graph's listeners went with it: one launch's worth, not two.
    expect(app.natives.appState.listeners.size).toBeGreaterThan(0)
    const perLaunch = app.natives.appState.listeners.size
    await app.relaunch()
    expect(app.natives.appState.listeners.size).toBe(perLaunch)
  })

  it('advance() moves Date, performance.now() and Intl together, and runs animation frames', async () => {
    const app = await renderApp({ seed: 'household', now: '2026-12-01T09:00:00' })
    const date = Date.now()
    const perf = performance.now()
    await app.advance(60_000)
    // The PIN lockout and the admin unlock window run on performance.now().
    expect(performance.now() - perf).toBe(60_000)
    expect(Date.now() - date).toBe(60_000)
    expect(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', dateStyle: 'short' }).format()).toBe('12/1/26')
    // A frame callback runs as part of settling, like any other work that is due.
    let framed = false
    requestAnimationFrame(() => (framed = true))
    await app.waitForIdle()
    expect(framed).toBe(true)
  })

  it('press() touches before it clicks, so root touch listeners (idle, sleep wake) see it', async () => {
    const app = await renderApp({ seed: 'household' })
    const seen: string[] = []
    const record = (e: Event) => void seen.push(e.type)
    document.addEventListener('touchstart', record)
    document.addEventListener('touchend', record)
    document.addEventListener('click', record)
    try {
      await app.press('Lists tab')
    } finally {
      document.removeEventListener('touchstart', record)
      document.removeEventListener('touchend', record)
      document.removeEventListener('click', record)
    }
    expect(seen).toEqual(['touchstart', 'touchend', 'click'])
  })

  it('a Modal takes the screen, an open Alert takes every touch, and one left open fails the test', async () => {
    const app = await renderApp({ seed: 'household' })
    await app.press('Lists tab')
    await app.press('Create new list')
    // The New List sheet is up: only its contents are on screen.
    expect(app.screen.dialogs()).toHaveLength(1)
    expect(app.screen.queryByLabel('Lists tab')).toBeNull()
    await expect(app.press('Lists tab')).rejects.toThrow(/nothing to press matches "Lists tab" in the topmost Modal/)
    await app.type('List name', 'Groceries')
    await app.press('Create list')
    expect(app.screen.dialogs()).toEqual([])

    // Delete asks first (Alert.alert): nothing can be pressed until it is answered.
    await app.press('Delete list')
    await expect(app.press('Lists tab')).rejects.toThrow(/the alert "Delete List" is open/)
    await app.answerAlert('Cancel')
    await app.press('Delete list')
    await expect(app.unmount()).rejects.toThrow(/alert\(s\) still open \(answer them with app\.answerAlert\): "Delete List"/)
  })

  it('type() stops at the field maxLength, as the keyboard would', async () => {
    const app = await renderApp({ seed: 'fresh' })
    await app.type('Household name', 'Home'.repeat(40))
    expect(app.screen.getByLabel('Household name')).toHaveProperty('value', 'Home'.repeat(30))
  })

  it('routes like expo-router 6: navigate pushes, dismissTo merges params, dismiss(n) pops n', async () => {
    const app = await renderApp({ seed: 'household', device: 'iphone' })
    const { router } = await import('expo-router')
    const run = async (fn: () => void) => {
      await act(async () => fn())
      await app.waitForIdle()
    }
    await run(() => router.navigate('/settings/about'))
    await run(() => router.navigate('/settings/appearance'))
    // navigate to the focused route updates it in place.
    await run(() => router.navigate({ pathname: '/settings/appearance', params: { tab: 'x' } }))
    expect(app.route()).toMatchObject({ pathname: '/settings/appearance', params: { tab: 'x' }, stack: ['(tabs)', 'settings/about', 'settings/appearance'] })
    await run(() => router.dismissTo({ pathname: '/settings/about', params: { notice: 'saved' } }))
    expect(app.route()).toMatchObject({ pathname: '/settings/about', params: { notice: 'saved' }, stack: ['(tabs)', 'settings/about'] })
    await run(() => router.push('/settings/appearance'))
    await run(() => router.dismiss(2))
    expect(app.route()).toMatchObject({ pathname: '/calendar', stack: ['(tabs)'] })
  })

  it('cleans up after a renderApp that fails part-way', async () => {
    const error = console.error
    await expect(
      renderApp({
        natives: () => {
          throw new Error('bad natives')
        },
      })
    ).rejects.toThrow('bad natives')
    expect(vi.isFakeTimers()).toBe(false)
    expect(console.error).toBe(error)
    // And the next app in the same test starts clean.
    const app = await renderApp({ seed: 'household' })
    expect(app.route().pathname).toBe('/calendar')
  })

  it('fails on a timer still pending after unmount, naming where it was set', async () => {
    const app = await renderApp({ seed: 'household' })
    setTimeout(() => {}, 60_000)
    await expect(app.unmount()).rejects.toThrow(/1 timer\(s\) still pending after the app unmounted:\n.*due in 60000 ms[\s\S]*self\.test\.tsx/)
  })

  it('fails on a native listener a component never removed, naming where it was added', async () => {
    const app = await renderApp({ seed: 'household' })
    const { AppState } = await import('react-native')
    AppState.addEventListener('change', () => {})
    await expect(app.unmount()).rejects.toThrow(/1 native listener\(s\) still registered after the app unmounted:\n {2}- AppState change, added at[\s\S]*self\.test\.tsx/)
  })

  it('exempts one process-lifetime listener per site, not every one added there', () => {
    const site = 'Error\n    at watchAppStateForKroger (/x/apps/mobile/components/grocery/krogerRuntime.ts:75:12)'
    const listeners = [() => {}, () => {}, () => {}]
    const origins = new Map<unknown, string>(listeners.map((l) => [l, site]))
    expect(leftListeners({ 'AppState change': new Set(listeners.slice(0, 1)) }, origins)).toEqual([])
    expect(leftListeners({ 'AppState change': new Set(listeners) }, origins)).toHaveLength(2)
  })

  it('fails on console.error unless the journey allowed it', async () => {
    const app = await renderApp({ seed: 'household' })
    console.error('expected in this test: boom')
    await expect(app.unmount()).rejects.toThrow(/console\.error was called[\s\S]*boom/)

    const again = await renderApp({ seed: 'household' })
    again.allowConsoleError(/boom/)
    console.error('expected in this test: boom')
    await expect(again.unmount()).resolves.toBeUndefined()
  })

  it('fails on a query still fetching at teardown', async () => {
    const app = await renderApp({ seed: 'household' })
    void app.natives.queryClients[0].fetchQuery({ queryKey: ['never-settles'], queryFn: () => new Promise(() => {}) }).catch(() => {})
    await expect(app.unmount()).rejects.toThrow(/queries still fetching at teardown: \["never-settles"\]/)
  })

  it('fails on a fetch no route answers', async () => {
    const app = await renderApp({ seed: 'household' })
    await expect(fetch('https://example.invalid/weather')).rejects.toThrow(/no fetch route for GET https:\/\/example\.invalid\/weather/)
    await expect(app.unmount()).rejects.toThrow(/fetch with no route: GET https:\/\/example\.invalid\/weather/)
  })

  it('fails on a native module required with no fake', async () => {
    const app = await renderApp({ seed: 'household' })
    // A lazy require of a native package the setup does not answer (as a new app file might add).
    expect(() => require('expo-not-faked-here')).toThrow()
    await expect(app.unmount()).rejects.toThrow(/native module\(s\) required with no fake \(add one in integration\/setup\.ts\): expo-not-faked-here/)
  })
})
