/**
 * renderApp(): the whole app, in process. The real app/_layout.tsx and route
 * modules, real repositories over node:sqlite on a database file, the real
 * change bus, hooks, HouseholdContext and QueryClient, under jsdom. Only the
 * native layer is faked (setup.ts mocks it; natives.ts, rn.tsx, router.tsx).
 *
 *   const app = await renderApp({ seed: 'household', now: '2026-12-01T09:00:00' })
 *   await app.press('Lists tab')
 *   await app.type('List name', 'Groceries')
 *   expect(app.route().pathname).toBe('/lists')
 *   expect(app.db.all('SELECT * FROM lists')).toHaveLength(1)
 *   await app.relaunch()
 *
 * Every action runs inside act() and returns once the app is idle: no timer
 * due, no query fetching, no mutation pending. Time only moves with
 * app.advance(ms). See integration/README.md.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'
import type { QueryClient } from '@tanstack/react-query'
import { installClock, type FakeClock } from './clock'
import { captureConsoleErrors, formatLeaks, inFlight, leftListeners, type ConsoleCapture } from './leaks'
import { createScreen, describeMatcher, type Matcher, type Screen } from './screen'
import { seedDatabase, type Seed } from './seed'
import { createWorld, DEVICES, hasWorld, setWorld, type DeviceSpec, type World } from './world'
import type { Href, RouteInfo, RouterStore } from './router'
import type { Repos } from '../../lib/db/repos/types'

export interface RenderAppOptions {
  /** The database the app finds on launch. Default 'household'. */
  seed?: Seed
  /** The fake clock's start, as local wall time in the test zone (America/New_York). Default 2026-12-01T09:00:00. */
  now?: string | Date
  /** 'ipad' (default, 1080x810 landscape) or 'iphone', or a full spec. */
  device?: DeviceSpec['kind'] | DeviceSpec
  /**
   * 'calendar' (default): a seeded device has Today turned off, unless the seed stored a choice, and owes no notice about
   * it, so journeys about other screens begin on the calendar. 'default': what the device itself does with this seed.
   */
  start?: 'calendar' | 'default'
  /** Change the fakes before launch (permission answers, native modules, fetch routes). */
  natives?: (w: World) => void
}

export interface App {
  screen: Screen
  /**
   * Tap a button, radio, switch or tab by its accessibility label, or by the text inside it: a
   * touchstart and touchend (bubbling, so root touch listeners see them), then a click. While a Modal
   * is up only its contents can be pressed; while an Alert is open nothing can.
   */
  press(target: Matcher | HTMLElement): Promise<void>
  /** Replace a text field's text (found by label or placeholder), cut to its maxLength as typing would. */
  type(field: Matcher, text: string): Promise<void>
  /** Press return in a text field (onSubmitEditing). */
  submit(field: Matcher): Promise<void>
  /** Navigate from outside the UI (a notification tap or the app's own router.push would). */
  navigate(href: Href): Promise<void>
  /** A deep link reaching the running app: pushed screens above the target's navigator are popped. */
  openLink(href: Href): Promise<void>
  route(): RouteInfo
  /** Run due timers, queries and mutations until nothing is left to do now. */
  waitForIdle(): Promise<void>
  /** Move the fake clock forward, firing every timer due on the way, then settle. */
  advance(ms: number): Promise<void>
  /** Answer the newest open Alert.alert by pressing its button. */
  answerAlert(button: Matcher): Promise<void>
  /** Read the database file directly (committed rows, through a separate connection). */
  db: { all<T = Record<string, unknown>>(sql: string, ...params: (string | number | null)[]): T[]; get<T = Record<string, unknown>>(sql: string, ...params: (string | number | null)[]): T | undefined }
  /**
   * The running app's repositories (its own getRepos(), so writes emit on its change bus): a write
   * from outside the UI, as household sync or another screen would make it. Follow with waitForIdle().
   */
  repos(): Promise<Repos>
  /** The device: Keychain, notifications, alerts, haptics, opened URLs, fetch routes. */
  natives: World
  clock: FakeClock
  /** Let console.error calls matching `pattern` pass the leak guard. */
  allowConsoleError(pattern: RegExp): void
  /**
   * A cold start: unmount, check for leaks, reset the module graph (the bus, getDb, the
   * QueryClient and every module-level singleton start again) and launch on the same database
   * file and the same device (Keychain, notification state). The fake clock keeps running.
   * With `link`, the app is started by that deep link: its screen is the only one in the stack.
   */
  relaunch(link?: Href): Promise<void>
  /** Unmount and run the leak guard now (the afterEach in setup.ts does this for every test). */
  unmount(): Promise<void>
}

type HarnessRouter = {
  RouterRoot: React.ComponentType<{ store: RouterStore; Layout: React.ComponentType }>
  RouterStore: new (table: ReturnType<HarnessRouter['buildRouteTable']>) => RouterStore
  buildRouteTable: (glob: Record<string, () => Promise<unknown>>) => RouterStore['table']
  loadRouteModules: (table: RouterStore['table']) => Promise<void>
  appRouteFiles: () => Record<string, () => Promise<unknown>>
}

interface Launch {
  root: Root
  host: HTMLElement
  store: RouterStore
}

let active: { teardown: () => Promise<void> } | null = null

const realTick = () => new Promise<void>((resolve) => setImmediate(resolve))

export async function renderApp(opts: RenderAppOptions = {}): Promise<App> {
  if (active) throw new Error('renderApp: an app is already running in this test; use app.relaunch() for a restart')
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

  const device = typeof opts.device === 'object' ? opts.device : DEVICES[opts.device ?? 'ipad']
  const dbDir = mkdtempSync(join(tmpdir(), 'openslate-it-'))
  const w = createWorld(device, dbDir, join(dbDir, 'openslate.db'))
  // Everything below is undone by teardown(), whatever step fails.
  let clock: FakeClock | null = null
  let consoleCapture: ConsoleCapture | null = null
  let launch: Launch | null = null
  let reader: DatabaseSync | null = null
  const problems: string[] = []

  const clients = (): QueryClient[] => w.queryClients
  const theClock = () => clock!

  const waitForIdle = async () => {
    let quiet = 0
    for (let round = 0; round < 500; round++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
        await realTick()
      })
      // Run what is due now: a zero-delay timer set while timers ran (due 1 ms later, fake-timers'
      // rule) or an animation frame (rAF-driven focus and scrolling settle like any other work).
      const settle = theClock().nextSettle()
      if (settle !== Infinity) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(settle)
        })
        quiet = 0
        continue
      }
      const { fetching, mutating } = inFlight(clients())
      if (fetching.length > 0 || mutating > 0) {
        quiet = 0
        continue
      }
      if (++quiet >= 2) return
    }
    const { fetching, mutating } = inFlight(clients())
    throw new Error(
      `waitForIdle: the app did not settle (fetching ${fetching.join(', ') || 'nothing'}, ${mutating} mutating, timers due in ${theClock()
        .pending()
        .filter((t) => t.dueIn <= 1 || t.type === 'AnimationFrame')
        .map((t) => `${t.dueIn} ms from ${t.createdBy}`)
        .join('; ')})`
    )
  }

  const start = async (link: Href = '/') => {
    // Every launch is a cold start: a new module graph, so the bus, getDb(), the QueryClient and
    // every other module-level singleton begin again (and nothing leaks from an earlier test).
    vi.resetModules()
    // The mocked expo-router of that graph.
    const er = (await import('expo-router')) as unknown as { __harness: HarnessRouter }
    const h = er.__harness
    const table = h.buildRouteTable(h.appRouteFiles())
    await h.loadRouteModules(table)
    const store = new h.RouterStore(table)
    store.navigate(link, 'push')
    const rootLayout = table.modules.get('app/_layout.tsx')
    if (!rootLayout) throw new Error('renderApp: app/_layout.tsx did not load')
    const host = document.createElement('div')
    host.setAttribute('data-app-root', 'true')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(<h.RouterRoot store={store} Layout={rootLayout.default as React.ComponentType} />)
    })
    launch = { root, host, store }
    await waitForIdle()
  }

  /** Unmount, let cleanups run, and collect what is still alive. Returns the leak report text or null. */
  const stop = async (): Promise<string | null> => {
    if (!launch) return null
    const { root, host } = launch
    launch = null
    const { fetching, mutating } = inFlight(clients())
    await act(async () => root.unmount())
    host.remove()
    // What a process exit drops: cached queries (their garbage-collection timers) and the
    // client's focus/online subscriptions.
    for (const qc of clients()) {
      // destroy() drops each one's garbage-collection timer; clear() alone keeps mutations' timers.
      for (const q of qc.getQueryCache().getAll()) q.destroy()
      for (const m of qc.getMutationCache().getAll()) m.destroy()
      qc.clear()
      qc.unmount()
    }
    w.queryClients.length = 0
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
      await realTick()
    })
    for (const d of w.drivers) d.close()
    w.drivers.clear()
    const listenerSets = { 'AppState change': w.appState.listeners, 'window size': w.windowListeners, 'notification response': w.notifications.responseListeners }
    const listeners = leftListeners(listenerSets, w.listenerOrigins)
    // An exit drops every listener, module-level ones included: the next launch starts with none.
    for (const set of Object.values(listenerSets)) set.clear()
    w.listenerOrigins.clear()
    const openAlerts = w.alerts.filter((a) => a.open).map((a) => a.title)
    for (const a of w.alerts) a.open = false
    return formatLeaks({
      timers: theClock().pending(),
      listeners,
      fetching,
      mutating,
      openAlerts,
      consoleErrors: consoleCapture!.unexpected().splice(0),
      unroutedFetches: w.unroutedFetches.splice(0),
      unmappedRequires: w.unmappedRequires.splice(0),
    })
  }

  const teardown = async () => {
    active = null
    let leaks: string | null = null
    try {
      leaks = await stop()
    } finally {
      reader?.close()
      reader = null
      consoleCapture?.restore()
      clock?.uninstall()
      setWorld(null)
      rmSync(dbDir, { recursive: true, force: true })
    }
    const all = [...problems, ...(leaks ? [leaks] : [])]
    if (all.length > 0) throw new Error(all.join('\n\n'))
  }

  const current = () => {
    if (!launch) throw new Error('the app is not running (unmounted, or relaunch() failed)')
    return launch
  }

  /** An iOS alert takes every touch until it is answered. */
  const noOpenAlert = (action: string) => {
    const open = w.alerts.filter((a) => a.open)
    if (open.length > 0)
      throw new Error(`${action}: the alert "${open[open.length - 1].title}" is open and takes every touch; answer it with app.answerAlert(button) first`)
  }

  const findPressable = (target: Matcher | HTMLElement): HTMLElement => {
    if (typeof target !== 'string' && !(target instanceof RegExp)) return target
    const hits = app.screen.getAllPressable(target)
    if (hits.length === 1) return hits[0]
    if (hits.length === 0)
      throw new Error(
        `press: nothing to press matches ${describeMatcher(target)}${app.screen.dialogs().length > 0 ? ' in the topmost Modal' : ''}.\nButtons on screen: ${app.screen.buttons().join(' | ')}`
      )
    throw new Error(`press: ${hits.length} pressables match ${describeMatcher(target)}: ${hits.map((h) => h.getAttribute('aria-label') ?? h.textContent).join(' | ')}`)
  }

  const findField = (field: Matcher): HTMLInputElement => {
    const inputs = app.screen.fields()
    const want = (v: string | null) => (typeof field === 'string' ? v === field : v !== null && field.test(v))
    const hits = inputs.filter((el) => want(el.getAttribute('aria-label'))).concat(inputs.filter((el) => !want(el.getAttribute('aria-label')) && want(el.getAttribute('placeholder'))))
    if (hits.length !== 1)
      throw new Error(
        `type: ${hits.length} text fields match ${describeMatcher(field)}. Fields on screen: ${inputs.map((i) => i.getAttribute('aria-label') ?? i.getAttribute('placeholder')).join(' | ')}`
      )
    if (hits[0].disabled) throw new Error(`type: the field ${describeMatcher(field)} is not editable`)
    return hits[0]
  }

  /** A finger down and up on `el` (bubbling, so root touch listeners such as the screensaver's idle reset see it). */
  const touch = (el: HTMLElement) => {
    const make = (type: string) => (typeof TouchEvent === 'function' ? new TouchEvent(type, { bubbles: true, cancelable: true }) : new Event(type, { bubbles: true, cancelable: true }))
    el.dispatchEvent(make('touchstart'))
    el.dispatchEvent(make('touchend'))
  }

  const app: App = {
    screen: createScreen(() => current().host),
    async press(target) {
      current()
      noOpenAlert('press')
      const el = findPressable(target)
      if (el.getAttribute('aria-disabled') === 'true') throw new Error(`press: ${describeMatcher(target as Matcher)} is disabled`)
      await act(async () => {
        touch(el)
        el.click()
      })
      await waitForIdle()
    },
    async type(field, text) {
      current()
      noOpenAlert('type')
      const el = findField(field)
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      // The native field stops at maxLength, as typing would.
      const value = el.maxLength > 0 ? text.slice(0, el.maxLength) : text
      await act(async () => {
        touch(el)
        el.focus()
        Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await waitForIdle()
    },
    async submit(field) {
      current()
      noOpenAlert('submit')
      const el = findField(field)
      await act(async () => {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      await waitForIdle()
    },
    async navigate(href) {
      const { store } = current()
      await act(async () => store.router.push(href))
      await waitForIdle()
    },
    async openLink(href) {
      const { store } = current()
      await act(async () => {
        const url = `skylite://${typeof href === 'string' ? href : href.pathname}`
        for (const listener of [...w.linkListeners]) listener({ url })
        store.openLink(href)
      })
      await waitForIdle()
    },
    route: () => current().store.route(),
    waitForIdle,
    async advance(ms) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms)
      })
      await waitForIdle()
    },
    async answerAlert(button) {
      const open = w.alerts.filter((a) => a.open)
      const alert = open[open.length - 1]
      if (!alert) throw new Error(`answerAlert: no alert is open (pressing ${describeMatcher(button)})`)
      const b = alert.buttons.find((x) => (typeof button === 'string' ? x.text === button : button.test(x.text ?? '')))
      if (!b) throw new Error(`answerAlert: "${alert.title}" has no button ${describeMatcher(button)} (has ${alert.buttons.map((x) => x.text).join(', ')})`)
      alert.open = false
      await act(async () => b.onPress?.())
      await waitForIdle()
    },
    db: {
      all: (sql, ...params) => {
        reader ??= new DatabaseSync(w.dbPath)
        return reader
          .prepare(sql)
          .all(...params)
          .map((r) => ({ ...r })) as never
      },
      get: (sql, ...params) => {
        reader ??= new DatabaseSync(w.dbPath)
        const row = reader.prepare(sql).get(...params)
        return (row ? { ...row } : undefined) as never
      },
    },
    async repos() {
      current()
      // Resolves to the module instance of the current launch (start() reset the graph).
      const client = await import('../../lib/db/client')
      return client.getRepos()
    },
    natives: w,
    get clock() {
      return theClock()
    },
    allowConsoleError: (p) => consoleCapture!.allow(p),
    async relaunch(link) {
      const leaks = await stop()
      if (leaks) problems.push(`Before relaunch: ${leaks}`)
      reader?.close()
      reader = null
      await start(link)
    },
    async unmount() {
      await teardown()
    },
  }

  active = { teardown }
  try {
    setWorld(w)
    const fs = await import('./files')
    fs.fakeFs().reset()
    clock = installClock(typeof opts.now === 'object' ? opts.now : new Date(opts.now ?? '2026-12-01T09:00:00'))
    consoleCapture = captureConsoleErrors()
    opts.natives?.(w)
    await seedDatabase(w.dbPath, opts.seed ?? 'household', opts.start ?? 'calendar')
    await start()
  } catch (err) {
    await teardown().catch(() => {})
    throw err
  }
  return app
}

/** setup.ts calls this after every test: unmount the app if one is running and fail on leaks. */
export async function teardownApp(): Promise<void> {
  const a = active
  if (a) await a.teardown()
  else if (hasWorld()) setWorld(null)
}
