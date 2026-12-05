import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { ListItemsRepo } from './types'

/** Placeholder until the listItems repository lands; every method rejects. */
export function createListItemsRepo(_d: Driver): ListItemsRepo {
  return notImplemented<ListItemsRepo>('listItems')
}
