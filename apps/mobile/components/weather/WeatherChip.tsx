import React, { useEffect, useMemo, useState } from 'react'
import { StyleSheet, TouchableOpacity } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useHouseholdToday } from '../../hooks/useHouseholdToday'
import { useWeather, useWeatherRefreshNow } from '../../hooks/useWeather'
import { chipLabel, chipText, todayEntry } from '../../lib/weather/labels'
import { zoneToday } from '../../lib/weather/today'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { ForecastSheet } from './ForecastSheet'
import { WeatherIcon } from './WeatherIcon'

/** The current time, re-read every minute while `on`, so the place's midnight is noticed. */
function useNowEveryMinute(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [on])
  return now
}

/**
 * Today's icon and high/low in the calendar header; tap for the 7 day forecast. "Today" is the date at
 * the forecast's own place (its time zone comes with the forecast), falling back to the household's
 * today for a forecast saved without one. Hidden when weather is off, no place is chosen, or there is
 * no forecast for today and nothing went wrong. When the last update failed it stays, muted: with the
 * saved forecast if it still covers today, or as a "Weather unavailable" chip if it does not.
 */
/** Largest text scale the chip follows, so it stays inside the width the calendar header reserves for it. */
export const CHIP_MAX_FONT_SCALE = 1.4

export function WeatherChip() {
  const { settings, days, fetchedAt, zone, failure } = useWeather()
  const refreshNow = useWeatherRefreshNow()
  const householdToday = useHouseholdToday()
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [open, setOpen] = useState(false)
  const shown = settings.enabled && settings.place !== null && days.length > 0
  const now = useNowEveryMinute(shown)
  const todayKey = zoneToday(zone, now) ?? householdToday
  const today = settings.enabled ? todayEntry(days, todayKey) : null
  const visible = !!settings.place && (today !== null || failure !== null)
  // A chip that goes away takes its sheet with it.
  useEffect(() => {
    if (!visible) setOpen(false)
  }, [visible])
  if (!visible || !settings.place) return null
  const muted = failure !== null
  return (
    <>
      <TouchableOpacity
        style={[styles.chip, muted && styles.muted]}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={today ? `${chipLabel(today)}${muted ? ', not up to date' : ''}` : 'Weather unavailable'}
        accessibilityHint="Opens the 7 day forecast"
      >
        {today ? (
          <>
            <WeatherIcon code={today.code} size={20} color={muted ? colors.textSecondary : accent} />
            <Text style={styles.text} maxFontSizeMultiplier={CHIP_MAX_FONT_SCALE}>{chipText(today)}</Text>
          </>
        ) : (
          <>
            <Ionicons name="cloud-offline-outline" size={20} color={colors.textSecondary} accessible={false} importantForAccessibility="no" accessibilityElementsHidden />
            <Text style={styles.text} maxFontSizeMultiplier={CHIP_MAX_FONT_SCALE}>Weather</Text>
          </>
        )}
      </TouchableOpacity>
      <ForecastSheet
        visible={open}
        onClose={() => setOpen(false)}
        days={days}
        todayKey={todayKey}
        fetchedAt={fetchedAt}
        placeName={settings.place.name}
        failureMessage={failure?.message ?? null}
        onRefresh={refreshNow}
      />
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
    muted: { opacity: 0.6 },
    text: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  })
