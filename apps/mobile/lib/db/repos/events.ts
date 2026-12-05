import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { EventsRepo } from './types'

/** Placeholder until the events repository lands; every method rejects. */
export function createEventsRepo(_d: Driver): EventsRepo {
  return notImplemented<EventsRepo>('events')
}
