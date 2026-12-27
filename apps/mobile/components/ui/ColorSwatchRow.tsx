import React from 'react'
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text } from './Text'
import { Ionicons } from '@expo/vector-icons'
import { MIN_TAP_TARGET, readableOnLoose, useAppTheme } from '../../theme'
import { EVENT_COLOR_OPTIONS, eventColorName, eventColorOption, isEventColor } from '../../lib/event-colors'

interface ColorSwatchRowProps {
  /** The stored color, or null for the first choice (no color of its own). */
  value: string | null
  onChange: (color: string | null) => void
  /** VoiceOver's name for the whole group. */
  groupLabel: string
  /** The first choice, which stores null. */
  none: {
    text: string
    label: string
    hint?: string
    /** A dot of the color that is used instead, when there is one. */
    dot?: string
  }
  /** Wrap onto more lines so every swatch is in view; otherwise one row that scrolls sideways. */
  wrap?: boolean
}

/**
 * A row of color swatches, shared by the event form and the list dialog: the
 * "no color of its own" choice first, then the palette. A stored color that is
 * not in the palette is shown as one extra selected swatch so it is not lost.
 */
export function ColorSwatchRow({ value, onChange, groupLabel, none, wrap = false }: ColorSwatchRowProps) {
  const { accent, colors } = useAppTheme()
  const outside = isEventColor(value) && !eventColorOption(value) ? value.trim() : null
  const swatches = outside ? [{ value: outside, name: eventColorName(outside) }, ...EVENT_COLOR_OPTIONS] : EVENT_COLOR_OPTIONS
  const usingNone = !isEventColor(value)

  const choices = (
    <>
      <TouchableOpacity
        style={[
          styles.swatch,
          styles.noneSwatch,
          { backgroundColor: colors.surfaceSecondary, borderColor: usingNone ? accent : colors.borderInput },
          usingNone && styles.active,
        ]}
        onPress={() => onChange(null)}
        accessibilityRole="radio"
        accessibilityLabel={none.label}
        accessibilityHint={none.hint}
        accessibilityState={{ selected: usingNone, checked: usingNone }}
      >
        {none.dot ? <View style={[styles.dot, { backgroundColor: none.dot }]} /> : null}
        <Text style={[styles.noneText, { color: colors.textPrimary }]}>{none.text}</Text>
      </TouchableOpacity>
      {swatches.map((opt) => {
        const selected = !usingNone && value?.trim().toUpperCase() === opt.value.toUpperCase()
        return (
          <TouchableOpacity
            key={opt.value}
            style={[
              styles.swatch,
              styles.colorSwatch,
              { backgroundColor: opt.value, borderColor: selected ? accent : 'transparent' },
              selected && styles.active,
            ]}
            onPress={() => onChange(opt.value)}
            accessibilityRole="radio"
            accessibilityLabel={`Color ${opt.name}`}
            accessibilityState={{ selected, checked: selected }}
          >
            {selected ? <Ionicons name="checkmark" size={20} color={readableOnLoose(opt.value)} /> : null}
          </TouchableOpacity>
        )
      })}
    </>
  )

  return wrap ? (
    <View style={styles.wrap} accessibilityLabel={groupLabel} accessibilityRole="radiogroup">
      {choices}
    </View>
  ) : (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={groupLabel}
      accessibilityRole="radiogroup"
    >
      {choices}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 10 },
  swatch: {
    minHeight: MIN_TAP_TARGET,
    minWidth: MIN_TAP_TARGET,
    borderRadius: MIN_TAP_TARGET / 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    borderWidth: 2,
  },
  colorSwatch: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET },
  noneSwatch: { flexDirection: 'row', paddingHorizontal: 14, gap: 8 },
  active: { borderWidth: 3 },
  dot: { width: 16, height: 16, borderRadius: 8 },
  noneText: { fontSize: 14, fontWeight: '600' },
})
