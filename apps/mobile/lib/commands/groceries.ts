/**
 * "Add milk and eggs" and "What is on my grocery list".
 *
 * WHICH LIST: the one of the meal plan, "Add to list" and the tile on Today (resolveTargetListId): the list that is chosen
 * in the meal plan settings, else the default shopping list, else the first shopping list. Without one, adding makes
 * `Groceries`, as the app does. It is looked for in the transaction that makes it, so two commands make one.
 *
 * AN ITEM THAT IS THERE ALREADY, open or checked off, is added as a line of its own, as when it is typed. Nothing is
 * merged and no check mark is taken away: a check mark may be another person's, not synced yet. "Organize" merges.
 */
import type { Repos } from '../db/repos/types'
import type { HouseholdRecord, ListRecord } from '../db/rows'
import { itemsInOrder } from '../list-sections'
import { GROCERIES_LIST_NAME } from '../list-types'
import { resolveTargetListId } from '../meal-plan/review'
import { resolveMealPlanSettings } from '../meal-plan/settings'
import { readText } from './envelope'
import type { Handler } from './handler'
import { addedSentence, listSentence, SAY } from './sentences'
import { splitItems } from '@skylite/shared'

const MAX_SAID_CHARS = 2000
const MAX_ITEMS = 50
const MAX_ITEM_CHARS = 200

async function groceryList(repos: Repos, household: HouseholdRecord): Promise<ListRecord | null> {
  const lists = await repos.lists.list(household.id)
  const id = resolveTargetListId(resolveMealPlanSettings(household.settings).listId, lists)
  return lists.find((l) => l.id === id) ?? null
}

/** What is not checked off, in the order of the screen. Also what Alexa is told (lib/alexa/snapshot.ts). null without a list. */
export async function openGroceries(repos: Repos, household: HouseholdRecord): Promise<{ name: string; open: string[] } | null> {
  const list = await groceryList(repos, household)
  if (!list) return null
  const items = itemsInOrder(await repos.listSections.list(list.id), await repos.listItems.list(list.id))
  return { name: list.name, open: items.filter((i) => !i.checked).map((i) => i.text) }
}

export const groceryAdd: Handler<string[], ListRecord | null> = {
  action: 'grocery.add',
  adds: true,

  understand(command) {
    const said = readText(command.items, MAX_SAID_CHARS)
    if (!said.ok) return { ok: false, sentence: said.reason === 'long' ? SAY.tooLong : SAY.unreadable }
    const items = splitItems(said.text)
    if (items.length === 0) return { ok: false, sentence: SAY.nothingHeard }
    if (items.length > MAX_ITEMS || items.some((i) => i.length > MAX_ITEM_CHARS)) return { ok: false, sentence: SAY.tooLong }
    return { ok: true, wanted: items }
  },

  find: groceryList,

  decide: (items, found) => ({
    async write({ repos, household, newId }) {
      const list =
        found ?? (await repos.lists.create({ id: newId(), household_id: household.id, name: GROCERIES_LIST_NAME, list_type: 'shopping' }))
      const added: string[] = []
      // One by one: each takes the place after the one before.
      for (const text of items) added.push((await repos.listItems.create({ id: newId(), list_id: list.id, text, section_id: null })).text)
      return { kind: 'done', sentence: addedSentence(added, list.name) }
    },
  }),
}

export const groceryRead: Handler<null, { name: string; open: string[] } | null> = {
  action: 'grocery.read',
  adds: false,
  understand: () => ({ ok: true, wanted: null }),

  find: openGroceries,

  decide: (_wanted, found) => ({
    outcome: { kind: 'answer', sentence: found ? listSentence(found.open, found.name) : SAY.noList },
  }),
}
