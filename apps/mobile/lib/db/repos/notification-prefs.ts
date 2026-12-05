import type { Driver } from '../driver'
import { notImplemented } from './not-implemented'
import type { NotificationPrefsRepo } from './types'

/** Placeholder until the notificationPrefs repository lands; every method rejects. */
export function createNotificationPrefsRepo(_d: Driver): NotificationPrefsRepo {
  return notImplemented<NotificationPrefsRepo>('notificationPrefs')
}
