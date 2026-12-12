import React, { useMemo } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { pinterestIpadGuidance } from '../../lib/recipe-import/sources'

interface PinterestGuidanceProps {
  /** Runs when the user taps the alternative (Paste text, or Import from a photo). Omit on the screen that already is the alternative. */
  onAlternative?: () => void
}

/**
 * Shown in place of an error when the pasted link or text is a Pinterest pin.
 * The app never opens the pin: it explains how to get to the original recipe
 * website, and offers Paste text (or Import from a photo once that exists).
 */
export function PinterestGuidance({ onAlternative }: PinterestGuidanceProps) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const guidance = pinterestIpadGuidance()
  return (
    <View style={styles.card} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Text style={styles.title} accessibilityRole="header">
        That is a Pinterest pin
      </Text>
      <Text style={styles.body}>{guidance.message}</Text>
      {onAlternative ? (
        <TouchableOpacity
          style={[styles.button, { borderColor: accent }]}
          onPress={onAlternative}
          accessibilityRole="button"
          accessibilityLabel={guidance.alternativeLabel}
        >
          <Text style={[styles.buttonText, { color: accent }]}>{guidance.alternativeLabel}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.md,
      gap: spacing.sm,
    },
    title: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
    body: { fontSize: 15, color: colors.textPrimary },
    button: {
      minHeight: MIN_TAP_TARGET,
      borderRadius: 10,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
      alignSelf: 'flex-start',
    },
    buttonText: { fontSize: 16, fontWeight: '600' },
  })
