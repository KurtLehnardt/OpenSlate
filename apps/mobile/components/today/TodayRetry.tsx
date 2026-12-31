import { useCallback, useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect, useNavigation } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useHouseholdToday } from '../../hooks/useHouseholdToday'
import { ICS_STATUS_TABLE, subscribe } from '../../lib/db/bus'
import { presentation } from '../../lib/screensaver/presented'

/**
 * For a failed part of Today (components/PartBoundary.tsx): tries it again when Today comes to the front again (its tab,
 * the app, the end of the screensaver), on a new day or when what it shows may have changed. It does nothing for being mounted, so a part
 * that fails again waits for the next of these.
 */
export function TodayRetry({ retry }: { retry: () => void }) {
  const queryClient = useQueryClient()
  const again = useCallback(() => {
    // A failed part reads nothing, so a change does not read its data again: what was read before the change is dropped.
    // Only what nobody watches: a query that is watched and switched off (useTodaySettings on an iPhone) is "inactive" too.
    queryClient.removeQueries({ predicate: (query) => query.state.isInvalidated && query.getObserversCount() === 0 })
    retry()
  }, [queryClient, retry])

  const navigation = useNavigation()
  const away = useRef(!navigation.isFocused())
  useFocusEffect(
    useCallback(() => {
      if (away.current) again()
      away.current = false
      return () => {
        away.current = true
      }
    }, [again])
  )

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') again()
    })
    const overlay = presentation.subscribeOverlayUp(() => {
      if (!presentation.isOverlayUp()) again()
    })
    const bus = subscribe((table) => {
      // After every subscriber of this change has marked what it read.
      if (table !== ICS_STATUS_TABLE) timer ??= setTimeout(again, 0)
    })
    return () => {
      if (timer) clearTimeout(timer)
      app.remove()
      overlay()
      bus()
    }
  }, [again])

  // The household and its members are not a query, and are read after the change that they come from. Nor is the day.
  const { household, members } = useHousehold()
  const today = useHouseholdToday()
  const seen = useRef({ household, members, today })
  useEffect(() => {
    const was = seen.current
    seen.current = { household, members, today }
    if (was.household !== household || was.members !== members || was.today !== today) again()
  }, [household, members, today, again])

  return null
}
