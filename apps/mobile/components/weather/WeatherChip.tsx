import React, { useMemo, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity } from 'react-native'
import { useHouseholdToday } from '../../hooks/useHouseholdToday'
import { useWeather } from '../../hooks/useWeather'
import { chipLabel, chipText, todayEntry } from '../../lib/weather/labels'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { ForecastSheet } from './ForecastSheet'
import { WeatherIcon } from './WeatherIcon'

/**
 * Today's icon and high/low in the calendar header; tap for the 7 day forecast. Hidden when weather is
 * off, no place is chosen, or there is no forecast for today (nothing saved yet, or an old one).
 */
export function WeatherChip() {
  const { settings, days, fetchedAt } = useWeather()
  const todayKey = useHouseholdToday()
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [open, setOpen] = useState(false)
  const today = settings.enabled ? todayEntry(days, todayKey) : null
  if (!today || !settings.place) return null
  return (
    <>
      <TouchableOpacity
        style={styles.chip}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={chipLabel(today)}
        accessibilityHint="Opens the 7 day forecast"
      >
        <WeatherIcon code={today.code} size={20} color={accent} />
        <Text style={styles.text}>{chipText(today)}</Text>
      </TouchableOpacity>
      <ForecastSheet visible={open} onClose={() => setOpen(false)} days={days} todayKey={todayKey} fetchedAt={fetchedAt} placeName={settings.place.name} />
    </>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      paddingHorizontal: 10,
      borderRadius: 8,
      backgroundColor: colors.surfaceSecondary,
    },
    text: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  })
