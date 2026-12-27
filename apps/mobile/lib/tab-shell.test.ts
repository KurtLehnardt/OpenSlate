import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import {
  MIN_CONTENT_WIDTH_FOR_RAIL,
  RAIL_WIDTH,
  contentWidth,
  railItems,
  routeBaseName,
  useSidebar,
} from './tab-shell'
import { isSplit } from './layout'

describe('contentWidth', () => {
  it('subtracts the rail', () => {
    expect(contentWidth(1024, 96)).toBe(928)
    expect(contentWidth(1366, RAIL_WIDTH)).toBe(1366 - RAIL_WIDTH)
  })
  it('never goes negative', () => {
    expect(contentWidth(50, 96)).toBe(0)
  })
})

describe('useSidebar', () => {
  it('gate is 900 + rail width on iPad', () => {
    const gate = MIN_CONTENT_WIDTH_FOR_RAIL + RAIL_WIDTH
    expect(useSidebar(gate - 1, true)).toBe(false)
    expect(useSidebar(gate, true)).toBe(true)
  })

  it('whenever the rail is shown the remaining content is >= 900', () => {
    for (let w = 0; w <= 2200; w++) {
      if (useSidebar(w, true)) {
        expect(contentWidth(w, RAIL_WIDTH)).toBeGreaterThanOrEqual(900)
      }
    }
  })

  it('iPad sizes: rail only where Lists/More still split', () => {
    expect(useSidebar(1366, true)).toBe(true) // 12.9in landscape
    expect(useSidebar(1024, true)).toBe(true) // 9.7in / 10.2in landscape
    expect(useSidebar(981, true)).toBe(false) // 12.9in Split View 2/3: bottom bar, full 981
    expect(useSidebar(768, true)).toBe(false) // 9.7in portrait
  })

  it('every iPad window keeps >= 900 of content when it is wide enough to split at all', () => {
    for (const w of [981, 1024, 1112, 1194, 1366]) {
      const shown = useSidebar(w, true)
      const content = shown ? contentWidth(w, RAIL_WIDTH) : w
      expect(content).toBeGreaterThanOrEqual(900)
      expect(isSplit(content, 420)).toBe(true) // widest master pane still fits its detail
    }
  })

  it('never on iPhone, whatever the width', () => {
    for (const w of [390, 430, 926, 932, 956, 1024, 1366]) {
      expect(useSidebar(w, false)).toBe(false)
    }
  })
})

describe('routeBaseName', () => {
  it('strips the expo-router /index suffix only', () => {
    expect(routeBaseName('more/index')).toBe('more')
    expect(routeBaseName('more')).toBe('more')
    expect(routeBaseName('index/other')).toBe('index/other')
  })
})

describe('railItems', () => {
  const names = ['calendar/index', 'tasks/index', 'lists/index', 'meals/index', 'more/index']
  const routes = names.map((name) => ({ name, key: `${name}-k` }))

  it('puts More alone at the bottom and keeps the rest in order on top', () => {
    const { top, bottom } = railItems(routes)
    expect(top.map((r) => r.name)).toEqual(names.slice(0, 4))
    expect(bottom.map((r) => r.name)).toEqual(['more/index'])
  })
  it('does not depend on where More sits in the input, and keeps the route objects', () => {
    const shuffled = [routes[4], routes[0], routes[2], routes[1], routes[3]]
    const { top, bottom } = railItems(shuffled)
    expect(top.map((r) => r.name)).toEqual(['calendar/index', 'lists/index', 'tasks/index', 'meals/index'])
    expect(bottom[0]).toBe(routes[4])
  })
  it('matches the bare name too, and loses nothing', () => {
    const r = [{ name: 'a' }, { name: 'more' }]
    const { top, bottom } = railItems(r)
    expect(top.length + bottom.length).toBe(r.length)
    expect(bottom).toEqual([{ name: 'more' }])
  })
  it('leaves out the routes that have no tab, wherever they stand', () => {
    const hidden = { name: 'today/index', key: 'today-k' }
    const isHidden = (r: { name: string }) => r.name === 'today/index'
    for (const all of [[hidden, ...routes], [...routes, hidden]]) expect(railItems(all, isHidden)).toEqual(railItems(routes))
  })
  it('has an empty bottom when there is no More', () => {
    expect(railItems([{ name: 'a' }]).bottom).toEqual([])
  })
})

it('expo-router still marks a route with `href: null` by display: none, which RailTabBar goes by', () => {
  const tabs = readFileSync(createRequire(import.meta.url).resolve('expo-router/build/layouts/TabsClient.js'), 'utf8')
  expect(tabs).toMatch(/tabBarItemStyle: href == null \? \{ display: 'none' \} : options\.tabBarItemStyle/)
})
