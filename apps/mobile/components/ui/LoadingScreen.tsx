import React from 'react'
import { View, ActivityIndicator, Text, StyleSheet } from 'react-native'
import { colors } from '../../theme/colors'

interface LoadingScreenProps {
  /** Optional message below the spinner */
  message?: string
  /** Spinner color — defaults to primary blue */
  color?: string
}

/**
 * Full-screen centered loading spinner.
 * Use as a placeholder while data loads.
 */
export function LoadingScreen({ message, color = colors.primary }: LoadingScreenProps) {
  return (
    <View style={styles.container} accessible accessibilityLabel={message || 'Loading'}>
      <ActivityIndicator size="large" color={color} />
      {message ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.surface,
  },
  message: {
    marginTop: 16,
    fontSize: 15,
    color: colors.textSecondary,
  },
})
