import { useCallback, useState } from 'react'
import { Platform } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { aiKeys } from '../components/ai/aiRuntime'
import { DEFAULT_PROVIDER, isAiLabsOn } from '../lib/ai/settings'
import { aiSettingsVisible, aiSupported } from '../lib/ai/setup'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'

/** Whether the settings list "AI with your own key": the Labs switch is on, or a key is still saved after it was turned off. */
export function useAiSettingsRow(): boolean {
  const [state, setState] = useState({ labsOn: false, hasKey: false })
  useFocusEffect(
    useCallback(() => {
      if (!aiSupported(Platform.OS)) return undefined
      let current = true
      void (async () => {
        const labsOn = await isAiLabsOn(await getDb())
        const key = labsOn ? null : await aiKeys.lastFour(DEFAULT_PROVIDER)
        if (current) setState({ labsOn, hasKey: key?.ok === true && key.value !== null })
      })().catch((err) => logError('ai-settings-row', err))
      return () => {
        current = false
      }
    }, [])
  )
  return aiSettingsVisible({ os: Platform.OS, ...state })
}
