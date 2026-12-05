import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { TasksRepo } from './types'

/** Placeholder until the tasks repository lands; every method rejects. */
export function createTasksRepo(_d: Driver): TasksRepo {
  return notImplemented<TasksRepo>('tasks')
}
