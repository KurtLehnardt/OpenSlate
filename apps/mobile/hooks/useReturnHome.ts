import { useCallback, useEffect, useRef } from 'react'
import { ActionSheetIOS, Alert, AppState, Linking } from 'react-native'
import { useNavigationContainerRef, useRouter } from 'expo-router'
import { presentation } from '../lib/screensaver/presented'
import { watchDialogs, type DialogApis, type DialogWatch } from '../lib/shell/open-dialogs'
import { mayReturnHome, openScreens, placeOf, RETURN_AFTER_MS, TABS, TODAY_SCREEN, type NavState } from '../lib/shell/return-home'
import { TODAY_PATH } from '../lib/shell/route'
import { useTodaySettings } from './useTodaySettings'
import { hasUnsavedInput } from './useUnsavedInput'

const returnListeners = new Set<() => void>()

/** Runs `onReturn` when the app goes back to Today under the cover, for a tab that starts afresh then. It stays mounted. */
export function useOnReturnHome(onReturn: () => void): void {
  useEffect(() => {
    returnListeners.add(onReturn)
    return () => void returnListeners.delete(onReturn)
  }, [onReturn])
}

let dialogWatch: DialogWatch | null = null

/** Whether a system alert or action sheet is open. iOS draws them itself, so presentation.isBlocked() does not know them. */
export const isDialogOpen = (): boolean => dialogWatch?.isOpen() === true

let links = 0

/**
 * A link or a tapped notification is about to open its screen, which wins over the return. Told apart from the navigation
 * itself, because the screen may be the one that is open: then no place changes.
 */
export const linkArrived = (): void => void (links += 1)

/** One time without a break in which nobody could see or touch the app. */
interface Cover {
  since: number
  /** placeOf() when it began. */
  place: string
  /** `links` when it began. */
  links: number
  /**
   * A system alert or action sheet was open when it began. iOS may then refuse to show the cover although the app
   * believes that it is up, so whoever closes the dialog would see the screen go away.
   */
  overDialog: boolean
  /** The five minutes were over once: decided, one way or the other. */
  decided: boolean
}

/**
 * Goes back to Today once the screensaver or sleep mode has covered the app for five minutes (docs/specs/today-screen.md
 * 7; the decision is lib/shell/return-home.ts). `sleeping`: the cover is sleep mode's, which registers itself as presented.
 * `ready`: the household is loaded, and with it whether this device goes back to Today. Returns what to call for every
 * touch that reaches the app.
 *
 * Both covers go away when the app leaves the foreground, and under sleep mode iOS soon locks the device and stops every
 * timer. Nobody sees the app then, so that is no break: the clock is read again when the app comes back.
 */
export function useReturnHome({ covered, sleeping, ready }: { covered: boolean; sleeping: boolean; ready: boolean }): () => void {
  const router = useRouter()
  const navigation = useNavigationContainerRef()
  const { goBack: enabled } = useTodaySettings(ready)
  const cover = useRef<Cover | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const now = useRef({ covered, sleeping, enabled })
  now.current = { covered, sleeping, enabled }

  const dialogs = useRef<DialogWatch | null>(null)
  useEffect(() => {
    const watch = watchDialogs({ Alert, ActionSheetIOS } as unknown as DialogApis)
    dialogs.current = dialogWatch = watch
    return () => {
      watch.stop()
      dialogs.current = dialogWatch = null
    }
  }, [])

  const navState = useCallback(() => (navigation.isReady() ? (navigation.getRootState() as NavState | undefined) : undefined), [navigation])

  const stopTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }, [])

  const check = useCallback(() => {
    stopTimer()
    const c = cover.current
    if (!c || c.decided) return
    const at = Date.now()
    // The clock was set back.
    if (at < c.since) c.since = at
    const coveredMs = at - c.since
    if (coveredMs < RETURN_AFTER_MS) {
      timer.current = setTimeout(check, RETURN_AFTER_MS - coveredMs)
      return
    }
    c.decided = true
    const state = navState()
    const screens = openScreens(state)
    const may = mayReturnHome({
      enabled: now.current.enabled,
      coveredMs,
      screens,
      unsaved: hasUnsavedInput(),
      presented: c.overDialog || presentation.isBlockedExcluding(now.current.sleeping ? 1 : 0) || dialogs.current?.isOpen() === true,
      moved: links !== c.links || placeOf(state) !== c.place,
    })
    if (!may) return
    for (const listener of [...returnListeners]) listener()
    // Between tabs `navigate` switches the tab, and dismissTo does nothing. From a pushed screen dismissTo pops back to
    // the tabs, and `navigate` would put a second set of them on top.
    const [first, ...over] = screens
    if (over.length > 0 || !first.startsWith(`${TABS}/`)) router.dismissTo(TODAY_PATH as never)
    else if (first !== TODAY_SCREEN) router.navigate(TODAY_PATH as never)
  }, [navState, router, stopTimer])

  useEffect(() => {
    if (covered) {
      cover.current ??= {
        since: Date.now(),
        place: placeOf(navState()),
        links,
        overDialog: dialogs.current?.isOpen() === true,
        decided: false,
      }
      check()
    } else if (AppState.currentState === 'active') {
      cover.current = null
      stopTimer()
    }
  }, [covered, check, navState, stopTimer])

  useEffect(() => {
    const app = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return
      check()
      // Now the app is in sight. Sleep mode's cover comes back by itself and counts from there.
      if (now.current.covered) return
      cover.current = null
      stopTimer()
    })
    const urls = Linking.addEventListener('url', linkArrived)
    return () => {
      app.remove()
      urls.remove()
      stopTimer()
    }
  }, [check, stopTimer])

  return useCallback(() => dialogs.current?.touched(), [])
}
