import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { StyleSheet, TouchableOpacity } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useHouseholdToday } from '../../hooks/useHouseholdToday'
import { useWeather, useWeatherRefreshNow, type WeatherView } from '../../hooks/useWeather'
import { textWidth } from '../../lib/today/text-width'
import { chipLabel, chipText, todayEntry } from '../../lib/weather/labels'
import type { ForecastDay } from '../../lib/weather/parse'
import { zoneToday } from '../../lib/weather/today'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { TodayText } from '../today/TodayText'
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

/** Largest text scale the chip follows, so it stays inside the width the calendar header reserves for it. */
export const CHIP_MAX_FONT_SCALE = 1.4

/** Font size and icon size on the Today screen before text scaling, and what both are multiplied by in the end. */
export interface WallLook {
  icon: number
  text: number
  factor: number
}

const BAR_ICON = 20
const CHIP_GAP = 6
const CHIP_PADDING = 10

/** How wide the chip is on the Today screen, near enough to give the date the rest of the header. */
export function wallChipWidth(day: ForecastDay, look: WallLook): number {
  return 2 * CHIP_PADDING + CHIP_GAP + (look.icon + textWidth(chipText(day), look.text)) * look.factor
}

export interface Forecast {
  weather: WeatherView
  todayKey: string
  /** The saved forecast for today, or null: weather off, no place, or none that covers today. */
  today: ForecastDay | null
}

const forecastFor = (weather: WeatherView, todayKey: string): Forecast => ({
  weather,
  todayKey,
  today: weather.settings.enabled ? todayEntry(weather.days, todayKey) : null,
})

/**
 * The forecast on the Today screen, by the screen's own clock: no timer, and drawn again only when the day at the
 * forecast's place changes. `householdToday` stands in for a forecast saved without a zone.
 */
export function useWallForecast(clock: { minute(): number; subscribeMinute(listener: () => void): () => void }, householdToday: string): Forecast {
  const weather = useWeather()
  const todayKey = useSyncExternalStore(clock.subscribeMinute, () => zoneToday(weather.zone, clock.minute()) ?? householdToday)
  return forecastFor(weather, todayKey)
}

/**
 * Today's icon and high/low in the calendar header; tap for the 7 day forecast. "Today" is the date at
 * the forecast's own place (its time zone comes with the forecast), falling back to the household's
 * today for a forecast saved without one. Hidden when weather is off, no place is chosen, or there is
 * no forecast for today and nothing went wrong. When the last update failed it stays, muted: with the
 * saved forecast if it still covers today, or as a "Weather unavailable" chip if it does not.
 */
export function WeatherChip() {
  const weather = useWeather()
  const householdToday = useHouseholdToday()
  const now = useNowEveryMinute(weather.settings.enabled && weather.settings.place !== null && weather.days.length > 0)
  const forecast = forecastFor(weather, zoneToday(weather.zone, now) ?? householdToday)
  return <Chip forecast={forecast} shown={forecast.today !== null || weather.failure !== null} />
}

/**
 * The larger chip of the Today screen (docs/specs/today-screen.md 3.3). Muted like the calendar's when the last update
 * failed, but absent without a forecast for today: the date gets the space.
 */
export function WallWeatherChip({ forecast, look }: { forecast: Forecast; look: WallLook }) {
  return <Chip forecast={forecast} shown={forecast.today !== null} look={look} />
}

/** The chip and its sheet; `look` is the Today screen's, without it the calendar header's. */
function Chip({ forecast: { weather, todayKey, today }, shown, look }: { forecast: Forecast; shown: boolean; look?: WallLook }) {
  const { settings, days, fetchedAt, failure } = weather
  const refreshNow = useWeatherRefreshNow()
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [open, setOpen] = useState(false)
  const visible = !!settings.place && shown
  // A chip that goes away takes its sheet with it.
  useEffect(() => {
    if (!visible) setOpen(false)
  }, [visible])
  if (!visible || !settings.place) return null
  const muted = failure !== null
  const iconSize = look ? Math.round(look.icon * look.factor) : BAR_ICON
  const words = (text: string) =>
    look ? (
      <TodayText tone={muted ? 'textSecondary' : 'textPrimary'} style={[styles.wallText, { fontSize: look.text }]}>{text}</TodayText>
    ) : (
      <Text style={muted ? [styles.text, styles.mutedText] : styles.text} maxFontSizeMultiplier={CHIP_MAX_FONT_SCALE}>{text}</Text>
    )
  return (
    <>
      <TouchableOpacity
        style={[styles.chip, look && styles.wallChip]}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={today ? `${chipLabel(today)}${muted ? ', not up to date' : ''}` : 'Weather unavailable'}
        accessibilityHint="Opens the 7 day forecast"
      >
        {today ? (
          <>
            <WeatherIcon code={today.code} size={iconSize} color={muted ? colors.textSecondary : accent} />
            {words(chipText(today))}
          </>
        ) : (
          <>
            <Ionicons name="cloud-offline-outline" size={iconSize} color={colors.textSecondary} accessible={false} importantForAccessibility="no" accessibilityElementsHidden />
            {words('Weather')}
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

export const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: CHIP_GAP,
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      paddingHorizontal: CHIP_PADDING,
      borderRadius: 8,
      backgroundColor: colors.surfaceSecondary,
    },
    wallChip: { borderRadius: 12 },
    wallText: { fontWeight: '600' },
    text: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
    // Out of date: by colour, not by opacity, which left too little contrast in the light themes.
    mutedText: { color: colors.textSecondary },
  })
