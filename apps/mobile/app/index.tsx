import { useState } from 'react'
import { Redirect } from 'expo-router'
import { View, ActivityIndicator, TouchableOpacity, StyleSheet } from 'react-native'
import { Text } from '../components/ui/Text'
import { useHousehold } from '../contexts/HouseholdContext'
import { decideShellRoute, homePath, indexRedirect } from '../lib/shell/route'
import { useAppTheme, MIN_TAP_TARGET } from '../theme'

export default function Index() {
  const { household, onboardingComplete, startOnToday, loading, error, retry } = useHousehold()
  const { accent, colors } = useAppTheme()
  const [retrying, setRetrying] = useState(false)
  const route = decideShellRoute({ loading, error, hasHousehold: !!household, onboardingComplete })

  // Launch: straight to Today or the Calendar tab (or the wizard); no picker, no PIN.
  const target = indexRedirect(route, homePath(startOnToday))
  if (target) return <Redirect href={target as never} />

  if (route === 'error') {
    const handleRetry = async () => {
      if (retrying) return
      setRetrying(true)
      try {
        await retry()
      } finally {
        setRetrying(false)
      }
    }
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <Text style={[styles.title, { color: colors.textPrimary }]} accessibilityRole="header">
          OpenSlate could not open its data
        </Text>
        <Text style={[styles.message, { color: colors.textSecondary }]}>
          Your household data is stored on this device and could not be loaded. Nothing has been deleted. Try
          again; if this keeps happening, restart the app.
        </Text>
        {error?.message ? (
          <Text style={[styles.detail, { color: colors.textTertiary }]} selectable>
            {error.message}
          </Text>
        ) : null}
        <TouchableOpacity
          style={[styles.button, { backgroundColor: accent }]}
          onPress={handleRetry}
          disabled={retrying}
          accessibilityRole="button"
          accessibilityLabel="Retry"
          accessibilityState={{ disabled: retrying, busy: retrying }}
        >
          {retrying ? <ActivityIndicator color={colors.textOnAccent} /> : <Text style={[styles.buttonText, { color: colors.textOnAccent }]}>Retry</Text>}
        </TouchableOpacity>
      </View>
    )
  }

  return (
    <View style={[styles.center, { backgroundColor: colors.background }]}>
      <ActivityIndicator size="large" color={accent} />
    </View>
  )
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 12,
  },
  message: {
    fontSize: 16,
    textAlign: 'center',
    maxWidth: 480,
    lineHeight: 22,
  },
  detail: {
    fontSize: 13,
    textAlign: 'center',
    maxWidth: 480,
    marginTop: 12,
  },
  button: {
    marginTop: 24,
    minHeight: MIN_TAP_TARGET,
    minWidth: 160,
    paddingHorizontal: 24,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontSize: 16,
    fontWeight: '600',
  },
})
