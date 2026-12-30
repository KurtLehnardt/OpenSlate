import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mayReturnHome, openScreens, placeOf, RETURN_AFTER_MS, SCREENS, type NavRoute, type NavState, type ReturnQuestion } from './return-home'

const APP = resolve(import.meta.dirname, '../../app')
/** Every file that expo-router makes a screen of. +native-intent only reads links. */
const files = readdirSync(APP, { recursive: true })
  .map(String)
  .filter((f) => /\.tsx?$/.test(f) && !/(^|\/)_layout\./.test(f) && !f.startsWith('+native-intent'))
  .map((f) => f.split('\\').join('/').replace(/\.tsx?$/, ''))

describe('every screen is classified', () => {
  it('a new file under app/ needs a decision in SCREENS: may the app leave it by itself, or not?', () => {
    expect(files.length).toBeGreaterThan(50)
    expect(Object.keys(SCREENS).sort()).toEqual(files.sort())
  })

  it('leaves exactly the screens of section 7', () => {
    expect(Object.keys(SCREENS).filter((s) => SCREENS[s] === 'leave').sort()).toEqual(
      [
        ...['calendar', 'lists', 'meals', 'more', 'tasks', 'today'].map((t) => `(tabs)/${t}/index`),
        'event/external',
        'list/[id]',
        'rewards/index',
        'settings/about',
        'settings/menu/[category]',
      ].sort()
    )
  })

  it('a screen that is left and has a field of its own reports what is typed in it', () => {
    for (const screen of Object.keys(SCREENS).filter((s) => SCREENS[s] === 'leave' && !s.startsWith('(tabs)/'))) {
      const source = readFileSync(join(APP, `${screen}.tsx`), 'utf8')
      expect(!/<TextInput|<LongTextField/.test(source) || source.includes('useUnsavedInput('), screen).toBe(true)
    }
  })
})

const stack = (routes: NavRoute[]): NavState => ({ type: 'stack', index: routes.length - 1, routes })
const TABS = ['today', 'calendar', 'tasks', 'lists', 'meals', 'more']
const tabs = (front: string): NavRoute => ({
  name: '(tabs)',
  key: 'tabs',
  state: { type: 'tab', index: TABS.indexOf(front), routes: TABS.map((t) => ({ name: `${t}/index`, key: t })) },
})
const screen = (name: string, params?: object): NavRoute => ({ name, key: name, params })
const root = (...routes: NavRoute[]): NavState => stack([{ name: '__root', key: 'root', state: stack(routes) }])

describe('openScreens', () => {
  it('is the tab in front, and every screen pushed over the tabs', () => {
    expect(openScreens(root(tabs('meals')))).toEqual(['(tabs)/meals/index'])
    expect(openScreens(root(tabs('lists'), screen('recipe/[id]'), screen('list/[id]')))).toEqual(['(tabs)/lists/index', 'recipe/[id]', 'list/[id]'])
  })

  it('has no screen below the tabs, because going to Today does not touch it', () => {
    expect(openScreens(root(screen('recipe/[id]'), tabs('today')))).toEqual(['(tabs)/today/index'])
    expect(openScreens(root(screen('list/[id]')))).toEqual(['list/[id]'])
  })

  it('knows nothing before there is a state', () => expect(openScreens(undefined)).toEqual([]))
})

describe('placeOf', () => {
  it('changes with another tab, another screen, other parameters and the same screen opened anew', () => {
    const places = [
      root(tabs('lists')),
      root(tabs('meals')),
      root(tabs('lists'), screen('list/[id]', { id: 'a' })),
      root(tabs('lists'), screen('list/[id]', { id: 'b' })),
      root(tabs('lists'), { ...screen('list/[id]', { id: 'a' }), key: 'again' }),
    ].map(placeOf)
    expect(new Set(places).size).toBe(places.length)
    expect(placeOf(root(tabs('lists')))).toBe(places[0])
  })
})

describe('mayReturnHome', () => {
  const ask = (change: Partial<ReturnQuestion> = {}) =>
    mayReturnHome({ enabled: true, coveredMs: RETURN_AFTER_MS, screens: ['(tabs)/meals/index'], unsaved: false, presented: false, moved: false, ...change })

  it('after five minutes, not before', () => {
    expect(ask()).toBe(true)
    expect(ask({ coveredMs: RETURN_AFTER_MS - 1 })).toBe(false)
  })

  it.each([
    ['it is off', { enabled: false }],
    ['text is not saved', { unsaved: true }],
    ['something is open over the app', { presented: true }],
    ['a link or a notification came', { moved: true }],
    ['nothing is known about the screens', { screens: [] }],
  ])('stays when %s', (_, change) => expect(ask(change)).toBe(false))

  it.each(Object.entries(SCREENS))('%s over the tabs: %s', (name, rule) => {
    expect(ask({ screens: ['(tabs)/lists/index', name] })).toBe(rule === 'leave')
  })

  it('stays when a screen below the one in front must stay, and for a screen nobody classified', () => {
    expect(ask({ screens: ['(tabs)/meals/index', 'recipe/[id]', 'list/[id]'] })).toBe(false)
    expect(ask({ screens: ['(tabs)/meals/index', 'brand/new'] })).toBe(false)
    expect(ask({ screens: ['toString'] })).toBe(false)
  })
})
