import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { ListsRepo } from './types'

/** Placeholder until the lists repository lands; every method rejects. */
export function createListsRepo(_d: Driver): ListsRepo {
  return notImplemented<ListsRepo>('lists')
}
