import type { Driver, SqlValue } from '../driver'
import { emit } from '../bus'
import { decodeRow, decodeRows, encodeRow, parseJson, type RecipeRecord } from '../rows'
import { generateId } from '../../utils'
import { checkSourceUrl } from '../../recipe-source-url'
import type { Patch, RecipesRepo } from './types'

const ORDER = 'ORDER BY title COLLATE NOCASE ASC, id ASC'

/** Escape LIKE wildcards so a search for "100%" matches the literal text. */
const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

/**
 * source_url (v6): undefined leaves it alone; null or blank clears it;
 * anything else must be an http(s) link (lib/recipe-source-url.ts) or the
 * write is refused before it reaches SQL.
 */
function sourceUrlOf(v: string | null | undefined): string | null | undefined {
  if (v === undefined) return undefined
  const check = checkSourceUrl(v)
  if (!check.ok) throw new Error(check.message)
  return check.value
}

/**
 * Recipes repository. ingredients / instructions / tags are JSON TEXT in
 * SQLite (rows.ts encodes and decodes them); deleting a recipe sets
 * meals.recipe_id to NULL by FK, so 'meals' is emitted alongside 'recipes'.
 */
export function createRecipesRepo(d: Driver): RecipesRepo {
  const get = async (id: string): Promise<RecipeRecord | null> => {
    const row = await d.get<Record<string, unknown>>('SELECT * FROM recipes WHERE id = ?', [id])
    return row ? decodeRow('recipes', row) : null
  }

  const list = async (householdId: string): Promise<RecipeRecord[]> =>
    decodeRows(
      'recipes',
      await d.all<Record<string, unknown>>(`SELECT * FROM recipes WHERE household_id = ? ${ORDER}`, [householdId])
    )

  return {
    get,
    list,

    async create(input) {
      const cols = encodeRow('recipes', {
        ...input,
        id: input.id ?? generateId(),
        source_url: sourceUrlOf(input.source_url),
      })
      const names = Object.keys(cols)
      await d.run(
        `INSERT INTO recipes (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
        names.map((n) => cols[n])
      )
      emit('recipes')
      return (await get(cols.id as string))!
    },

    async update(id, patch: Patch<RecipeRecord>) {
      const cols = encodeRow('recipes', {
        ...patch,
        id: undefined,
        created_at: undefined,
        source_url: sourceUrlOf(patch.source_url),
      })
      const names = Object.keys(cols)
      if (names.length > 0) {
        const res = await d.run(
          `UPDATE recipes SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`,
          [...names.map((n) => cols[n] as SqlValue), id]
        )
        if (res.changes > 0) emit('recipes')
      }
      return get(id)
    },

    async remove(id) {
      // One transaction: the recipe goes, and so do its links inside extra
      // dishes, which are not foreign keys (docs/specs/meal-planner-depth.md
      // 5.6). Each cleared row is an ordinary logged edit, so other devices
      // receive it. The first dish's link (recipe_id) is cleared by the FK.
      let series = false
      const removed = await d.tx(async (t) => {
        const res = await t.run('DELETE FROM recipes WHERE id = ?', [id])
        if (res.changes === 0) return false
        for (const table of ['meals', 'meal_series'] as const) {
          const rows = await t.all<{ id: string; extra_dishes: string }>(
            `SELECT id, extra_dishes FROM ${table}
              WHERE EXISTS (SELECT 1 FROM json_each(${table}.extra_dishes) j WHERE json_extract(j.value, '$.recipe_id') = ?)`,
            [id]
          )
          for (const row of rows) {
            const dishes = parseJson<{ id: string; title: string; recipe_id: string | null }[]>(row.extra_dishes, [])
            const cleared = dishes.map((dish) => (dish.recipe_id === id ? { ...dish, recipe_id: null } : dish))
            await t.run(`UPDATE ${table} SET extra_dishes = ? WHERE id = ?`, [JSON.stringify(cleared), row.id])
            if (table === 'meal_series') series = true
          }
        }
        return true
      })
      if (!removed) return false
      emit('recipes')
      emit('meals')
      if (series) emit('meal_series')
      return true
    },

    async search(householdId, query) {
      const q = query.trim()
      if (!q) return list(householdId)
      const pattern = likePattern(q)
      return decodeRows(
        'recipes',
        await d.all<Record<string, unknown>>(
          `SELECT * FROM recipes
            WHERE household_id = ?
              AND (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')
            ${ORDER}`,
          [householdId, pattern, pattern]
        )
      )
    },

    async getMany(ids) {
      const unique = [...new Set(ids)]
      if (unique.length === 0) return []
      return decodeRows(
        'recipes',
        await d.all<Record<string, unknown>>(
          `SELECT * FROM recipes WHERE id IN (${unique.map(() => '?').join(', ')}) ${ORDER}`,
          unique
        )
      )
    },
  }
}
