import React, { memo } from 'react'
import { StyleSheet, TouchableOpacity, useWindowDimensions } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { MORE_PATH } from '../../lib/shell/route'
import { MORE_BUTTON, MORE_WORD, totalTextFactor } from '../../lib/today/layout'
import { MAX_TOTAL_TEXT_SCALE } from '../../lib/text-size'
import { MIN_TAP_TARGET, useAppTheme } from '../../theme'
import { useTextSize } from '../ui/Text'
import { TodayText } from './TodayText'

/**
 * The way to More on an iPhone that shows Today (docs/specs/today-screen.md 5): the cog and the word of the tab that it
 * stands for. It needs nothing that was read, so it is also there when the rest of the screen could not be drawn.
 */
export const MoreButton = memo(function MoreButton() {
  const router = useRouter()
  const { colors } = useAppTheme()
  const { fontScale } = useWindowDimensions()
  const { factorFor } = useTextSize()
  const icon = Math.round(MORE_BUTTON.icon * totalTextFactor(factorFor({ maxFontSizeMultiplier: MAX_TOTAL_TEXT_SCALE }), fontScale))
  return (
    <TouchableOpacity
      style={[styles.button, { backgroundColor: colors.surface }]}
      // More is a tab without a bar item: `navigate` switches to it.
      onPress={() => router.navigate(MORE_PATH as never)}
      accessibilityRole="button"
      accessibilityLabel={MORE_WORD}
      accessibilityHint="Opens the settings and Switch profile"
    >
      <MaterialCommunityIcons name="cog" size={icon} color={colors.primaryDark} accessibilityElementsHidden importantForAccessibility="no" />
      <TodayText tone="primaryDark" style={styles.word} numberOfLines={1}>
        {MORE_WORD}
      </TodayText>
    </TouchableOpacity>
  )
})

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: MORE_BUTTON.gap,
    minHeight: MIN_TAP_TARGET,
    minWidth: MIN_TAP_TARGET,
    paddingHorizontal: MORE_BUTTON.padding,
    borderRadius: MIN_TAP_TARGET / 2,
  },
  word: { fontSize: MORE_BUTTON.text, fontWeight: '600' },
})
