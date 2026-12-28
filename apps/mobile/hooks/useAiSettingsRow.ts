import { useCallback, useState } from 'react'
import { Platform } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { mayHaveAiKey } from '../lib/ai/keys'
import { isAiLabsOn, readAiProvider } from '../lib/ai/settings'
import { aiSettingsVisible, aiSupported } from '../lib/ai/setup'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'

/**
 * Whether the settings list "AI with your own key": the Labs switch is on, or a key may still be saved after it was
 * turned off. The key itself is not read for this: whoever opens the settings has not entered a PIN.
 */
export function useAiSettingsRow(): boolean {
  const [state, setState] = useState({ labsOn: false, hasKey: false })
  useFocusEffect(
    useCallback(() => {
      if (!aiSupported(Platform.OS)) return undefined
      let current = true
      void (async () => {
        const d = await getDb()
        const labsOn = await isAiLabsOn(d)
        const hasKey = await mayHaveAiKey(d, await readAiProvider(d))
        if (current) setState({ labsOn, hasKey })
      })().catch((err) => logError('ai-settings-row', err))
      return () => {
        current = false
      }
    }, [])
  )
  return aiSettingsVisible({ os: Platform.OS, ...state })
}
