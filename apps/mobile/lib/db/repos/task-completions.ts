import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { TaskCompletionsRepo } from './types'

/** Placeholder until the taskCompletions repository lands; every method rejects. */
export function createTaskCompletionsRepo(_d: Driver): TaskCompletionsRepo {
  return notImplemented<TaskCompletionsRepo>('taskCompletions')
}
