import React, { useMemo } from 'react'
import { View, ScrollView, StyleSheet, TouchableOpacity } from 'react-native'
import { Text } from '../../components/ui/Text'
import { useLocalSearchParams } from 'expo-router'
import { useQuery } from '@tanstack/react-query'
import { useHousehold } from '../../contexts/HouseholdContext'
import { externalToCalendarEvent } from '../../lib/external-calendar/to-calendar-event'
import { findIcsEvent } from '../../lib/external-calendar/ics/find'
import { icsProvider } from '../../lib/external-calendar/providers'
import { ScreenContainer } from '../../components/layout/ScreenContainer'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { EXTERNAL_DETAIL_NOTE, describeExternalWhen } from '../../lib/external-calendar/detail'
import { useAppTheme, readableOnLoose, type Palette } from '../../theme'
import { resolveEventColor } from '../../lib/event-colors'
import { useLeaveScreen } from '../../components/layout/useLeaveScreen'
import { homePath } from '../../lib/shell/route'

/**
 * Read-only detail of an event from a calendar the household subscribes to. It
 * has no edit or delete controls. The route carries only the event's key, which
 * names the subscription, the event and its start; the event is read again from
 * the saved copy.
 */
export default function ExternalEventDetailScreen() {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const timeFmt = useTimeFormat()
  const { key } = useLocalSearchParams<{ key?: string }>()
  const { timezone, members, startOnToday } = useHousehold()
  const { leave, header } = useLeaveScreen(homePath(startOnToday), startOnToday ? 'Shows Today' : 'Shows the calendar')
  // The route carries only the key (never an address or anything about the event); the event is read again from the saved copy.
  const { data: found = null } = useQuery({
    queryKey: ['external-event', key],
    enabled: !!key,
    queryFn: () => findIcsEvent(icsProvider, key!),
  })
  // Outside the query, so a new time zone or member name shows without reading the event again.
  const event = useMemo(() => (found ? externalToCalendarEvent(found, { tz: timezone, members }) : null), [found, timezone, members])

  if (!event) {
    return (
      <View style={styles.empty}>
        {header}
        <Text style={styles.emptyText}>This event is no longer available. Open it from the calendar again.</Text>
        <TouchableOpacity style={styles.button} onPress={leave} accessibilityRole="button" accessibilityLabel="Go back">
          <Text style={styles.buttonText}>Go back</Text>
        </TouchableOpacity>
      </View>
    )
  }

  const color = resolveEventColor({ color_override: event.color_override }, colors.primary)
  const when = describeExternalWhen(event, (hhmm) => timeFmt.formatHHmm(hhmm))

  return (
    <View style={styles.container}>
      {header}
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
