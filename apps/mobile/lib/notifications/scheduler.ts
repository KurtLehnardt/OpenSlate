/**
 * Thin wrapper over expo-notifications (0.32) for LOCAL notifications.
 *
 * The module is injected (`createScheduler(load)`), so tests drive it with a
 * plain fake and nothing here imports the native module at load time. The
 * default instance `notificationScheduler` requires it lazily and degrades to
 * "unavailable" when it cannot be loaded (Expo Go on Android, web, tests).
 *
 * Permission is NEVER requested here except through `requestPermission()`,
 * which the settings screen calls when the user turns a notification
 * category on. `schedulePlan()` only reads the current status.
 *
 * Only DATE triggers are used: one OS notification per planned occurrence.
 */
import { logError, logWarn } from '../logger'
import type { PlannedNotification } from './planner'

export type PermissionState = 'granted' | 'denied' | 'undetermined' | 'unavailable'

/** The slice of expo-notifications this wrapper calls. */
export interface NotificationsModule {
  SchedulableTriggerInputTypes: { DATE: unknown }
  getPermissionsAsync(): Promise<{ granted: boolean; canAskAgain?: boolean; status?: string }>
  requestPermissionsAsync(): Promise<{ granted: boolean; canAskAgain?: boolean; status?: string }>
  setNotificationHandler(handler: {
    handleNotification: () => Promise<{
      shouldShowBanner: boolean
      shouldShowList: boolean
      shouldPlaySound: boolean
      shouldSetBadge: boolean
    }>
  }): void
  cancelAllScheduledNotificationsAsync(): Promise<void>
  scheduleNotificationAsync(request: {
    identifier?: string
    content: { title: string; body: string; data?: Record<string, unknown>; sound?: boolean | string }
    trigger: unknown
  }): Promise<string>
}

export interface ScheduleResult {
  permission: PermissionState
  scheduled: number
  failed: number
}

export interface Scheduler {
  getPermission(): Promise<PermissionState>
  /** Ask the OS. Call only in response to the user enabling notifications. */
  requestPermission(): Promise<PermissionState>
  /** Show notifications that arrive while the app is open. Idempotent. */
  installForegroundHandler(): void
  cancelAll(): Promise<void>
  /**
   * Replace everything pending with `plan`. Does nothing (and cancels
   * nothing) unless permission is already granted. Calls are serialised.
   */
  schedulePlan(plan: readonly PlannedNotification[]): Promise<ScheduleResult>
}

function stateOf(p: { granted: boolean; canAskAgain?: boolean; status?: string }): PermissionState {
  if (p.granted) return 'granted'
  if (p.status === 'undetermined' || (p.canAskAgain !== false && p.status !== 'denied')) return 'undetermined'
  return 'denied'
}

export function createScheduler(load: () => NotificationsModule | null): Scheduler {
  let mod: NotificationsModule | null | undefined
  const get = () => {
    if (mod === undefined) {
      try {
        mod = load()
      } catch (err) {
        logWarn('notifications', 'expo-notifications unavailable', {
          reason: err instanceof Error ? err.message : String(err),
        })
        mod = null
      }
    }
    return mod
  }
  let handlerInstalled = false
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn)
    queue = run.catch(() => undefined)
    return run
  }

  const getPermission = async (): Promise<PermissionState> => {
    const m = get()
    if (!m) return 'unavailable'
    try {
      return stateOf(await m.getPermissionsAsync())
    } catch (err) {
      logError('notifications', err, { step: 'getPermissions' })
      return 'unavailable'
    }
  }

  return {
    getPermission,

    async requestPermission() {
      const m = get()
      if (!m) return 'unavailable'
      try {
        const current = await m.getPermissionsAsync()
        if (current.granted) return 'granted'
        // iOS shows the system prompt once; after a denial only Settings helps.
        if (current.canAskAgain === false || current.status === 'denied') return 'denied'
        return stateOf(await m.requestPermissionsAsync())
      } catch (err) {
        logError('notifications', err, { step: 'requestPermission' })
        return 'unavailable'
      }
    },

    installForegroundHandler() {
      const m = get()
      if (!m || handlerInstalled) return
      handlerInstalled = true
      m.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
        }),
      })
    },

    cancelAll() {
      return serial(async () => {
        const m = get()
        if (!m) return
        await m.cancelAllScheduledNotificationsAsync()
      })
    },

    schedulePlan(plan) {
      return serial(async () => {
        const permission = await getPermission()
        const m = get()
        if (!m || permission !== 'granted') return { permission, scheduled: 0, failed: 0 }
        await m.cancelAllScheduledNotificationsAsync()
        let scheduled = 0
        let failed = 0
        for (const n of plan) {
          try {
            await m.scheduleNotificationAsync({
              identifier: n.id,
              content: { title: n.title, body: n.body, data: n.data, sound: 'default' },
              trigger: { type: m.SchedulableTriggerInputTypes.DATE, date: n.fireAt },
            })
            scheduled++
          } catch (err) {
            failed++
            logError('notifications', err, { step: 'schedule', id: n.id })
          }
        }
        return { permission, scheduled, failed }
      })
    },
  }
}

/** The app-wide scheduler over the real expo-notifications. */
export const notificationScheduler: Scheduler = createScheduler(() => {
  // Lazy: keeps the native module out of tests and out of the import graph of pure code.
  return require('expo-notifications') as NotificationsModule
})
