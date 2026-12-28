import React, { useMemo, type ComponentProps } from 'react'
import { Platform, StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Text, useTextSize } from '../ui/Text'
import { useLayoutWidth } from '../../hooks/useLayoutWidth'
import { ACTION_ROW, actionColumns } from '../../lib/meal-actions'
import { useSidebar } from '../../lib/tab-shell'
import { MAX_TOTAL_TEXT_SCALE } from '../../lib/text-size'
import { useAppTheme, type Palette } from '../../theme'

interface Props {
  onPlanWeek: () => void
  onAddToList: () => void
  onAllRecipes: () => void
  onPantry: () => void
  /** The bar's height as laid out, for what has to stay above it. */
  onHeight?: (height: number) => void
}

/**
 * The Meals screen's four actions as small cards in one row under the week, two
 * by two only where a label's word would not fit a quarter of the row. A card is
 * named by the short label it shows, so Voice Control finds it by what is on
 * screen; the action's full name is its hint. A label wraps and is never cut.
 */
export function MealsActionBar({ onPlanWeek, onAddToList, onAllRecipes, onPantry, onHeight }: Props) {
  const { accent, colors } = useAppTheme()
  const { factorFor, roomy: airy } = useTextSize()
  const styles = useMemo(() => airy(makeStyles(colors), ['bar', 'card']), [colors, airy])
  const { width: windowWidth, fontScale } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const [width, onLayout] = useLayoutWidth()
  // The labels grow with the text size setting and Dynamic Type, together at most as far as the setting goes.
  const textScale = factorFor({ maxFontSizeMultiplier: MAX_TOTAL_TEXT_SCALE }) * Math.min(fontScale, MAX_TOTAL_TEXT_SCALE)
  // The bottom tab bar keeps the screen off the home indicator; beside the iPad rail the cards do that themselves.
  const beside = useSidebar(windowWidth, Platform.OS === 'ios' && Platform.isPad)

  const actions: { label: string; name: string; icon: ComponentProps<typeof Ionicons>['name']; onPress: () => void; primary?: boolean }[] = [
    { label: 'Plan week', name: 'Plan my week', icon: 'sparkles-outline', onPress: onPlanWeek, primary: true },
    { label: 'Add to list', name: 'Add week to shopping list', icon: 'cart-outline', onPress: onAddToList },
    { label: 'Recipes', name: 'All recipes', icon: 'book-outline', onPress: onAllRecipes },
    { label: 'Pantry', name: 'Pantry', icon: 'file-tray-stacked-outline', onPress: onPantry },
  ]
  const rows = actionColumns(width, textScale) === 4 ? [actions] : [actions.slice(0, 2), actions.slice(2)]

  return (
    <View
      style={[styles.bar, beside && insets.bottom > 0 && { paddingBottom: insets.bottom }]}
      onLayout={(e) => {
        onLayout(e)
        onHeight?.(e.nativeEvent.layout.height)
      }}
    >
      {rows.map((row) => (
        <View key={row[0]!.name} style={styles.row}>
          {row.map((action) => (
            <TouchableOpacity
              key={action.name}
              style={[styles.card, action.primary && [styles.primary, { borderColor: accent }]]}
              onPress={action.onPress}
              accessibilityRole="button"
              accessibilityLabel={action.label}
              accessibilityHint={action.name === action.label ? undefined : action.name}
            >
              <Ionicons name={action.icon} size={22} color={action.primary ? accent : colors.textSecondary} />
              <Text maxFontSizeMultiplier={MAX_TOTAL_TEXT_SCALE} style={styles.label}>
                {action.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ))}
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    bar: {
      // The column around it may centre its children; the row takes the full width.
      alignSelf: 'stretch',
      paddingHorizontal: ACTION_ROW.side,
      paddingVertical: 4,
      gap: ACTION_ROW.gap,
    },
    row: { flexDirection: 'row', gap: ACTION_ROW.gap },
    card: {
      flex: 1,
      minHeight: 56,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
      paddingVertical: 6,
      paddingHorizontal: 2,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    primary: { backgroundColor: colors.primaryLight },
    label: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textPrimary,
      textAlign: 'center',
    },
  })
