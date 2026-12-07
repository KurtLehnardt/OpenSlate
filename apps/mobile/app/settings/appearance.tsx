import React, { useMemo } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ScrollView } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useTheme } from '../../contexts/ThemeContext'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { THEMES, useAppTheme, type ThemeMode } from '../../theme'
import { selectableModes } from '../../lib/theme-flags'
import type { Palette } from '../../theme'

/** A theme card's mini preview: page, card, primary button, text lines. */
function Swatch({ palette }: { palette: Palette }) {
  return (
    <View style={[previewStyles.page, { backgroundColor: palette.background, borderColor: palette.border }]}>
      <View style={[previewStyles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <View style={[previewStyles.line, { backgroundColor: palette.textPrimary, width: '70%' }]} />
        <View style={[previewStyles.line, { backgroundColor: palette.textSecondary, width: '45%' }]} />
      </View>
      <View style={previewStyles.row}>
        <View style={[previewStyles.pill, { backgroundColor: palette.primary }]} />
        <View style={[previewStyles.dot, { backgroundColor: palette.primary }]} />
        <View style={[previewStyles.dot, { backgroundColor: palette.danger }]} />
      </View>
    </View>
  )
}

/** The Auto card: left half light, right half dark. */
function AutoSwatch() {
  const light = THEMES.light.palette
  const dark = THEMES.dark.palette
  return (
    <View style={[previewStyles.page, previewStyles.split, { borderColor: light.border }]}>
      <View style={[previewStyles.half, { backgroundColor: light.background }]}>
        <View style={[previewStyles.line, { backgroundColor: light.textPrimary, width: '70%' }]} />
        <View style={[previewStyles.pill, { backgroundColor: light.primary }]} />
      </View>
      <View style={[previewStyles.half, { backgroundColor: dark.background }]}>
        <View style={[previewStyles.line, { backgroundColor: dark.textPrimary, width: '70%' }]} />
        <View style={[previewStyles.pill, { backgroundColor: dark.primary }]} />
      </View>
    </View>
  )
}

export default function AppearanceScreen() {
  const { mode, setMode } = useTheme()
  const { colors, themeName } = useAppTheme()
  const contentStyle = useContentStyle('form')

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: { flex: 1, backgroundColor: colors.background },
        sectionTitle: {
          fontSize: 14,
          fontWeight: '600',
          color: colors.textSecondary,
          textTransform: 'uppercase',
          letterSpacing: 0.5,
          paddingTop: 24,
          paddingBottom: 12,
        },
        grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
        card: {
          width: 168,
          borderRadius: 14,
          padding: 10,
          backgroundColor: colors.surface,
          borderWidth: 2,
          borderColor: colors.border,
        },
        cardSelected: { borderColor: colors.primary },
        labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
        label: { flex: 1, flexShrink: 1, paddingRight: 4, fontSize: 15, fontWeight: '600', color: colors.textPrimary },
        hint: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
        footnote: { fontSize: 13, color: colors.textSecondary, marginTop: 20, lineHeight: 18 },
      }),
    [colors],
  )

  const options: { mode: ThemeMode; label: string; hint: string; preview: React.ReactNode }[] = selectableModes().map(
    (m) => {
      if (m === 'auto') return { mode: m, label: 'Auto', hint: 'Follows the device', preview: <AutoSwatch /> }
      const t = THEMES[m]
      return { mode: m, label: t.label, hint: t.isDark ? 'Dark' : 'Light', preview: <Swatch palette={t.palette} /> }
    },
  )

  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, { paddingBottom: 32 }]}>
      <Text style={styles.sectionTitle}>Theme</Text>
      <View style={styles.grid} accessibilityRole="radiogroup">
        {options.map((o) => {
          const selected = mode === o.mode
          return (
            <TouchableOpacity
              key={o.mode}
              style={[styles.card, selected && styles.cardSelected]}
              onPress={() => setMode(o.mode)}
              accessibilityRole="radio"
              accessibilityLabel={`${o.label} theme`}
              accessibilityHint={o.hint}
              accessibilityState={{ selected }}
              testID={`theme-${o.mode}`}
            >
              {o.preview}
              <View style={styles.labelRow}>
                <Text style={styles.label}>
                  {o.label}
                </Text>
                {selected && <Ionicons name="checkmark-circle" size={20} color={colors.primary} />}
              </View>
              <Text style={styles.hint}>{o.hint}</Text>
            </TouchableOpacity>
          )
        })}
      </View>
      <Text style={styles.footnote}>
        {mode === 'auto'
          ? `Following the device appearance. Showing ${THEMES[themeName].label}.`
          : 'The theme applies immediately and is remembered on this device.'}
      </Text>
    </ScrollView>
  )
}

// Swatch pixels are theme data (each card draws its own palette), so they are
// styled with the palette passed in; only the geometry lives here.
const previewStyles = StyleSheet.create({
  page: { height: 84, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, padding: 8, justifyContent: 'space-between' },
  card: { borderRadius: 6, borderWidth: StyleSheet.hairlineWidth, padding: 6, gap: 4 },
  line: { height: 4, borderRadius: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pill: { width: 32, height: 10, borderRadius: 5 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  split: { flexDirection: 'row', padding: 0, overflow: 'hidden' },
  half: { flex: 1, padding: 8, justifyContent: 'space-between' },
})
