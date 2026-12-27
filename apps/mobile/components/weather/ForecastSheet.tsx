import React, { useCallback, useMemo, useState } from 'react'
import { Modal, RefreshControl, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text } from '../ui/Text'
import { SafeAreaView } from 'react-native-safe-area-context'
import { usePresented } from '../../hooks/usePresented'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { ATTRIBUTION_CHANGES, ATTRIBUTION_TEXT, ATTRIBUTION_URL, LICENCE_NAME, LICENCE_URL } from '../../lib/weather/attribution'
import { chipText, conditionText, dayName, dayRowLabel, daysFrom, updatedLabel } from '../../lib/weather/labels'
import type { ForecastDay } from '../../lib/weather/parse'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { openLink } from './openLink'
import { WeatherIcon } from './WeatherIcon'

interface Props {
  visible: boolean
  onClose: () => void
  days: ForecastDay[]
  todayKey: string
  fetchedAt: number | null
  placeName: string
  /** Why the last update failed (a fixed message), or null. Shown as plain text with Try again. */
  failureMessage: string | null
  /** Asks for the forecast now (pull to refresh, Try again). */
  onRefresh: () => Promise<void>
}

/** The 7 day forecast, with the Open-Meteo credit (CC BY 4.0) directly under it. */
export function ForecastSheet({ visible, onClose, days, todayKey, fetchedAt, placeName, failureMessage, onRefresh }: Props) {
  const presented = usePresented(visible)
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { formatDateTime } = useTimeFormat()
  const shown = daysFrom(days, todayKey)
  const [refreshing, setRefreshing] = useState(false)
  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setRefreshing(false)
    }
  }, [onRefresh])

  return (
    <Modal visible={presented} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={styles.title} accessibilityRole="header">Forecast</Text>
            <Text style={styles.place} numberOfLines={1}>{placeName}</Text>
          </View>
          <TouchableOpacity style={styles.close} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close forecast">
            <Text style={[styles.closeText, { color: accent }]}>Done</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
          {failureMessage !== null && (
            <View style={styles.failure} accessibilityLiveRegion="polite">
              <Text style={styles.failureText}>
                The forecast could not be updated. {failureMessage}
                {shown.length > 0 ? ' This is the last forecast that was saved.' : ''}
              </Text>
              <TouchableOpacity style={styles.retry} onPress={() => void refresh()} disabled={refreshing} accessibilityRole="button" accessibilityLabel="Try again to update the forecast">
                <Text style={[styles.linkText, { color: accent }]}>Try again</Text>
              </TouchableOpacity>
            </View>
          )}
          {shown.length === 0 ? (
            <Text style={styles.empty}>No forecast is saved for today. Connect to the internet and open the app again.</Text>
          ) : (
            shown.map((day) => (
              <View key={day.date} style={styles.row} accessible accessibilityLabel={dayRowLabel(day, todayKey)}>
                <Text style={styles.day}>{dayName(day.date, todayKey)}</Text>
                <WeatherIcon code={day.code} size={24} color={accent} />
                <Text style={styles.condition} numberOfLines={1}>{conditionText(day.code)}</Text>
                <Text style={styles.temps}>{chipText(day)}</Text>
              </View>
            ))
          )}
          {fetchedAt !== null && <Text style={styles.updated}>{updatedLabel(fetchedAt, (d) => formatDateTime(d))}</Text>}
          <TouchableOpacity
            style={styles.link}
            onPress={() => openLink(ATTRIBUTION_URL)}
            accessibilityRole="link"
            accessibilityLabel={`${ATTRIBUTION_TEXT}. Opens open-meteo.com`}
          >
            <Text style={[styles.linkText, { color: accent }]}>{ATTRIBUTION_TEXT}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.link}
            onPress={() => openLink(LICENCE_URL)}
            accessibilityRole="link"
            accessibilityLabel={`Data licence ${LICENCE_NAME}. Opens the licence`}
          >
            <Text style={[styles.linkText, { color: accent }]}>Data licence: {LICENCE_NAME}</Text>
          </TouchableOpacity>
          <Text style={styles.changes}>{ATTRIBUTION_CHANGES}</Text>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
    headerText: { flex: 1 },
    title: { fontSize: 18, fontWeight: '700', color: colors.textPrimary },
    place: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
    close: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    closeText: { fontSize: 16, fontWeight: '600' },
    content: { padding: 16, paddingBottom: 32 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: MIN_TAP_TARGET, borderBottomWidth: 1, borderBottomColor: colors.border },
    day: { width: 96, fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    condition: { flex: 1, fontSize: 15, color: colors.textSecondary },
    temps: { fontSize: 16, fontWeight: '600', color: colors.textPrimary, minWidth: 72, textAlign: 'right' },
    empty: { fontSize: 15, color: colors.textSecondary, paddingVertical: 16 },
    failure: { paddingVertical: 8 },
    failureText: { fontSize: 14, color: colors.textSecondary },
    retry: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
    changes: { fontSize: 12, color: colors.textSecondary, marginTop: 4 },
    updated: { fontSize: 13, color: colors.textSecondary, marginTop: 16 },
    link: { minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    linkText: { fontSize: 14, textDecorationLine: 'underline' },
  })
