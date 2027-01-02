import React, { useMemo } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import type { ImportSide } from '../../lib/share/guess'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { Text } from '../ui/Text'

const SIDES: readonly { side: ImportSide; label: string }[] = [
  { side: 'recipe', label: 'Recipe' },
  { side: 'events', label: 'Events & more' },
]

/** On both import screens, for what was shared from another app: the other side gets the same content. */
export function ImportSwitch({ side, disabled, onSwitch }: { side: ImportSide; disabled: boolean; onSwitch: () => void }) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  return (
    <View style={[styles.row, disabled && styles.disabled]} accessibilityRole="radiogroup" accessibilityLabel="Import as">
      {SIDES.map(({ side: one, label }) => {
        const selected = one === side
        return (
          <TouchableOpacity
            key={one}
            style={[styles.side, selected && { backgroundColor: accent }]}
            onPress={selected ? undefined : onSwitch}
            disabled={disabled || selected}
            accessibilityRole="radio"
            accessibilityLabel={label}
            accessibilityState={{ selected, disabled }}
          >
            <Text style={[styles.label, selected && { color: colors.textOnAccent }]}>{label}</Text>
          </TouchableOpacity>
        )
      })}
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    row: { flexDirection: 'row', borderRadius: 10, borderWidth: 1, borderColor: colors.border, overflow: 'hidden', marginBottom: spacing.md },
    disabled: { opacity: 0.5 },
    side: { flex: 1, minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
    label: { fontSize: 15, fontWeight: '600', color: colors.textPrimary, textAlign: 'center' },
  })
