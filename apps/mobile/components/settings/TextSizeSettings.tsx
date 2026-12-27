/**
 * Settings > Appearance > Text size and Spacing (#255), with a small preview
 * that is drawn with the app's own Text and roomy styles, so it shows exactly
 * what the choice does.
 */
import React, { useMemo } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useSetTextDisplay, useTextDisplay } from '../../hooks/useTextDisplay'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { SPACING_CHOICES, TEXT_SIZE_CHOICES, type Spacing, type TextSize } from '../../lib/text-size'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { Text, useTextSize } from '../ui/Text'

// Invented times for the sample event; only the clock format matters.
const SAMPLE_START = new Date(2026, 0, 1, 17, 0)
const SAMPLE_END = new Date(2026, 0, 1, 18, 30)

export function TextSizeSettings() {
  const { colors, accent } = useAppTheme()
  const { textSize, spacing } = useTextDisplay()
  const set = useSetTextDisplay()
  const { formatTimeRange } = useTimeFormat()
  const { roomy, box } = useTextSize()
  const styles = useMemo(() => roomy(makeStyles(colors), ['choiceRow', 'previewRow']), [colors, roomy])

  function group<T extends TextSize | Spacing>(
    title: string,
    choices: readonly { value: T; label: string; detail: string }[],
    chosen: T,
    testID: string,
    choose: (value: T) => void
  ) {
    return (
      <>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel={title}>
          {choices.map((c, i) => {
            const selected = chosen === c.value
            return (
              <TouchableOpacity
                key={c.value}
                style={[styles.choiceRow, i > 0 && styles.border]}
                onPress={() => choose(c.value)}
                accessibilityRole="radio"
                accessibilityLabel={`${title}: ${c.label}. ${c.detail}`}
                accessibilityState={{ selected }}
                testID={`${testID}-${c.value}`}
              >
                <View style={styles.choiceText}>
                  <Text style={styles.choiceLabel}>{c.label}</Text>
                  <Text style={styles.choiceDetail}>{c.detail}</Text>
                </View>
                {selected && <Ionicons name="checkmark-circle" size={22} color={colors.primary} />}
              </TouchableOpacity>
            )
          })}
        </View>
      </>
    )
  }

  return (
    <>
      {group('Text size', TEXT_SIZE_CHOICES, textSize, 'text-size', (value) => void set({ textSize: value }))}
      {group('Spacing', SPACING_CHOICES, spacing, 'spacing', (value) => void set({ spacing: value }))}
      {/* One picture for VoiceOver: the sample words are not the family's own. */}
      <View style={[styles.choices, styles.preview]} accessible accessibilityLabel="Preview of the chosen text size and spacing" testID="text-size-preview">
        <View style={styles.previewRow}>
          <View style={[styles.dot, { backgroundColor: accent }]} />
          <View style={styles.choiceText}>
            <Text style={styles.sampleTime}>{formatTimeRange(SAMPLE_START, SAMPLE_END)}</Text>
            <Text style={styles.sampleTitle} numberOfLines={1}>
              Soccer practice
            </Text>
          </View>
        </View>
        <View style={[styles.previewRow, styles.border]}>
          <View style={[styles.check, { width: box(24), height: box(24) }]} />
          <Text style={[styles.sampleTitle, styles.choiceText]} numberOfLines={1}>
            Feed the cat
          </Text>
          <Ionicons name="star" size={16} color={colors.warning} />
          <Text style={styles.sampleStars}>2</Text>
        </View>
      </View>
      <Text style={styles.footnote}>
        For this device. The size adds to the text size chosen in iOS Settings, up to a limit, so nothing becomes too large to use.
      </Text>
    </>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    title: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textSecondary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      paddingTop: 24,
      paddingBottom: 12,
    },
    choices: {
      backgroundColor: colors.surface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: 'hidden',
    },
    choiceRow: {
      minHeight: MIN_TAP_TARGET,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    choiceText: { flex: 1, paddingRight: 8 },
    choiceLabel: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    choiceDetail: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
    preview: { marginTop: 24 },
    previewRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 8, minHeight: MIN_TAP_TARGET },
    dot: { width: 10, height: 10, borderRadius: 5 },
    check: { borderRadius: 7, borderWidth: 2, borderColor: colors.textSecondary },
    sampleTime: { fontSize: 12, color: colors.textSecondary },
    sampleTitle: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    sampleStars: { fontSize: 16, fontWeight: '700', color: colors.goldText },
    footnote: { fontSize: 13, color: colors.textSecondary, marginTop: 12 },
  })
