/**
 * The harness checks itself: a relaunch is a real cold start that keeps the
 * device, and the leak guard fails a test for each thing it promises to catch.
 */
import { describe, expect, it } from 'vitest'
import { renderApp } from './app'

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
  })

  it('fails on a timer still pending after unmount, naming where it was set', async () => {
    const app = await renderApp({ seed: 'household' })
    setTimeout(() => {}, 60_000)
    await expect(app.unmount()).rejects.toThrow(/1 timer\(s\) still pending after the app unmounted:\n.*due in 60000 ms[\s\S]*self\.test\.tsx/)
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
})
