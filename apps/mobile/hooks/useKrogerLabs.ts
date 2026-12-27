import { useCallback, useState } from 'react'
import { Platform } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { krogerStorage } from '../components/grocery/krogerRuntime'
import { getDb } from '../lib/db/client'
import { groceryRowVisible, hasKrogerDetails, krogerSupported } from '../lib/grocery/kroger/availability'
import { isKrogerLabsOn } from '../lib/grocery/kroger/labs'
import { getSavedStore } from '../lib/grocery/kroger/store'
import { logError } from '../lib/logger'

/**
 * Whether the Kroger Labs switch is on (and the feature is offered here: iOS only); refreshed each time the screen gains
 * focus. undefined until the database has answered, so that a list's header is built once (#481).
 */
export function useKrogerLabs(): boolean | undefined {
  const [on, setOn] = useState<boolean>()
  useFocusEffect(
    useCallback(() => {
      let current = true
      getDb()
        .then((d) => isKrogerLabsOn(d))
        .then((v) => current && setOn(v))
        .catch((err) => {
          logError('kroger-labs', err)
          if (current) setOn(false)
        })
      return () => {
        current = false
      }
    }, [])
  )
  return on === undefined ? undefined : krogerSupported(Platform.OS) && on
}

/** Whether More shows the Grocery store row: Labs is on, or Kroger details are still saved after Labs was turned off. */
export function useKrogerGroceryRow(): boolean {
  const [state, setState] = useState({ labsOn: false, hasDetails: false })
  useFocusEffect(
    useCallback(() => {
      let current = true
      void (async () => {
        const d = await getDb()
        const labsOn = await isKrogerLabsOn(d)
        const hasDetails = await hasKrogerDetails(krogerStorage, await getSavedStore(d))
        if (current) setState({ labsOn, hasDetails })
      })().catch((err) => logError('kroger-labs', err))
      return () => {
        current = false
      }
    }, [])
  )
  return groceryRowVisible({ os: Platform.OS, ...state })
}
