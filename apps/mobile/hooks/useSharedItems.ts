import { useEffect } from 'react'
import { AppState } from 'react-native'
import { useNavigationContainerRef, useRouter } from 'expo-router'
import { currentBackupJob } from '../lib/backup/busy'
import { presentation } from '../lib/screensaver/presented'
import { sleepControl } from '../lib/screensaver/sleep-control'
import { nextSharedItem, sharedItems } from '../lib/share/inbox'
import { SHARED_SCREENS } from '../lib/share/item'
import { sharedPlace } from '../lib/share/places'
import { startSharedItems } from '../lib/share/triggers'
import { openScreens, type NavState } from '../lib/shell/return-home'
import { isDialogOpen, linkArrived } from './useReturnHome'
import { isSharedImportIdle } from './useSharedItem'
import { hasUnsavedInput } from './useUnsavedInput'

/**
 * Opens what was shared to OpenSlate from another app in its import screen, one item after the other (issue #152,
 * docs/specs/share-extension.md, section 3). Mount it once near the root. It never draws anything again. `ready`: the
 * household is loaded and onboarding is over.
 *
 * In a build without the Share extension it asks for the inbox once, gets null and does nothing else.
 */
export function useSharedItems(ready: boolean): void {
  const router = useRouter()
  const navigation = useNavigationContainerRef()
  useEffect(() => {
    if (!ready) return
    const items = sharedItems()
    if (!items) return
    const place = () => {
      // The PIN pad, every sheet and form, and sleep mode's dark screen until it has gone.
      if (currentBackupJob() !== null || presentation.isBlocked() || isDialogOpen() || hasUnsavedInput()) return 'wait'
      return sharedPlace(openScreens(navigation.isReady() ? (navigation.getRootState() as NavState | undefined) : undefined), isSharedImportIdle())
    }
    return startSharedItems({
      waits: async () => {
        try {
          return (await items.waiting()).length > 0
        } catch {
          return false
        }
      },
      next: nextSharedItem,
      place,
      wake: () => sleepControl.wake(),
      present: (open) => presentation.requestPresent(open),
      show: ({ id, content }) => {
        linkArrived()
        const screen = { pathname: SHARED_SCREENS[content.kind], params: { shared: id } } as never
        if (place() === 'replace') router.replace(screen)
        else router.push(screen)
      },
      app: {
        state: () => AppState.currentState,
        subscribe: (listener) => {
          const sub = AppState.addEventListener('change', listener)
          return () => sub.remove()
        },
      },
    })
  }, [ready, router, navigation])
}
