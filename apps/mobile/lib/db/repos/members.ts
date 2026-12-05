import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { MembersRepo } from './types'

/** Placeholder until the members repository lands; every method rejects. */
export function createMembersRepo(_d: Driver): MembersRepo {
  return notImplemented<MembersRepo>('members')
}
