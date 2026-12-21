// @vitest-environment jsdom
/**
 * The startup guard (index.ts installs it around the whole app): a route module that fails while expo-router renders
 * it, such as app/_layout.tsx importing a native module that did not register, shows the startup error screen instead
 * of leaving an empty root under the splash; and the watchdog's screens are drawn over the app.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { mount } from './testing/mount'
import { mark, resetTraceForTests, traceEntries } from '../lib/startup/trace'
import { createStartupWatchdog, STARTUP_TIMEOUT_MS } from '../lib/startup/watchdog'

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('./testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    ScrollView: reactNativeMock.View,
    useColorScheme: () => 'light',
    Platform: { OS: 'ios', Version: '17.7' },
  }
})

const { StartupGuard, createGuardProvider } = await import('./StartupGuard')

function Route({ fail }: { fail: boolean }) {
  if (fail) throw new Error("Cannot find native module 'FileSystem'")
  return createElement('span', null, 'ROUTE')
}

afterEach(() => {
  resetTraceForTests()
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

function guard(fail: boolean, watchdog = createStartupWatchdog()) {
  const hideSplash = vi.fn()
  const m = mount(createElement(StartupGuard, { watchdog, hideSplash }, createElement(Route, { fail })))
  return { m, hideSplash, watchdog }
}

describe('StartupGuard', () => {
  it('shows the startup error screen when a route module fails to load before the first screen', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mark('router-entry-loaded')
    const { m, hideSplash } = guard(true)
    expect(m.host.textContent).toContain('OpenSlate did not finish starting')
    expect(m.host.textContent).toContain('Last startup step: router-entry-loaded')
    expect(m.host.textContent).not.toContain('ROUTE')
    expect(hideSplash).toHaveBeenCalledTimes(1)
    expect(traceEntries().at(-1)).toMatchObject({ step: 'render:error', detail: "Error: Cannot find native module 'FileSystem'" })
    m.unmount()
  })

  it('renders the app unchanged when nothing fails', () => {
    const { m, hideSplash } = guard(false)
    expect(m.host.textContent).toBe('ROUTE')
    expect(hideSplash).not.toHaveBeenCalled()
    m.unmount()
  })

  it('does not turn an error after the first screen into a startup failure', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const watchdog = createStartupWatchdog()
    watchdog.reachedFirstScreen()
    const hideSplash = vi.fn()
    // The guard passes the error on: with no boundary above it, the root fails as it would without the guard.
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    expect(() =>
      act(() => root.render(createElement(StartupGuard, { watchdog, hideSplash }, createElement(Route, { fail: true }))))
    ).toThrow("Cannot find native module 'FileSystem'")
    expect(host.textContent).not.toContain('did not finish starting')
    expect(hideSplash).not.toHaveBeenCalled()
    act(() => root.unmount())
  })

  it("draws the watchdog's screens over the app: stalled, then updating data, then gone", () => {
    vi.useFakeTimers()
    const watchdog = createStartupWatchdog()
    watchdog.start()
    const { m } = guard(false, watchdog)
    mark('theme:load')
    act(() => vi.advanceTimersByTime(STARTUP_TIMEOUT_MS))
    expect(m.host.textContent).toContain('ROUTE')
    expect(m.host.textContent).toContain('OpenSlate did not finish starting')
    expect(m.host.textContent).toContain('Last startup step: theme:load')
    act(() => mark('db:migrate:v8'))
    act(() => vi.advanceTimersByTime(STARTUP_TIMEOUT_MS))
    expect(m.host.textContent).toContain('Updating your data…')
    expect(m.host.textContent).toContain('Current step: db:migrate:v8')
    expect(m.host.textContent).not.toContain('did not finish starting')
    act(() => watchdog.reachedFirstScreen())
    expect(m.host.textContent).toBe('ROUTE')
    m.unmount()
  })

  it('stops the watchdog when a route fails, so a stall later never replaces the error screen with the timeout one', () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const watchdog = createStartupWatchdog()
    watchdog.start()
    mark('router-entry-loaded')
    const { m } = guard(true, watchdog)
    act(() => vi.advanceTimersByTime(STARTUP_TIMEOUT_MS * 3))
    expect(watchdog.state()).toBe('waiting')
    expect(traceEntries().map((e) => e.step)).not.toContain('watchdog:timeout')
    expect(m.host.textContent).toContain('Last startup step: router-entry-loaded')
    m.unmount()
  })

  it('wraps only the main surface: the first rootTag gets the guard, any other surface passes through', () => {
    const provider = createGuardProvider(false)
    expect(provider({ rootTag: 1 })).toBe(StartupGuard)
    expect(provider({ rootTag: 1 })).toBe(StartupGuard)
    const other = provider({ rootTag: 11 })
    expect(other).not.toBe(StartupGuard)
    const Other = other
    const m = mount(createElement(Other, null, createElement(Route, { fail: false })))
    expect(m.host.textContent).toBe('ROUTE')
    m.unmount()
  })

  it('without a rootTag, skips the guard in development and keeps it in a release build', () => {
    expect(createGuardProvider(true)({})).not.toBe(StartupGuard)
    expect(createGuardProvider(false)({})).toBe(StartupGuard)
    expect(createGuardProvider(false)(undefined)).toBe(StartupGuard)
  })
})
