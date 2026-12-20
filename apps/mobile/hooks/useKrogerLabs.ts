import { useCallback, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { getDb } from '../lib/db/client'
import { isKrogerLabsOn } from '../lib/grocery/kroger/labs'
import { logError } from '../lib/logger'

/** Whether the Kroger Labs switch is on; refreshed each time the screen gains focus. */
export function useKrogerLabs(): boolean {
  const [on, setOn] = useState(false)
  useFocusEffect(
    useCallback(() => {
      let current = true
      getDb()
        .then((d) => isKrogerLabsOn(d))
        .then((v) => current && setOn(v))
        .catch((err) => logError('kroger-labs', err))
      return () => {
        current = false
      }
    }, [])
  )
  return on
}
