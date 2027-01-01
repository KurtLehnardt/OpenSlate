import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SCREENS } from '../shell/return-home'
import { mayOpenOver, sharedPlace } from './places'

const APP = resolve(import.meta.dirname, '../../app')
const covered = Object.keys(SCREENS).filter((screen) => mayOpenOver([screen]))
const FIELD = /<(?:TextInput|LongTextField)\b/

/** The screen and the components of the app that it imports itself. Those of components/ui are the fields. */
function sources(screen: string): string[] {
  const file = join(APP, `${screen}.tsx`)
  const own = readFileSync(file, 'utf8')
  const parts = [...own.matchAll(/from '(\.[^']*components\/(?!ui\/)[^']+)'/g)].map((m) => `${resolve(dirname(file), m[1])}.tsx`).filter((path) => existsSync(path))
  return [own, ...parts.map((path) => readFileSync(path, 'utf8'))]
}

describe('over which screens a shared item opens', () => {
  it('never where a person types or something runs', () => {
    for (const screen of [
      'index',
      'onboarding/index',
      'event/[id]',
      'event/import',
      'task/[id]',
      'recipe/new',
      'recipe/ideas',
      'recipe/import',
      'recipe/import-link',
      'recipe/import-list',
      'recipe/import-photo',
      'pantry/index',
      'pantry/[id]',
      'photos/index',
      'photos/[albumId]',
      'grocery/kroger-send',
      'settings/data',
      'settings/sharing',
      'settings/security',
      'settings/household',
      'settings/profile',
    ]) {
      expect(SCREENS, screen).toHaveProperty([screen])
      expect(mayOpenOver(['(tabs)/today/index', screen]), screen).toBe(false)
    }
  })

  it('over every tab, and over a recipe or a setting that is open on one', () => {
    for (const tab of ['today', 'calendar', 'tasks', 'lists', 'meals', 'more']) expect(mayOpenOver([`(tabs)/${tab}/index`])).toBe(true)
    expect(mayOpenOver(['(tabs)/meals/index', 'recipe/index', 'recipe/[id]'])).toBe(true)
    expect(mayOpenOver(['(tabs)/more/index', 'settings/menu/[category]', 'settings/appearance'])).toBe(true)
  })

  it('not over a form that another screen covers, a screen that is new, or none at all', () => {
    expect(mayOpenOver(['(tabs)/meals/index', 'pantry/[id]', 'recipe/[id]'])).toBe(false)
    expect(mayOpenOver(['(tabs)/meals/index', 'recipe/brand-new'])).toBe(false)
    expect(mayOpenOver([])).toBe(false)
  })

  it('takes the place of an import screen that only shows what was shared, and of nothing else', () => {
    const home = '(tabs)/meals/index'
    for (const screen of ['recipe/import', 'recipe/import-link', 'recipe/import-photo']) {
      expect(sharedPlace([home, screen], true)).toBe('replace')
      expect(sharedPlace([home, screen], false)).toBe('wait')
      expect(sharedPlace([home, 'event/import', screen], true)).toBe('wait')
      expect(sharedPlace([home, screen, 'event/import'], true)).toBe('wait')
    }
    expect(sharedPlace([home, 'recipe/import-list'], true)).toBe('wait')
    expect(sharedPlace([home], true)).toBe('open')
    expect(sharedPlace([], true)).toBe('wait')
  })

  it('a listed screen has no field that could lose its text', () => {
    const withField = covered.filter((screen) => !screen.startsWith('(tabs)/') && sources(screen).some((source) => FIELD.test(source) && !source.includes('useUnsavedInput(')))
    // It searches the list, and the search is still there afterwards.
    expect(withField).toEqual(['recipe/index'])
  })
})
