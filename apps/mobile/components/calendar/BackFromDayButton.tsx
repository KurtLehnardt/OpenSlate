import React, { useEffect, useRef } from 'react'
import { AccessibilityInfo, findNodeHandle, StyleSheet, TouchableOpacity, View, type StyleProp, type ViewStyle } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { Text } from '../ui/Text'
import { useAppTheme } from '../../theme'

/**
 * "‹ December" or "‹ Week" above a day opened from the month view (#480) or the week view (#546). It takes VoiceOver
 * focus when it appears.
 */
export function BackFromDayButton({
  to,
  date,
  onPress,
  style,
  maxFontSizeMultiplier,
}: {
  /** The view the day was opened from. */
  to: 'month' | 'week'
  /** The day on screen: back to the month, the button names its month. */
  date: Date
  onPress: () => void
  style?: StyleProp<ViewStyle>
  maxFontSizeMultiplier?: number
}) {
  const { accent } = useAppTheme()
  const month = date.toLocaleDateString('en-US', { month: 'long' })
  const ref = useRef<View>(null)
  useEffect(() => {
    // Once the day view has settled (as the settings menu does).
    const timer = setTimeout(() => {
      const node = ref.current ? findNodeHandle(ref.current) : null
      if (node) AccessibilityInfo.setAccessibilityFocus(node)
    }, 150)
    return () => clearTimeout(timer)
  }, [])

  return (
    <TouchableOpacity
      ref={ref}
      style={[styles.button, style]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Back to ${to === 'week' ? 'week' : month}`}
    >
      <Ionicons name="chevron-back" size={22} color={accent} />
      <Text style={[styles.text, { color: accent }]} numberOfLines={1} maxFontSizeMultiplier={maxFontSizeMultiplier}>
        {to === 'week' ? 'Week' : month}
      </Text>
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 44,
    minHeight: 44,
    paddingRight: 8,
  },
  text: {
    fontSize: 17,
    fontWeight: '600',
  },
})
