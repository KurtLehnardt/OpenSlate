import React, { useMemo } from 'react'
import { View, TouchableOpacity, StyleSheet, ScrollView } from 'react-native'
import { Text } from '../../components/ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useTheme } from '../../contexts/ThemeContext'
import { TextSizeSettings } from '../../components/settings/TextSizeSettings'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { THEMES, useAppTheme, MIN_TAP_TARGET, type ThemeMode } from '../../theme'
import { TIME_FORMAT_CHOICES } from '../../lib/dates'
import { ToggleRow } from '../../components/ui/ToggleRow'
import { useCountdownsAlways } from '../../hooks/useCountdowns'
import { useCelebrationLevel } from '../../hooks/useCelebrationLevel'
import { CELEBRATION_CHOICES } from '../../lib/chore-celebration'
import { useCalendarDisplay, useSetCalendarDisplay } from '../../hooks/useCalendarDisplay'
import { WEEK_START_CHOICES } from '../../lib/calendar-display'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { logError } from '../../lib/logger'
import { rescheduleNotifications } from '../../hooks/useNotificationScheduler'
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
  const { preference: timeFormat, setPreference: setTimeFormat, formatTime } = useTimeFormat()
  const { always: countdownsAlways, setAlways: setCountdownsAlways } = useCountdownsAlways()
  const { level: celebrations, setLevel: setCelebrations } = useCelebrationLevel()
  const calendar = useCalendarDisplay()
  const setCalendar = useSetCalendarDisplay()
  // The current time in the chosen format, so Automatic shows what it resolves to on this device.
  const sampleTime = formatTime(new Date())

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
        toggle: { paddingHorizontal: 16, paddingVertical: 8 },
        subTitle: { fontSize: 16, fontWeight: '600', color: colors.textPrimary, paddingBottom: 8 },
        toggles: { marginTop: 12 },
        choiceRowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
        choiceText: { flex: 1, paddingRight: 8 },
        choiceLabel: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
        choiceExample: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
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
          : 'The theme applies immediately, to this device only.'}
      </Text>

      <TextSizeSettings />

      <Text style={styles.sectionTitle} accessibilityRole="header">
        Time format
      </Text>
      <View style={styles.choices} accessibilityRole="radiogroup">
        {TIME_FORMAT_CHOICES.map((c, i) => {
          const selected = timeFormat === c.value
          return (
            <TouchableOpacity
              key={c.value}
              style={[styles.choiceRow, i > 0 && styles.choiceRowBorder]}
              onPress={() => {
                // Pending reminders carry the time in their text: rewrite them in the new format.
                setTimeFormat(c.value)
                  .then(() => rescheduleNotifications())
                  .catch((err) => logError('notifications', err, { step: 'reschedule' }))
              }}
              accessibilityRole="radio"
              accessibilityLabel={`${c.label} time, ${c.example}`}
              accessibilityState={{ selected }}
              testID={`time-format-${c.value}`}
            >
              <View style={styles.choiceText}>
                <Text style={styles.choiceLabel}>{c.label}</Text>
                <Text style={styles.choiceExample}>{c.example}</Text>
              </View>
              {selected && <Ionicons name="checkmark-circle" size={22} color={colors.primary} />}
            </TouchableOpacity>
          )
        })}
      </View>
      <Text style={styles.footnote} accessibilityLiveRegion="polite">
        {`It is ${sampleTime} now. Calendar, tasks, meals and the screensaver clock use this format on this device. Automatic follows the device region settings.`}
      </Text>

      <Text style={styles.sectionTitle} accessibilityRole="header">
        Calendar
      </Text>
      <Text style={styles.subTitle}>Week starts on</Text>
      <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel="Week starts on">
        {WEEK_START_CHOICES.map((c, i) => {
          const selected = calendar.weekStart === c.value
          return (
            <TouchableOpacity
              key={c.label}
              style={[styles.choiceRow, i > 0 && styles.choiceRowBorder]}
              onPress={() => void setCalendar({ weekStart: c.value })}
              accessibilityRole="radio"
              accessibilityLabel={`Week starts on: ${c.label}${c.detail ? `. ${c.detail}` : ''}`}
              accessibilityState={{ selected }}
              testID={`week-start-${c.value ?? 'usual'}`}
            >
              <View style={styles.choiceText}>
                <Text style={styles.choiceLabel}>{c.label}</Text>
                {c.detail ? <Text style={styles.choiceExample}>{c.detail}</Text> : null}
              </View>
              {selected && <Ionicons name="checkmark-circle" size={22} color={colors.primary} />}
            </TouchableOpacity>
          )
        })}
      </View>
      <View style={[styles.choices, styles.toggles]}>
        <View style={styles.toggle}>
          <ToggleRow
            label="Dim past events"
            hint="Events that have ended are fainter."
            value={calendar.dimPast}
            onValueChange={(dimPast) => void setCalendar({ dimPast })}
          />
        </View>
        <View style={[styles.toggle, styles.choiceRowBorder]}>
          <ToggleRow
            label="Shade weekends"
            hint="Saturdays and Sundays have a light background on the calendar."
            value={calendar.shadeWeekends}
            onValueChange={(shadeWeekends) => void setCalendar({ shadeWeekends })}
          />
        </View>
      </View>
      <Text style={styles.footnote}>For this device. Repeating events and chores keep their days.</Text>

      <Text style={styles.sectionTitle} accessibilityRole="header">
        Celebrations
      </Text>
      <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel="Celebrations">
        {CELEBRATION_CHOICES.map((c, i) => {
          const selected = celebrations === c.value
          return (
            <TouchableOpacity
              key={c.value}
              style={[styles.choiceRow, i > 0 && styles.choiceRowBorder]}
              onPress={() => void setCelebrations(c.value)}
              accessibilityRole="radio"
              accessibilityLabel={`Celebrations: ${c.label}. ${c.detail}`}
              accessibilityState={{ selected }}
              testID={`celebrations-${c.value}`}
            >
              <View style={styles.choiceText}>
                <Text style={styles.choiceLabel}>{c.label}</Text>
                <Text style={styles.choiceExample}>{c.detail}</Text>
              </View>
              {selected && <Ionicons name="checkmark-circle" size={22} color={colors.primary} />}
            </TouchableOpacity>
          )
        })}
      </View>
      <Text style={styles.footnote}>For chores ticked on this device.</Text>

      <Text style={styles.sectionTitle} accessibilityRole="header">
        Countdowns
      </Text>
      <View style={[styles.choices, styles.toggle]}>
        <ToggleRow
          label="Always show countdowns"
          hint="Also on the chore wall display and the screensaver."
          value={countdownsAlways}
          onValueChange={(on) => void setCountdownsAlways(on)}
        />
      </View>
      <Text style={styles.footnote}>
        The top of the calendar shows the next countdowns in any case. Turn on &quot;Show countdown&quot; in an event to add one.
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
