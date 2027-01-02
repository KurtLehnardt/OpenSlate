import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SCREENS } from '../shell/return-home'
import { sharedPlace } from './places'

const APP = resolve(import.meta.dirname, '../../app')
const HOME = '(tabs)/today/index'
const may = (...screens: string[]) => sharedPlace(screens, false, false).may
const covered = Object.keys(SCREENS).filter((screen) => may(screen) === 'open')
const FIELD = /<(?:TextInput|LongTextField)\b/

/** The screen and the components of the app that it imports itself. Those of components/ui are the fields. */
function sources(screen: string): string[] {
  const file = join(APP, `${screen}.tsx`)
  const own = readFileSync(file, 'utf8')
  const parts = [...own.matchAll(/from '(\.[^']*components\/(?!ui\/)[^']+)'/g)].map((m) => `${resolve(dirname(file), m[1])}.tsx`).filter((path) => existsSync(path))
  return [own, ...parts.map((path) => readFileSync(path, 'utf8'))]
}

describe('over which screens a shared item opens', () => {
  it('over every tab, and over a recipe, the photos or a setting that is open on one', () => {
    for (const tab of ['today', 'calendar', 'tasks', 'lists', 'meals', 'more']) expect(may(`(tabs)/${tab}/index`)).toBe('open')
    expect(may('(tabs)/meals/index', 'recipe/index', 'recipe/[id]')).toBe('open')
    expect(may('(tabs)/more/index', 'settings/menu/[category]', 'settings/appearance')).toBe('open')
    for (const screen of ['photos/index', 'photos/[albumId]', 'settings/weather', 'settings/recipe-ideas']) expect(may(HOME, screen), screen).toBe('open')
  })

  it('only after a tap where a person may be typing', () => {
    for (const screen of [
      'event/[id]',
      'event/import',
      'task/[id]',
      'recipe/new',
      'recipe/ideas',
      'recipe/import',
      'recipe/import-link',
      'recipe/import-photo',
      'pantry/index',
      'pantry/[id]',
      'settings/ai',
      'settings/grocery',
      'settings/household',
      'settings/meal-categories',
      'settings/profile',
      'settings/report-issue',
    ]) {
      expect(SCREENS, screen).toHaveProperty([screen])
      expect(may(HOME, screen), screen).toBe('ask')
    }
    expect(may('(tabs)/meals/index', 'pantry/[id]', 'recipe/[id]')).toBe('ask')
    expect(sharedPlace(['(tabs)/lists/index'], false, true).may).toBe('ask')
  })

  it('never, and without a notice, where the app must be left alone', () => {
    for (const screen of ['index', 'onboarding/index', 'settings/data', 'settings/sharing', 'settings/security', 'settings/calendar-subscription', 'grocery/kroger-send', 'recipe/import-list']) {
      expect(SCREENS, screen).toHaveProperty([screen])
      expect(may(HOME, screen), screen).toBe('wait')
      expect(may(HOME, screen, 'recipe/[id]'), screen).toBe('wait')
    }
    expect(may()).toBe('wait')
    expect(may(HOME, 'recipe/brand-new')).toBe('wait')
  })

  it('takes the place of an import screen that only shows what was shared, and of nothing else', () => {
    for (const screen of ['recipe/import', 'recipe/import-link', 'recipe/import-photo', 'event/import']) {
      expect(sharedPlace([HOME, screen], true, false)).toEqual({ may: 'open', replace: true })
      expect(sharedPlace([HOME, screen], false, false)).toEqual({ may: 'ask', replace: false })
      expect(sharedPlace([HOME, 'pantry/index', screen], true, false)).toEqual({ may: 'ask', replace: true })
      expect(sharedPlace([HOME, screen, 'recipe/new'], true, false)).toEqual({ may: 'ask', replace: false })
      expect(sharedPlace([HOME, 'settings/data', screen], true, false).may).toBe('wait')
    }
    expect(sharedPlace([HOME], true, false)).toEqual({ may: 'open', replace: false })
  })

  it('a screen that it opens over without a tap has no field that could lose its text', () => {
    const withField = covered.filter((screen) => !screen.startsWith('(tabs)/') && sources(screen).some((source) => FIELD.test(source) && !source.includes('useUnsavedInput(')))
    // Two search for something, and the words are still there afterwards. The third has its field in development builds only.
    expect(withField).toEqual(['recipe/index', 'settings/recipe-ideas', 'settings/weather'])
  })
})
