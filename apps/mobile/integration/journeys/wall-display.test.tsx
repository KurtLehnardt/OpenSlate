/**
 * Wall display (#180): "Keep the screen on" in Settings > Display, over a restart, with the screensaver on and off,
 * through sleep mode, under a sheet and in the background; and the Guided Access guide. The screensaver starts
 * after 5 minutes and sleep mode runs from 22:00 to 06:00 (their defaults).
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
import type { AppStateName } from '../harness/world'

const MINUTE = 60_000
const SWITCH = 'Keep the screen on'

const stored = (app: App) => app.db.all<{ value: string }>(`SELECT value FROM kv WHERE key = 'display.keepScreenOn'`).map((r) => r.value)
const held = (app: App) => app.natives.keepAwake

async function appState(app: App, state: AppStateName) {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}

/** Settings > Display, as a person gets there on the iPad: More, then the Display category. */
async function openDisplaySettings(app: App) {
  await app.navigate('/settings/menu/display')
}

const overlayUp = (app: App) => app.screen.dialogs().length > 0

it('keep the screen on: off by default, on, restarted, with the screensaver, asleep, under a sheet, in the background, off', async () => {
  const app = await renderApp({ seed: 'household', now: '2026-12-01T21:00:00' })

  // A device that never chose is as it was: nothing holds the screen, nothing is stored.
  expect(held(app)).toBe(false)
  expect(stored(app)).toEqual([])
  await openDisplaySettings(app)
  expect(app.screen.getByLabel(SWITCH).getAttribute('aria-checked')).toBe('false')

  await app.press(SWITCH)
  expect(app.screen.getByLabel(SWITCH).getAttribute('aria-checked')).toBe('true')
  expect(stored(app)).toEqual(['1'])
  expect(held(app)).toBe(true)
  // This device's own: nothing for household sync to send.
  expect(app.db.all(`SELECT * FROM change_log WHERE table_name = 'kv'`)).toEqual([])

  await app.relaunch()
  expect(held(app)).toBe(true)
  await openDisplaySettings(app)
  expect(app.screen.getByLabel(SWITCH).getAttribute('aria-checked')).toBe('true')

  // In the app switcher the app is still in front; in the background it is not.
  await appState(app, 'inactive')
  expect(held(app)).toBe(true)
  await appState(app, 'background')
  expect(held(app)).toBe(false)
  await appState(app, 'active')
  expect(held(app)).toBe(true)

  // With the screensaver on it still runs, and the screen stays held.
  await app.navigate('/settings/screensaver')
  await app.press('Enable screensaver')
  await app.advance(5 * MINUTE + 2_000)
  expect(overlayUp(app)).toBe(true)
  expect(held(app)).toBe(true)
  await app.relaunch()

  // Under a sheet.
  await app.press('Lists tab')
  await app.press('Create new list')
  expect(overlayUp(app)).toBe(true)
  expect(held(app)).toBe(true)
  await appState(app, 'background')
  expect(held(app)).toBe(false)
  await appState(app, 'active')
  expect(held(app)).toBe(true)
  await app.relaunch()

  // Sleep mode still darkens the screen and lets go of it.
  await app.navigate('/settings/sleep')
  await app.press('Enable sleep mode')
  await app.advance(60 * MINUTE)
  expect(app.screen.getByLabel(/^Sleep mode\. The screen is dark until/)).toBeTruthy()
  expect(held(app)).toBe(false)
  await app.advance(8 * 60 * MINUTE)
  expect(held(app)).toBe(true)

  // Off: back to what the screensaver alone does.
  await openDisplaySettings(app)
  if (overlayUp(app)) await app.press(app.screen.dialogs().at(-1)!.querySelector<HTMLElement>('[role="button"]')!)
  await app.press(SWITCH)
  expect(stored(app)).toEqual(['0'])
  expect(held(app)).toBe(true)
  await app.navigate('/settings/screensaver')
  await app.press('Enable screensaver')
  expect(held(app)).toBe(false)

  // Off and on again with no screensaver: at once, both ways.
  await openDisplaySettings(app)
  await app.press(SWITCH)
  expect(held(app)).toBe(true)
  await app.press(SWITCH)
  expect(held(app)).toBe(false)
  await app.relaunch()
  expect(held(app)).toBe(false)
}, 120_000)

it('a choice that cannot be saved is put back and reported', async () => {
  const app = await renderApp({ seed: 'household' })
  const db = await (await import('../../lib/db/client')).getDb()
  await db.exec(`CREATE TEMP TRIGGER no_keep BEFORE INSERT ON kv WHEN NEW.key = 'display.keepScreenOn' BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
  app.allowConsoleError(/wall-display.*disk full/)
  await openDisplaySettings(app)
  await app.press(SWITCH)

  expect(app.natives.alerts.map((a) => a.title)).toEqual(['Could not save'])
  await app.answerAlert('OK')
  expect(app.screen.getByLabel(SWITCH).getAttribute('aria-checked')).toBe('false')
  expect(held(app)).toBe(false)
  expect(stored(app)).toEqual([])
})

it('the split More pane shows the same section under Display', async () => {
  const app = await renderApp({ seed: 'household' })
  await app.press('More options tab')
  await app.press('Display')
  await app.press(SWITCH)
  expect(held(app)).toBe(true)
  // Other categories have no such switch.
  await app.press('Back to More')
  await app.press('Help & about')
  expect(app.screen.queryByLabel(SWITCH)).toBeNull()
})

describe('the Guided Access guide', () => {
  const stepLabels = (app: App) => app.screen.getAllByLabel(/^Step \d of \d\. /).map((e) => e.getAttribute('aria-label')!)

  it('opens from the section as a screen of numbered steps; with no native call it shows no status', async () => {
    const app = await renderApp({ seed: 'household' })
    await openDisplaySettings(app)
    await app.press('Lock this iPad to OpenSlate')
    expect(app.route().pathname).toBe('/settings/guided-access')
    const labels = stepLabels(app)
    expect(labels.map((l) => l.slice(0, 12))).toEqual(['Step 1 of 5.', 'Step 2 of 5.', 'Step 3 of 5.', 'Step 4 of 5.', 'Step 5 of 5.'])
    expect(app.screen.has('On now')).toBe(false)
    expect(app.screen.has('Guided Access: Off')).toBe(false)
  })

  it('shows its header title and all three notes', async () => {
    const app = await renderApp({ seed: 'household' })
    await openDisplaySettings(app)
    await app.press('Lock this iPad to OpenSlate')
    expect(app.screen.getByTestId('stack-header').textContent).toContain('Guided Access')
    for (const words of [
      'What may not work while it is locked',
      'web links (',
      'End Guided Access first, then start it again.',
      'If you use Sleep mode',
      'if it did not, choose Never.',
      'Emergencies',
      'Crash Detection',
    ])
      expect(app.screen.has(words), words).toBe(true)
  })

  it('on a launch in the background nothing is held until the app comes to the front', async () => {
    const app = await renderApp({ seed: 'household' })
    await openDisplaySettings(app)
    await app.press(SWITCH)
    app.natives.appState.current = 'background'
    await app.relaunch()
    expect(stored(app)).toEqual(['1'])
    expect(held(app)).toBe(false)
    await appState(app, 'active')
    expect(held(app)).toBe(true)
  })

  it('on an iPhone: its own names', async () => {
    const app = await renderApp({ seed: 'household', device: 'iphone' })
    await openDisplaySettings(app)
    await app.press('Lock this iPhone to OpenSlate')
    expect(stepLabels(app)[3]).toContain('side button')
    expect(app.screen.has('iPad')).toBe(false)
  })

  it('says whether Guided Access is on now, and follows it, where the build has the call', async () => {
    let on = false
    const listeners = new Set<(e: { enabled: boolean }) => void>()
    const app = await renderApp({
      seed: 'household',
      natives: (w) => {
        w.nativeModules.OpenSlateTextRecognition = {
          isGuidedAccessEnabledAsync: async () => on,
          addListener: (name: string, fn: (e: { enabled: boolean }) => void) => {
            expect(name).toBe('onGuidedAccessChange')
            listeners.add(fn)
            return { remove: () => void listeners.delete(fn) }
          },
        }
      },
    })
    await app.navigate('/settings/guided-access')
    expect(app.screen.has('Guided Access: Off')).toBe(true)
    // The first reading is on the screen to be read; only a change is announced.
    expect(app.natives.announcements).toEqual([])

    on = true
    await act(async () => listeners.forEach((fn) => fn({ enabled: true })))
    await app.waitForIdle()
    expect(app.screen.has('Guided Access: On now')).toBe(true)
    expect(app.natives.announcements).toEqual(['Guided Access: On now'])

    // A change missed while the app was away is read on the way back.
    on = false
    await appState(app, 'background')
    await appState(app, 'active')
    expect(app.screen.has('Guided Access: Off')).toBe(true)
    expect(app.natives.announcements).toEqual(['Guided Access: On now', 'Guided Access: Off'])

    expect(listeners.size).toBe(1)
    await app.unmount()
    expect(listeners.size).toBe(0)
  })
})
