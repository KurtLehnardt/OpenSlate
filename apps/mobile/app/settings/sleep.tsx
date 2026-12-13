import React, { useCallback, useMemo, useState } from 'react'
import { View, Text, Switch, TouchableOpacity, StyleSheet, ScrollView, Alert } from 'react-native'
import { useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useAdminGate } from '../../hooks/useAdminGate'
import { useSleepSettings } from '../../hooks/useSleepSettings'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { requireAdminAccess } from '../../lib/pin-guard'
import { SLEEP_HINT_TEXT, SLEEP_MINUTE_STEPS, WEEKDAY_LABELS, describeSleepWindow, setTimeOfDay, splitTimeOfDay, toggleWeekday } from '../../lib/screensaver/sleep-form'
import type { SleepPatch } from '../../lib/screensaver/sleep-persist'
import { useAppTheme, type Palette } from '../../theme'

const HOURS = Array.from({ length: 24 }, (_, h) => h)
const WEEKDAY_ORDER = [0, 1, 2, 3, 4, 5, 6]

/**
 * Display sleep mode settings (device-level, kv; #174). An admin area like the
 * screensaver settings: with a parental PIN set, entering asks for it and each
 * change re-checks it. Times are in the household timezone.
 */
export default function SleepSettingsScreen() {
  const router = useRouter()
  const { allowed } = useAdminGate('Sleep mode settings')
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const { household } = useHousehold()
  const { settings, loading, update } = useSleepSettings()
  const { formatHour: hourLabel, formatHHmm } = useTimeFormat()
  const [saving, setSaving] = useState(false)

  const change = useCallback(
    async (patch: SleepPatch) => {
      if (!(await requireAdminAccess('Change sleep mode settings'))) return
      setSaving(true)
      try {
        await update(patch)
      } catch (err) {
        Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
      } finally {
        setSaving(false)
      }
    },
    [update]
  )

  if (!allowed || loading) return <View style={styles.container} />

  const chip = (label: string, selected: boolean, onPress: () => void, key: string, hint?: string, disabled = false, role: 'radio' | 'checkbox' = 'radio') => (
    <TouchableOpacity
      key={key}
      style={[styles.chip, selected && { backgroundColor: accent }, disabled && styles.chipDisabled]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={role === 'radio' ? { selected, disabled } : { checked: selected, disabled }}
    >
      <Text style={[styles.chipText, selected && { color: colors.textOnAccent }]}>{label}</Text>
    </TouchableOpacity>
  )

  const timePicker = (title: string, field: 'bedtime' | 'wakeTime') => {
    const { hour, minute } = splitTimeOfDay(settings[field])
    return (
      <>
        <Text style={[styles.sectionTitle, styles.spaced]}>{title}</Text>
        <Text style={styles.subLabel}>Hour</Text>
        <View style={styles.chipRow} accessibilityRole="radiogroup">
          {HOURS.map((h) =>
            chip(hourLabel(h), hour === h, () => void change((cur) => ({ [field]: setTimeOfDay(cur[field], { hour: h }) })), `${field}-h-${h}`, `${title} hour`, !settings.enabled)
          )}
        </View>
        <Text style={[styles.subLabel, styles.spaced]}>Minutes</Text>
        <View style={styles.chipRow} accessibilityRole="radiogroup">
          {SLEEP_MINUTE_STEPS.map((m) =>
            chip(`:${String(m).padStart(2, '0')}`, minute === m, () => void change((cur) => ({ [field]: setTimeOfDay(cur[field], { minute: m }) })), `${field}-m-${m}`, `${title} minutes`, !settings.enabled)
          )}
        </View>
      </>
    )
  }

  const summary = describeSleepWindow(settings, formatHHmm)

  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]}>
      <View style={styles.section}>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.label}>Enable sleep mode</Text>
            <Text style={styles.hint}>Darken the screen between bedtime and wake time.</Text>
          </View>
          <Switch value={settings.enabled} onValueChange={(enabled) => void change({ enabled })} disabled={saving} accessibilityLabel="Enable sleep mode" />
        </View>
        <Text style={styles.hint}>{SLEEP_HINT_TEXT}</Text>
      </View>

      <View style={[styles.section, !settings.enabled && styles.dimmed]}>
        {timePicker('Bedtime', 'bedtime')}
        {timePicker('Wake time', 'wakeTime')}
        <Text style={[styles.hint, styles.spaced]}>{summary}</Text>
        <Text style={styles.hint}>
          {household?.timezone ? `Times are in the household timezone (${household.timezone}).` : 'Times are in the household timezone.'}
        </Text>

        <Text style={[styles.sectionTitle, styles.spaced]}>Nights</Text>
        <View style={styles.chipRow}>
          {WEEKDAY_ORDER.map((d) =>
            chip(
              WEEKDAY_LABELS[d],
              settings.days.includes(d),
              () => void change((cur) => ({ days: toggleWeekday(cur.days, d) })),
              `day-${d}`,
              'A night starts on this day',
              settings.days.length === 1 && settings.days.includes(d),
              'checkbox'
            )
          )}
        </View>
        <Text style={styles.hint}>The night belongs to the day its bedtime falls on.</Text>

        <View style={[styles.row, styles.spaced]}>
          <View style={styles.rowText}>
            <Text style={styles.label}>Show a dim clock</Text>
            <Text style={styles.hint}>A small clock that moves slowly, so no pixel stays lit.</Text>
          </View>
          <Switch value={settings.showClock} onValueChange={(showClock) => void change({ showClock })} disabled={saving} accessibilityLabel="Show a dim clock" />
        </View>
      </View>

      <TouchableOpacity onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Done" style={styles.done}>
        <Text style={[styles.doneText, { color: accent }]}>Done</Text>
      </TouchableOpacity>
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: 20, paddingBottom: 40 },
    section: {
      backgroundColor: colors.surface,
      borderRadius: 12,
      padding: 16,
      marginBottom: 16,
      shadowColor: colors.black,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 4,
      elevation: 2,
    },
    dimmed: { opacity: 0.6 },
    sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, marginBottom: 12 },
    spaced: { marginTop: 20 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, gap: 12 },
    rowText: { flex: 1 },
    label: { fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    subLabel: { fontSize: 13, color: colors.textSecondary, marginBottom: 8 },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 6 },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 20,
      backgroundColor: colors.surfaceSecondary,
      minHeight: 44,
      justifyContent: 'center',
    },
    chipDisabled: { opacity: 0.35 },
    chipText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
    done: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    doneText: { fontSize: 16, fontWeight: '600' },
  })
