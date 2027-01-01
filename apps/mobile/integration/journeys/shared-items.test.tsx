/**
 * What was shared to OpenSlate from another app (issue #152, docs/specs/share-extension.md, section 3): it opens in the
 * import that the person would have used by hand, once, and never in the middle of something else.
 */
import { pbkdf2 } from '@noble/hashes/pbkdf2'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { SECURE_KEYS } from '../../lib/db/kv'
import { saveDeviceMode } from '../../lib/device-mode-store'
import { patchScreensaverSettings } from '../../lib/screensaver/persist'
import { patchSleepSettings } from '../../lib/screensaver/sleep-persist'
import { fakeItems, type FakeItems } from '../../lib/share/testing/fake-items'
import { renderApp, type App, type RenderAppOptions } from '../harness/app'
import { fakeFs } from '../harness/files'
import { longText } from '../harness/long-text'
import { seedHousehold, type SeedFn } from '../harness/seed'
import { world, type AppStateName } from '../harness/world'

const PAGE = 'https://www.example.com/tomato-soup'
const SOUP = ['Tomato soup', 'Ingredients', '2 lb tomatoes', '1 onion, chopped', 'Instructions', '1. Soften the onion.', '2. Add the tomatoes.'].join('\n')
const HTML = `<html><head><script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'Recipe',
  name: 'Tomato soup',
  recipeIngredient: ['2 lb tomatoes', '1 onion, chopped'],
  recipeInstructions: ['Soften the onion.', 'Add the tomatoes.'],
})}</script></head><body></body></html>`

const page = () => new Response(HTML, { headers: { 'content-type': 'text/html' } })

const link = (url: string) => ({ kind: 'link', url })
const text = (value: string) => ({ kind: 'text', text: value })
const picture = { kind: 'file', type: 'image/jpeg' }

/** The calendar behind finishes what it does when it is left idle (the month prefetch and its 10 s stall watch). */
const rest = (app: App) => app.advance(20_000)
let running: App | null = null
afterEach(async () => {
  if (running) await rest(running)
  running = null
})

/** The app with the Share extension. `before` fills its folder. */
async function open(before: (items: FakeItems) => void = () => undefined, { natives, ...options }: RenderAppOptions = {}) {
  const items = fakeItems()
  before(items)
  const reads: string[] = []
  const app = await renderApp({
    ...options,
    natives: (w) => {
      w.nativeModules.OpenSlateSharedItems = items.module
      w.nativeModules.OpenSlateTextRecognition = {
        recognizeAsync: async (uri: string) => {
          if (!fakeFs().files.has(uri)) throw new Error('no such file')
          reads.push(uri.split('/').pop()!)
          return { width: 3000, height: 4000, blocks: SOUP.split('\n').map((line, i) => ({ text: line, x: 0.1, y: 0.1 + i * 0.03, width: 0.8, height: 0.02 })) }
        },
      }
      w.fetchRoutes.push(({ url }) => (url === PAGE ? page() : undefined))
      natives?.(w)
    },
  })
  running = app
  return { app, items, reads }
}

async function appState(app: App, state: AppStateName) {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}
/** The person shares something in another app and comes back. */
async function share(app: App, items: FakeItems, n: number, ...parts: unknown[]) {
  await appState(app, 'background')
  items.add(n, ...parts)
  await appState(app, 'active')
}
const at = (app: App) => app.route().pathname
const field = (app: App, label: string) => app.screen.fields().find((f) => f.getAttribute('aria-label') === label)!.value
const recipes = (app: App) => app.db.all<{ title: string }>('SELECT title FROM recipes').map((r) => r.title)
/** The import screen has slid in and goes on by itself. */
const settle = (app: App) => app.advance(1_000)
/** Long enough for a waiting item to be asked for again, and for its screen to go on to the review. */
const later = (app: App) => app.advance(3_000)

describe('what was shared opens its import', () => {
  it('a recipe page: the review is filled in, and nothing is saved before Save', async () => {
    const { app, items } = await open()
    await share(app, items, 1, link(PAGE))
    expect(at(app)).toBe('/recipe/import-link')
    expect(field(app, 'Web address of the recipe')).toBe(PAGE)
    expect(items.items.size).toBe(0)
    await settle(app)
    expect(at(app)).toBe('/recipe/new')
    expect(field(app, 'Recipe title')).toBe('Tomato soup')
    expect(longText(app, 'Ingredients, one per line').split('\n')).toEqual(['2 lb tomatoes', '1 onion, chopped'])
    expect(recipes(app)).toEqual([])
    await app.press('Save recipe')
    expect(recipes(app)).toEqual(['Tomato soup'])
  })

  it('the same when the app was closed', async () => {
    const { app } = await open((items) => items.add(1, link(PAGE)))
    expect(at(app)).toBe('/recipe/import-link')
    await settle(app)
    expect(field(app, 'Recipe title')).toBe('Tomato soup')
  })

  it('a pin: the screen says what to do, and Pinterest is never asked', async () => {
    const { app, items } = await open()
    await share(app, items, 1, link('https://pin.it/abc123'))
    await settle(app)
    expect(at(app)).toBe('/recipe/import-link')
    expect(app.screen.text()).toContain('Pinterest')
    expect(app.natives.fetchCalls.filter((call) => /pin/.test(call.url))).toEqual([])
  })

  it('a link without TLS: the screen says why it cannot be used', async () => {
    const { app, items } = await open()
    await share(app, items, 1, link('http://www.example.com/soup'))
    await settle(app)
    expect(at(app)).toBe('/recipe/import-link')
    expect(app.screen.text()).toContain('https')
    expect(app.natives.fetchCalls.filter((call) => call.url.includes('example.com/soup'))).toEqual([])
  })

  it('a text', async () => {
    const { app, items } = await open()
    await share(app, items, 1, text(SOUP))
    expect(at(app)).toBe('/recipe/import')
    await settle(app)
    expect(at(app)).toBe('/recipe/new')
    expect(field(app, 'Recipe title')).toBe('Tomato soup')
  })

  it('a short recipe with its source: no word is lost, and the page is not fetched', async () => {
    const { app, items } = await open()
    await share(app, items, 1, text(`Garlic toast\n2 slices of bread, 1 clove of garlic\n${PAGE}`))
    await settle(app)
    expect(at(app)).toBe('/recipe/new')
    expect(field(app, 'Recipe title')).toBe('Garlic toast')
    expect(app.screen.text()).toContain('2 slices of bread, 1 clove of garlic')
    expect(app.screen.fields().map((f) => f.value)).toContain(PAGE)
    expect(app.natives.fetchCalls.filter((call) => call.url === PAGE)).toEqual([])
    await app.press('Save recipe')
    expect(app.db.get<{ source_url: string }>('SELECT source_url FROM recipes')).toEqual({ source_url: PAGE })
  })

  it('a text that is no recipe stays in its box with the usual message', async () => {
    const { app, items } = await open()
    await share(app, items, 1, text('***'))
    await settle(app)
    expect(app.natives.alerts.filter((a) => a.open).map((a) => a.title)).toEqual(['No recipe found'])
    await app.answerAlert(/^(OK)?$/)
    expect(at(app)).toBe('/recipe/import')
    expect(longText(app, 'Recipe text to import')).toBe('***')
  })

  it('one picture is read at once, and its file is gone afterwards', async () => {
    const { app, items, reads } = await open()
    items.onTake = (_, folder) => void fakeFs().files.set(`${folder}1.jpg`, 1000)
    await share(app, items, 1, picture)
    await settle(app)
    expect(at(app)).toBe('/recipe/import-photo')
    expect(reads).toEqual(['1.jpg'])
    expect(longText(app, /^Recipe text/)).toContain('2 lb tomatoes')
    expect([...fakeFs().files.keys()].filter((file) => file.includes('shared-items'))).toEqual([])
    await app.press('Continue to review')
    expect(field(app, 'Recipe title')).toBe('Tomato soup')
  })

  it('several pictures are the pages of one recipe, which wait for Read', async () => {
    const { app, items, reads } = await open()
    items.onTake = (_, folder) => ['1.jpg', '2.jpg'].forEach((name) => fakeFs().files.set(`${folder}${name}`, 1000))
    await share(app, items, 1, picture, picture)
    await settle(app)
    expect(reads).toEqual([])
    await app.press('Read 2 pages')
    expect(reads).toEqual(['1.jpg', '2.jpg'])
  })
})

describe('once', () => {
  it('after a start nothing that a screen took comes back', async () => {
    const { app, items } = await open()
    await share(app, items, 1, text(SOUP))
    expect(at(app)).toBe('/recipe/import')
    await rest(app)
    await app.relaunch()
    await settle(app)
    expect(at(app)).toBe('/calendar')
  })

  it('what no screen took yet is shown at the next start', async () => {
    const { app, items } = await open((i) => {
      i.locked = true
      i.add(1, text(SOUP))
    })
    await rest(app)
    expect(at(app)).toBe('/calendar')
    items.locked = false
    await app.relaunch()
    expect(at(app)).toBe('/recipe/import')
  })

  it('several come one after the other, each when the one before is done', async () => {
    const { app, items } = await open()
    items.add(2, text(SOUP.replace('Tomato', 'Second')))
    await share(app, items, 1, text(SOUP))
    await settle(app)
    expect(field(app, 'Recipe title')).toBe('Tomato soup')
    await app.advance(60_000)
    expect(items.items.size).toBe(1)
    await app.press('Save recipe')
    await later(app)
    expect(field(app, 'Recipe title')).toBe('Second soup')
  })

  it('what cannot be taken is said once, and its empty screen does not come back', async () => {
    const { app, items } = await open()
    items.full = true
    await share(app, items, 1, text(SOUP))
    await settle(app)
    expect(app.natives.alerts.filter((a) => a.open).map((a) => a.title)).toEqual(['The shared item could not be opened.'])
    expect(at(app)).toBe('/calendar')
    await app.answerAlert(/^(OK)?$/)
    await appState(app, 'background')
    await appState(app, 'active')
    await app.advance(30_000)
    expect([at(app), app.natives.alerts.length, items.items.size]).toEqual(['/calendar', 1, 1])
    items.full = false
    await app.relaunch()
    await settle(app)
    expect(field(app, 'Recipe title')).toBe('Tomato soup')
  })

  it('a link from outside that names an item gets nothing', async () => {
    const { app, items } = await open()
    items.locked = true
    const id = items.add(1, text(SOUP))
    await app.openLink({ pathname: '/recipe/import', params: { shared: id } } as never)
    await settle(app)
    expect(at(app)).toBe('/recipe/import')
    expect(longText(app, 'Recipe text to import')).toBe('')
    expect(items.calls).not.toContain('take')
  })
})

describe('an import that stopped gives way to what is shared next', () => {
  const PIN = 'https://pin.it/abc123'
  const ADDRESS = 'Web address of the recipe'
  const filledIn = async (app: App) => {
    await settle(app)
    expect(at(app)).toBe('/recipe/new')
    expect(field(app, 'Recipe title')).toBe('Tomato soup')
  }
  const slow = (answer: Promise<Response>): RenderAppOptions => ({
    natives: (w) => void w.fetchRoutes.unshift(({ url }) => (url === PAGE ? answer : undefined)),
  })

  it.each([
    ['a pin', PIN, 'Pinterest'],
    ['a link without TLS', 'http://www.example.com/soup', 'https'],
    ['a page that cannot be fetched', 'https://www.example.com/gone', 'Could not reach that site'],
  ])('%s, and then the link of the page', async (_, first, advice) => {
    const gone = (w: ReturnType<typeof world>) => void w.fetchRoutes.push(({ url }) => (url.endsWith('/gone') ? Promise.reject(new TypeError('Network request failed')) : undefined))
    const { app, items } = await open(undefined, { natives: gone })
    await share(app, items, 1, link(first))
    await settle(app)
    expect([at(app), field(app, ADDRESS)]).toEqual(['/recipe/import-link', first])
    expect(app.screen.text()).toContain(advice)
    await share(app, items, 2, link(PAGE))
    expect([at(app), field(app, ADDRESS)]).toEqual(['/recipe/import-link', PAGE])
    await filledIn(app)
    // The old advice is not under the review either.
    await app.press('Cancel import and discard')
    await app.answerAlert('Discard')
    expect(at(app)).toBe('/calendar')
  })

  it('a text without a recipe, and then a link', async () => {
    const { app, items } = await open()
    await share(app, items, 1, text('***'))
    await settle(app)
    await app.answerAlert(/^(OK)?$/)
    await share(app, items, 2, link(PAGE))
    await filledIn(app)
  })

  it('an address that the person changed stays', async () => {
    const { app, items } = await open()
    await share(app, items, 1, link(PIN))
    await settle(app)
    await app.type(ADDRESS, 'https://www.example.com/my')
    await share(app, items, 2, link(PAGE))
    await app.advance(30_000)
    expect([at(app), field(app, ADDRESS), items.items.size]).toEqual(['/recipe/import-link', 'https://www.example.com/my', 1])
    await app.press('Open the shared item')
    await filledIn(app)
    await app.press('Save recipe')
    await settle(app)
    expect([at(app), field(app, ADDRESS)]).toEqual(['/recipe/import-link', 'https://www.example.com/my'])
  })

  it('text that was read from a picture stays', async () => {
    const { app, items } = await open()
    items.onTake = (_, folder) => void fakeFs().files.set(`${folder}1.jpg`, 1000)
    await share(app, items, 1, picture)
    await settle(app)
    await share(app, items, 2, link(PAGE))
    await app.advance(30_000)
    expect([at(app), items.items.size]).toEqual(['/recipe/import-photo', 1])
    expect(longText(app, /^Recipe text/)).toContain('2 lb tomatoes')
  })

  it('one that is still loading goes on, and its review stays', async () => {
    let answer: (page: Response) => void = () => undefined
    const { app, items } = await open(undefined, slow(new Promise((resolve) => (answer = resolve))))
    await share(app, items, 1, link(PAGE))
    await settle(app)
    expect(app.screen.text()).toContain('Fetching the recipe')
    await share(app, items, 2, text(SOUP.replace('Tomato', 'Second')))
    await later(app)
    expect([at(app), items.items.size]).toEqual(['/recipe/import-link', 1])
    await act(async () => answer(page()))
    await filledIn(app)
    await app.advance(30_000)
    expect([field(app, 'Recipe title'), items.items.size]).toEqual(['Tomato soup', 1])
    await app.press('Save recipe')
    await later(app)
    expect(field(app, 'Recipe title')).toBe('Second soup')
  })

  it('of several at once, the advice for the first stays until the person has seen it', async () => {
    const { app, items } = await open()
    items.add(2, link(PAGE))
    await share(app, items, 1, link(PIN))
    await app.advance(30_000)
    expect([field(app, ADDRESS), items.items.size]).toEqual([PIN, 1])
    expect(app.screen.text()).toContain('1 shared item is waiting')
    await appState(app, 'background')
    await appState(app, 'active')
    await filledIn(app)
  })
})

describe('never in the middle of something', () => {
  /** What waited has come, and is in the review. */
  const shown = async (app: App) => {
    expect(at(app)).toBe('/recipe/new')
    expect(field(app, 'Recipe title')).toBe('Tomato soup')
  }

  const withList: SeedFn = async (ctx) => {
    await seedHousehold(ctx)
    const { id } = (await ctx.repos.households.get())!
    await ctx.repos.lists.create({ id: 'shop', household_id: id, name: 'Groceries', list_type: 'shopping' })
  }

  it('waits while a list item is half typed', async () => {
    const { app, items } = await open(undefined, { seed: withList })
    await app.navigate('/list/shop')
    await app.type('Add item to list', 'Mil')
    await share(app, items, 1, text(SOUP))
    await app.advance(30_000)
    expect([at(app), items.items.size]).toEqual(['/list/shop', 1])
    expect(field(app, 'Add item to list')).toBe('Mil')
    expect(app.screen.text()).toContain('1 shared item is waiting')
    await app.type('Add item to list', '')
    await later(app)
    await shown(app)
  })

  it('waits while a form is open, and comes when it is saved', async () => {
    const { app, items } = await open()
    await app.navigate('/recipe')
    await app.navigate('/recipe/new')
    await app.type('Recipe title', 'Bread')
    await share(app, items, 1, text(SOUP))
    await app.advance(30_000)
    expect([at(app), items.items.size]).toEqual(['/recipe/new', 1])
    expect(field(app, 'Recipe title')).toBe('Bread')
    await app.press('Save recipe')
    await later(app)
    await shown(app)
    expect(recipes(app)).toEqual(['Bread'])
  })

  it('waits during a backup, a restore, an erase and a join', async () => {
    const { app, items } = await open()
    const { endBackupJob, tryStartBackupJob } = await import('../../lib/backup/busy')
    for (const job of ['backup', 'restore', 'erase', 'join'] as const) {
      expect(tryStartBackupJob(job)).toBe(true)
      if (items.items.size === 0) await share(app, items, 1, text(SOUP))
      await app.advance(10_000)
      expect([at(app), items.items.size], job).toEqual(['/calendar', 1])
      endBackupJob(job)
    }
    await later(app)
    await shown(app)
  })

  it('waits under the PIN pad', async () => {
    const salt = new Uint8Array(16).fill(7)
    const record = `pbkdf2-sha256$1000$${bytesToHex(salt)}$${bytesToHex(pbkdf2(sha256, '2580', salt, { c: 1000, dkLen: 32 }))}`
    const seed: SeedFn = async (ctx) => {
      await seedHousehold(ctx)
      world().keychain.set(SECURE_KEYS.pinHash, record)
    }
    const { app, items } = await open(undefined, { seed })
    const guard = await import('../../lib/pin-guard')
    let answer: unknown
    await act(async () => void guard.requireAdminAccess('Test').then((ok) => (answer = ok)))
    await app.waitForIdle()
    await share(app, items, 1, text(SOUP))
    await app.advance(10_000)
    expect([at(app), items.items.size, answer]).toEqual(['/calendar', 1, undefined])
    await app.press('Cancel')
    await later(app)
    await shown(app)
  })

  it('waits while a question is open', async () => {
    const { app, items } = await open()
    const { Alert } = await import('react-native')
    Alert.alert('Delete List?', 'Sure?', [{ text: 'Cancel' }])
    await share(app, items, 1, text(SOUP))
    await app.advance(10_000)
    expect(items.items.size).toBe(1)
    await app.answerAlert('Cancel')
    await later(app)
    await shown(app)
  })

  it('waits until onboarding is over', async () => {
    const { app, items } = await open((i) => i.add(1, text(SOUP)), { seed: 'fresh' })
    await app.advance(10_000)
    expect(items.calls).toEqual([])
    expect(items.items.size).toBe(1)
  })
})

describe('the notice that something waits', () => {
  const ONE = '1 shared item is waiting'
  const says = (app: App) => app.screen.text().includes('waiting')

  it.each(['/photos', '/photos/all', '/settings/weather', '/settings/recipe-ideas'])('is not needed on %s, where the item opens by itself', async (path) => {
    const { app, items } = await open()
    await app.navigate(path as never)
    await share(app, items, 1, text(SOUP))
    await settle(app)
    expect(field(app, 'Recipe title')).toBe('Tomato soup')
  })

  it.each(['/pantry', '/recipe/ideas', '/settings/household', '/recipe/import'])('on %s: a tap opens the item, and the screen is still there afterwards', async (path) => {
    const { app, items } = await open()
    await app.navigate(path as never)
    await share(app, items, 1, text(SOUP))
    await app.advance(10_000)
    expect([at(app), items.items.size]).toEqual([path, 1])
    expect(app.screen.text()).toContain(ONE)
    await app.press('Open the shared item')
    expect(at(app)).toBe('/recipe/import')
    expect(says(app)).toBe(false)
    await settle(app)
    expect(field(app, 'Recipe title')).toBe('Tomato soup')
    await app.press('Save recipe')
    await settle(app)
    expect(at(app)).toBe(path)
    expect(recipes(app)).toEqual(['Tomato soup'])
  })

  it('counts, and comes back for the next one', async () => {
    const { app, items } = await open()
    await app.navigate('/pantry')
    items.add(1, text(SOUP))
    await share(app, items, 2, text(SOUP.replace('Tomato', 'Second')))
    expect(app.screen.text()).toContain('2 shared items are waiting')
    await app.press('Open the first shared item')
    await settle(app)
    await app.press('Save recipe')
    await later(app)
    expect(at(app)).toBe('/pantry')
    expect(app.screen.text()).toContain(ONE)
    await app.press('Dismiss message')
    await app.advance(30_000)
    expect([says(app), items.items.size]).toEqual([false, 1])
  })

  it('goes at once under a sheet or on a screen that must be left alone', async () => {
    const { app, items } = await open()
    await app.navigate('/pantry')
    await share(app, items, 1, text(SOUP))
    expect(says(app)).toBe(true)
    await app.navigate('/settings/data')
    expect(says(app)).toBe(false)
    await app.advance(30_000)
    expect([at(app), says(app), items.items.size]).toEqual(['/settings/data', false, 1])
  })

  it.each(['/settings/sharing', '/settings/security', '/settings/data'])('never shows on %s', async (path) => {
    const { app, items } = await open()
    await app.navigate(path as never)
    await share(app, items, 1, text(SOUP))
    await app.advance(10_000)
    expect([says(app), items.items.size]).toEqual([false, 1])
  })
})

describe('on the wall', () => {
  const wall: SeedFn = async (ctx) => {
    await seedHousehold(ctx)
    await saveDeviceMode(ctx.driver, 'shared')
    await patchScreensaverSettings(ctx.driver, { enabled: true })
  }

  it('the screensaver goes first', async () => {
    const { app, items } = await open(undefined, { seed: wall })
    await app.advance(5 * 60_000 + 1_000)
    expect(app.screen.queryByTestId('screensaver-overlay')).not.toBeNull()
    items.add(1, text(SOUP))
    // Without a leave in between, as when a Mac or another window had the focus.
    await appState(app, 'inactive')
    await appState(app, 'active')
    await later(app)
    expect(app.screen.queryByTestId('screensaver-overlay')).toBeNull()
    expect(items.items.size).toBe(0)
    expect(field(app, 'Recipe title')).toBe('Tomato soup')
  })

  it('sleep mode goes too', async () => {
    const { app, items } = await open(undefined, {
      now: '2026-12-01T21:59:00',
      seed: async (ctx) => {
        await wall(ctx)
        await patchSleepSettings(ctx.driver, { enabled: true, bedtime: '22:00', wakeTime: '06:00' })
      },
    })
    await app.advance(61_000)
    expect(app.screen.queryByTestId('sleep-overlay')).not.toBeNull()
    await share(app, items, 1, text(SOUP))
    await app.advance(5_000)
    expect(app.screen.queryByTestId('sleep-overlay')).toBeNull()
    expect(items.items.size).toBe(0)
    expect(field(app, 'Recipe title')).toBe('Tomato soup')
  })
})

describe('a build without the extension', () => {
  const listeners = async (natives: RenderAppOptions['natives']) => {
    const app = await renderApp({ natives })
    const counts = [app.natives.appState.listeners.size, app.clock.pending().length]
    await app.navigate('/pantry')
    await appState(app, 'background')
    await appState(app, 'active')
    await rest(app)
    expect(app.screen.text()).not.toContain('waiting')
    await app.unmount()
    return counts
  }

  it('asks once whether it is there, and has no listener, no timer and no look at the folder', async () => {
    const off = fakeItems()
    off.available = false
    off.add(1, text(SOUP))
    const without = await listeners(undefined)
    expect(await listeners((w) => void (w.nativeModules.OpenSlateSharedItems = off.module))).toEqual(without)
    expect(off.calls).toEqual(['available'])
    // The counter does count.
    const [more] = await listeners((w) => void (w.nativeModules.OpenSlateSharedItems = fakeItems().module))
    expect(more).toBe(without[0] + 1)
  })
})
