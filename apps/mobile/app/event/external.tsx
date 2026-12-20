import React, { useMemo } from 'react'
import { View, Text, ScrollView, StyleSheet, TouchableOpacity } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useQuery } from '@tanstack/react-query'
import { useHousehold } from '../../contexts/HouseholdContext'
import { externalToCalendarEvent } from '../../lib/external-calendar/convert'
import { parseIcsKey } from '../../lib/external-calendar/ics/key'
import { icsProvider } from '../../lib/external-calendar/providers'
import { ScreenContainer } from '../../components/layout/ScreenContainer'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { getSelectedExternalEvent } from '../../lib/external-calendar/selection'
import { EXTERNAL_DETAIL_NOTE, describeExternalWhen } from '../../lib/external-calendar/detail'
import { useAppTheme, readableOnLoose, type Palette } from '../../theme'
import { resolveEventColor } from '../../lib/event-colors'

/**
 * Read-only detail of an event from a calendar the household subscribes to. It
 * has no edit or delete controls. The event is handed over in memory
 * (lib/external-calendar/selection.ts), never in the route.
 */
export default function ExternalEventDetailScreen() {
  const router = useRouter()
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const timeFmt = useTimeFormat()
  const { key } = useLocalSearchParams<{ key?: string }>()
  const { timezone, members } = useHousehold()
  const selected = getSelectedExternalEvent()
  // The route carries only the key; read the event again from the saved copy when it was not handed over in memory.
  const { data: resolved } = useQuery({
    queryKey: ['external-event', key],
    enabled: !!key && selected?.external.key !== key,
    queryFn: async () => {
      const parts = key ? parseIcsKey(key) : null
      if (!parts) return null
      const start = new Date(parts.startISO)
      const found = (await icsProvider.list({ start, end: new Date(start.getTime() + 1) })).find((e) => e.key === key)
      return found ? externalToCalendarEvent(found, { timezone, members }) : null
    },
  })
  const event = selected && (!key || selected.external.key === key) ? selected : (resolved ?? null)

  if (!event) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>This event is no longer available. Open it from the calendar again.</Text>
        <TouchableOpacity style={styles.button} onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Go back">
          <Text style={styles.buttonText}>Go back</Text>
        </TouchableOpacity>
      </View>
    )
  }

  const color = resolveEventColor({ color_override: event.color_override }, colors.primary)
  const when = describeExternalWhen(event, (hhmm) => timeFmt.formatHHmm(hhmm))

  return (
    <View style={styles.container}>
      <ScreenContainer variant="form" style={styles.content}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={[styles.banner, { backgroundColor: color }]}>
            <Text style={[styles.bannerTitle, { color: readableOnLoose(color) }]} accessibilityRole="header">
              {event.title}
            </Text>
          </View>

          <View style={styles.section} accessible accessibilityLabel={`Date, ${when.date}`}>
            <Text style={styles.label}>Date</Text>
            <Text style={styles.value}>{when.date}</Text>
          </View>
          <View style={styles.section} accessible accessibilityLabel={`Time, ${when.time}`}>
            <Text style={styles.label}>Time</Text>
            <Text style={styles.value}>{when.time}</Text>
          </View>
          {event.location ? (
            <View style={styles.section}>
              <Text style={styles.label}>Location</Text>
              <Text style={styles.value}>{event.location}</Text>
            </View>
          ) : null}
          {event.assignees && event.assignees.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.label}>For</Text>
              <Text style={styles.value}>{event.assignees.map((a) => a.name).join(', ')}</Text>
            </View>
          ) : null}
          {event.description ? (
            <View style={styles.section}>
              <Text style={styles.label}>Notes</Text>
              <Text style={styles.notes} selectable>
                {event.description}
              </Text>
            </View>
          ) : null}
          <View style={styles.section} accessible accessibilityLabel={`Calendar, ${event.external.sourceName}. ${EXTERNAL_DETAIL_NOTE}`}>
            <Text style={styles.label}>Calendar</Text>
            <View style={styles.sourceRow}>
              <View style={[styles.dot, { backgroundColor: color }]} />
              <Text style={styles.value}>{event.external.sourceName}</Text>
            </View>
            <Text style={styles.note}>{EXTERNAL_DETAIL_NOTE}</Text>
          </View>
        </ScrollView>
      </ScreenContainer>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    content: { paddingHorizontal: 0, backgroundColor: colors.surface },
    scrollContent: { paddingBottom: 40 },
    empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.surface },
    emptyText: { fontSize: 16, color: colors.textSecondary, textAlign: 'center', marginBottom: 16 },
    button: { backgroundColor: colors.primary, borderRadius: 8, paddingHorizontal: 20, paddingVertical: 10, minHeight: 44, justifyContent: 'center' },
    buttonText: { color: colors.textOnAccent, fontSize: 15, fontWeight: '600' },
    banner: { paddingHorizontal: 20, paddingVertical: 24, paddingTop: 16 },
    bannerTitle: { fontSize: 24, fontWeight: '700' },
    section: { paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderLight },
    label: { fontSize: 12, fontWeight: '600', color: colors.textTertiary, marginBottom: 4, textTransform: 'uppercase' },
    value: { fontSize: 16, color: colors.textPrimary },
    notes: { fontSize: 15, color: colors.textSecondary, lineHeight: 22 },
    sourceRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    dot: { width: 12, height: 12, borderRadius: 6 },
    note: { fontSize: 13, color: colors.textSecondary, marginTop: 6 },
  })
