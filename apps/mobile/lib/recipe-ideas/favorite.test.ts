/**
 * The heart (docs/specs/recipe-ideas.md, PR 1): the tag `Favorite` in any letter
 * case, on the real database, through a backup, sync and editing the tags.
 */
import { describe, expect, it, vi } from 'vitest'
import { exportJson, importBackup } from '../db/backup'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import { canonicalizeSelection, commitNewOptions, distinctOptions, mergeOptions, DEFAULT_RECIPE_TAGS } from '../chips'
import { toPlannerRecipe } from '../meal-plan/apply'
import { FakeCloudKit } from '../sync/testing/fake-cloudkit'
import { makePair, syncUntilQuiet } from '../sync/testing/device'
import { isFavorite, setFavorite, withFavorite } from './favorite'

vi.mock('react-native-get-random-values', () => ({}))
// lib/db/backup reaches the Keychain through lib/db/kv; nothing here reads it.
vi.mock('expo-secure-store', () => ({}))
const { createRepos } = await import('../db/repos')

const NEW_RECIPE = { household_id: 'h1', title: 'Tacos', description: null, ingredients: [], instructions: [], source: 'manual' }

async function database() {
  const db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home');`)
  return { db, repos: createRepos(db) }
}

describe('what is a favorite', () => {
  it('is the tag in any letter case', () => {
    for (const tag of ['Favorite', 'favorite', 'FAVORITE', ' Favorite ']) expect(isFavorite(['Dinner', tag]), tag).toBe(true)
    for (const tags of [[], ['Dinner'], ['Favorites'], ['My favorite'], null, undefined]) expect(isFavorite(tags), String(tags)).toBe(false)
  })

  it('adds and removes the tag and leaves the others', () => {
    expect(withFavorite(['Dinner', 'Quick'], true)).toEqual(['Dinner', 'Quick', 'Favorite'])
    expect(withFavorite(['FAVORITE', 'Dinner'], true)).toEqual(['FAVORITE', 'Dinner'])
    expect(withFavorite(['favorite', 'Dinner', 'FAVORITE'], false)).toEqual(['Dinner'])
  })

  it('reaches the planner', () => {
    const r = { id: 'r', title: 'Tacos', ingredients: [], tags: ['fAvOrItE'] }
    expect(toPlannerRecipe(r).favorite).toBe(true)
    expect(toPlannerRecipe({ ...r, tags: ['Dinner'] }).favorite).toBeUndefined()
  })

  it('stays through editing the tags in the recipe form', () => {
    // What app/recipe/new.tsx does: the chips of the stored tags, a tag typed by hand, the spelling of the options.
    const stored = distinctOptions(['favorite', 'Dinner'])
    const options = mergeOptions(DEFAULT_RECIPE_TAGS, ['FAVORITE'], stored)
    const typed = commitNewOptions('Spicy, Favorite', options, stored, true)
    expect(isFavorite(canonicalizeSelection(typed.selected, options))).toBe(true)
    expect(canonicalizeSelection(typed.selected, options).filter((t) => t.toLowerCase() === 'favorite')).toHaveLength(1)
  })
})

describe('on the database', () => {
  it('turns the heart on and off from the stored tags', async () => {
    const { db, repos } = await database()
    const { id } = await repos.recipes.create({ ...NEW_RECIPE, tags: ['Dinner'] })
    expect((await setFavorite(repos, id, true))?.tags).toEqual(['Dinner', 'Favorite'])
    await db.run('DELETE FROM change_log')
    expect((await setFavorite(repos, id, true))?.tags).toEqual(['Dinner', 'Favorite'])
    expect(await db.all('SELECT * FROM change_log')).toEqual([]) // a second tap writes nothing
    expect((await setFavorite(repos, id, false))?.tags).toEqual(['Dinner'])
    expect(await setFavorite(repos, 'gone', true)).toBeNull()
    db.close()
  })

  it('a backup and a restore keep it', async () => {
    const from = await database()
    const { id } = await from.repos.recipes.create({ ...NEW_RECIPE, tags: ['fAVORITE', 'Dinner'] })
    const file = JSON.parse(JSON.stringify(await exportJson(from.db)))
    const to = await database()
    await importBackup(to.db, file)
    expect((await to.repos.recipes.get(id))?.tags).toEqual(['fAVORITE', 'Dinner'])
    from.db.close()
    to.db.close()
  })

  it('sync carries it to a second device, and an edit there that does not touch the tags keeps it', async () => {
    const { ipad, phone } = await makePair(new FakeCloudKit(), {
      seed: (d) => d.insert('recipes', { id: 'r1', household_id: 'h1', title: 'Tacos', tags: '["Dinner"]' }),
    })
    await setFavorite(createRepos(ipad.db), 'r1', true)
    await syncUntilQuiet([ipad, phone])
    expect((await createRepos(phone.db).recipes.get('r1'))?.tags).toEqual(['Dinner', 'Favorite'])

    // An older version of the app knows no heart: it saves the tags it read with everything else.
    const read = (await createRepos(phone.db).recipes.get('r1'))!
    await createRepos(phone.db).recipes.update('r1', { title: 'Fish tacos', tags: read.tags })
    await syncUntilQuiet([ipad, phone])
    expect(await createRepos(ipad.db).recipes.get('r1')).toMatchObject({ title: 'Fish tacos', tags: ['Dinner', 'Favorite'] })
  })
})
