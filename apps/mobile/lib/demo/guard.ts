/**
 * Keeps the demo household out of iCloud. In a development build every way by which a household reaches CloudKit
 * goes through these two wrappers (components/sync/syncRuntime.ts), and each call asks first whether this device
 * holds the demo household. So it can neither be uploaded, nor replace, join or be merged with a real one. Reading the
 * screen Household sharing works.
 * The CloudKit check on that screen is not wrapped: it writes only empty test records in an area of its own.
 *
 * Development builds only: lib/demo/not-in-release.test.ts.
 */
import type { Driver } from '../db/driver'

/** The mark in households.settings. It goes where the household goes, so a backup of the demo carries it too. */
export const DEMO_MARK = 'demoHousehold'

export async function isDemoHousehold(d: Driver): Promise<boolean> {
  const row = await d.get<{ marked: unknown }>(`SELECT json_extract(settings, '$.${DEMO_MARK}') AS marked FROM households LIMIT 1`)
  return row?.marked === 1 || row?.marked === true
}

const REFUSED = 'The demo household is never shared. Use Erase all data first.'

/** `target` with every method asking `isDemo` first. For the demo a method in `answers` gives that, and any other one throws. */
function guarded<T extends object>(target: T, isDemo: () => Promise<boolean>, answers: Readonly<Record<string, unknown>>, untouched: readonly string[]): T {
  return new Proxy(target, {
    get(object, name) {
      const value = Reflect.get(object, name, object) as unknown
      if (typeof value !== 'function') return value
      const method = String(name)
      if (untouched.includes(method)) return value.bind(object)
      return async (...args: unknown[]) => {
        if (!(await isDemo())) return value.apply(object, args) as unknown
        if (method in answers) return answers[method]
        throw new Error(REFUSED)
      }
    },
  })
}

/** The way to the records (SyncTransport). The account counts as not signed in, which is what the screen then says. */
export function guardTransport<T extends object>(transport: T, isDemo: () => Promise<boolean>): T {
  return guarded(transport, isDemo, { accountStatus: 'noAccount' }, [])
}

/** The way to the share and its invitations (SharingApi). A tapped invitation stays where it is until the demo is gone. */
export function guardSharing<T extends object>(sharing: T, isDemo: () => Promise<boolean>): T {
  // onInvitation answers with a function, not a promise, and sends nothing.
  return guarded(sharing, isDemo, { takePendingInvitation: null }, ['onInvitation'])
}
