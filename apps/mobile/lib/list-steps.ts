import type { Repos } from './db/repos/types'
import { movedItem, movedSection, type Direction } from './list-sections'

/*
 * One step up or down in a list, with or without sections (#250). Worked out
 * from the stored order and not from the screen's, so that quick taps add up.
 * An item or a section that is gone, or already at the end, stays as it is.
 */

/** One place within the item's own section, or among the items without one. */
export function stepItem(repos: Repos, listId: string, id: string, direction: Direction): Promise<void> {
  return repos.tx(async (r) => {
    const ids = movedItem(await r.listSections.list(listId), await r.listItems.list(listId), id, direction)
    if (ids) await r.listItems.reorder(listId, ids)
  })
}

export function stepSection(repos: Repos, listId: string, id: string, direction: Direction): Promise<void> {
  return repos.tx(async (r) => {
    const ids = movedSection(await r.listSections.list(listId), id, direction)
    if (ids) await r.listSections.reorder(listId, ids)
  })
}
