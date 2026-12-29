import React, { useState } from 'react'
import { ActivityIndicator, Alert, StyleSheet, TouchableOpacity } from 'react-native'
import { Text } from '../ui/Text'
import { useHousehold } from '../../contexts/HouseholdContext'
import { isPadDevice } from '../../hooks/useDeviceMode'
import { getDb, getRepos } from '../../lib/db/client'
import { createDemoHousehold } from '../../lib/demo/household'
import { logError } from '../../lib/logger'
import { deviceTimeZone } from '../../lib/wallclock'
import { MIN_TAP_TARGET, useAppTheme } from '../../theme'

/**
 * The first step of setup, in a development build only: fills the app with an invented household for screenshots
 * (lib/demo/household.ts). Metro leaves this file out of a release (lib/demo/not-in-release.test.ts).
 */
export function DemoHouseholdButton({ disabled }: { disabled: boolean }) {
  const { refresh } = useHousehold()
  const { accent, colors } = useAppTheme()
  const [busy, setBusy] = useState(false)

  const create = async () => {
    setBusy(true)
    try {
      const result = await createDemoHousehold(await getDb(), await getRepos(), { now: new Date(), timezone: deviceTimeZone(), isPad: isPadDevice() })
      if (result === 'household_exists') Alert.alert('There is a household already', 'The demo household is only for a device without one.')
      await refresh()
    } catch (err) {
      logError('demo', err)
      Alert.alert('The demo household was not created', err instanceof Error ? err.message : 'Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <TouchableOpacity
      style={[styles.button, { borderColor: colors.border }]}
      onPress={() => void create()}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel="Create the demo household"
      accessibilityState={{ disabled: disabled || busy, busy }}
    >
      {busy ? <ActivityIndicator color={accent} /> : <Text style={{ color: accent }}>Create the demo household (development builds)</Text>}
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  button: { minHeight: MIN_TAP_TARGET, borderWidth: 1, borderStyle: 'dashed', borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
})
