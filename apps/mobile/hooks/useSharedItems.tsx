import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AppState } from 'react-native'
import { useNavigationContainerRef, useRouter } from 'expo-router'
import { SharedItemsNotice } from '../components/share/SharedItemsNotice'
import { currentBackupJob } from '../lib/backup/busy'
import { deviceToday } from '../lib/event-import/review'
import { isImportLockHeld } from '../lib/photo-import-lock'
import { presentation } from '../lib/screensaver/presented'
import { sleepControl } from '../lib/screensaver/sleep-control'
import { countSharedItems, nextSharedItem, sharedItems } from '../lib/share/inbox'
import { sharedScreen } from '../lib/share/item'
import { sharedPlace, type SharedPlace } from '../lib/share/places'
import { startSharedItems, type SharedItemLoop } from '../lib/share/triggers'
import { openScreens, type NavState } from '../lib/shell/return-home'
import { isDialogOpen, linkArrived } from './useReturnHome'
import { isSharedImportIdle, isSharedImportRunning } from './useSharedItem'
import { hasUnsavedInput } from './useUnsavedInput'

/**
 * Opens what was shared to OpenSlate from another app in its import screen, one item after the other (issue #152,
 * docs/specs/share-extension.md, section 3). Mount it once near the root. `ready`: the household is loaded and onboarding
 * is over. Returns the notice that something waits, or null. Put it over the screens.
 *
 * In a build without the Share extension it asks for the inbox once, gets null and does nothing else. It never draws
 * anything again then, and there is no notice.
 */
export function useSharedItems(ready: boolean): ReactNode {
  const router = useRouter()
  const navigation = useNavigationContainerRef()
  const loop = useRef<SharedItemLoop | null>(null)
  const [waiting, setWaiting] = useState(0)
  useEffect(() => {
    if (!ready || !sharedItems()) return
    const place = (): SharedPlace => {
      const screens = openScreens(navigation.isReady() ? (navigation.getRootState() as NavState | undefined) : undefined)
      const now = sharedPlace(screens, isSharedImportIdle(), hasUnsavedInput())
      const busy =
        currentBackupJob() !== null ||
        // The PIN pad, every sheet and form, and sleep mode's dark screen until it has gone.
        presentation.isBlocked() ||
        isDialogOpen() ||
        // An import that runs opens its review over whatever is in front by then, and photos may still be chosen.
        isSharedImportRunning() ||
        isImportLockHeld() ||
        // Nobody would see the notice.
        (now.may === 'ask' && presentation.isOverlayActive())
      return busy ? { ...now, may: 'wait' } : now
    }
    loop.current = startSharedItems({
      count: countSharedItems,
      next: nextSharedItem,
      place,
      wake: () => sleepControl.wake(),
      present: (open) => presentation.requestPresent(open),
      show: ({ id, content }) => {
        linkArrived()
        const screen = { pathname: sharedScreen(content, deviceToday()), params: { shared: id } } as never
        if (place().replace) router.replace(screen)
        else router.push(screen)
      },
      notice: setWaiting,
      app: {
        state: () => AppState.currentState,
        subscribe: (listener) => {
          const sub = AppState.addEventListener('change', listener)
          return () => sub.remove()
        },
      },
    })
    return () => {
      loop.current?.end()
      loop.current = null
    }
  }, [ready, router, navigation])
  const moved = useCallback(() => loop.current?.moved(), [])

  if (waiting === 0) return null
  return <SharedItemsNotice count={waiting} onOpen={() => loop.current?.open()} onDismiss={() => loop.current?.dismiss()} onMoved={moved} />
}
