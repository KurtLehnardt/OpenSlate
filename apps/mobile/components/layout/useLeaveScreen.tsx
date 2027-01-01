import React, { useCallback, useState, type ReactNode } from 'react'
import { StyleSheet, TouchableOpacity } from 'react-native'
import { Stack, useRouter, type Href } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { MIN_TAP_TARGET, useAppTheme } from '../../theme'

/**
 * How a pushed screen is left. A link that starts the app (a widget, Siri) opens its screen with nothing behind it:
 * the stack draws no back button and router.back() does nothing (issues #481 and #253). Then `leave` goes to `home`
 * instead, and `header` adds the button that does it; `hint` tells VoiceOver where it leads.
 *
 * Render `header` in every view of the screen, the loading, error and not-found views too.
 */
export function useLeaveScreen(home: Href, hint: string): { leave: () => void; header: ReactNode } {
  const router = useRouter()
  const { colors } = useAppTheme()
  // As the screen was opened: what is behind it does not change while it is up.
  const [nothingBehind] = useState(() => !router.canGoBack())
  const leave = useCallback(
    () => (nothingBehind ? router.replace(home) : router.back()),
    [router, nothingBehind, home]
  )
  const header = nothingBehind ? (
    <Stack.Screen
      options={{
        headerLeft: () => (
          <TouchableOpacity
            onPress={leave}
            style={styles.back}
            accessibilityRole="button"
            accessibilityLabel="Back"
            accessibilityHint={hint}
          >
            <Ionicons name="chevron-back" size={24} color={colors.textPrimary} />
          </TouchableOpacity>
        ),
      }}
    />
  ) : null
  return { leave, header }
}

const styles = StyleSheet.create({
  back: {
    minWidth: MIN_TAP_TARGET,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
    alignItems: 'center',
  },
})
