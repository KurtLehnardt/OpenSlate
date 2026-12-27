import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Switch, TouchableOpacity, View } from 'react-native'
import { Text, TextInput } from '../../components/ui/Text'
import { useQueryClient } from '@tanstack/react-query'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { openLink } from '../../components/weather/openLink'
import { getWeatherClient } from '../../components/weather/weatherRuntime'
import { useAdminGate } from '../../hooks/useAdminGate'
import { WEATHER_KEY, useWeather } from '../../hooks/useWeather'
import { getDb } from '../../lib/db/client'
import { logError } from '../../lib/logger'
import { requireAdminAccess } from '../../lib/pin-guard'
import { ATTRIBUTION_CHANGES, ATTRIBUTION_TEXT, ATTRIBUTION_URL, LICENCE_NAME, LICENCE_URL } from '../../lib/weather/attribution'
import type { Place } from '../../lib/weather/place'
import { canSearch, saveWeatherSettings, type WeatherSettings } from '../../lib/weather/settings'
import type { TempUnit } from '../../lib/weather/units'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'

const UNIT_CHOICES: { key: TempUnit | null; label: string; spoken: string }[] = [
  { key: null, label: 'Automatic', spoken: 'Automatic, follows your region' },
  { key: 'f', label: '°F', spoken: 'Fahrenheit' },
  { key: 'c', label: '°C', spoken: 'Celsius' },
]

/**
 * Settings > Weather. Off by default. Turning it on and choosing a town makes the app ask Open-Meteo
 * (no account, no key) for the forecast of that place: the rounded coordinates go from this device to
 * Open-Meteo, never through a server of ours. There is no device location. The town you type is sent
 * only when you tap Search.
 */
export default function WeatherSettingsScreen() {
  const { allowed } = useAdminGate('Weather settings')
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const queryClient = useQueryClient()
  const { settings } = useWeather()
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<Place[] | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  useEffect(() => () => abortRef.current?.abort(), [])

  const save = useCallback(
    async (next: WeatherSettings) => {
      if (!(await requireAdminAccess('Change weather settings'))) return false
      try {
        queryClient.setQueryData(WEATHER_KEY, (old: { settings: WeatherSettings; cache: unknown } | undefined) => ({ cache: old?.cache ?? null, settings: next }))
        await saveWeatherSettings(await getDb(), next)
        return true
      } catch (err) {
        logError('weather', err, { op: 'save' })
        await queryClient.invalidateQueries({ queryKey: WEATHER_KEY })
        Alert.alert('Could not save', 'Please try again.')
        return false
      }
    },
    [queryClient]
  )

  const search = useCallback(async () => {
    if (!canSearch(settings, query)) return
    abortRef.current?.abort()
    const abort = new AbortController()
    abortRef.current = abort
    setSearching(true)
    setSearchError(null)
    try {
      const r = await getWeatherClient().searchPlaces(query, { signal: abort.signal })
      if (abort.signal.aborted) return
      if (r.ok) {
        setResults(r.places)
        if (r.places.length === 0) setSearchError('No place found. Try the town name with its region, or a postal code.')
      } else {
        setResults(null)
        setSearchError(r.message)
      }
    } catch (err) {
      logError('weather', err, { op: 'search' })
      setResults(null)
      setSearchError('The search did not work. Try again.')
    } finally {
      // Only the latest search owns the spinner: an older one that was cancelled must not switch it off.
      if (abortRef.current === abort) setSearching(false)
    }
  }, [query, settings])

  const choose = useCallback(
    async (place: Place) => {
      if (await save({ ...settings, place })) {
        setResults(null)
        setQuery('')
        setSearchError(null)
      }
    },
    [save, settings]
  )

  if (!allowed) return <View style={styles.container} />

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, contentStyle]} keyboardShouldPersistTaps="handled">
      <View style={styles.section}>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.label}>Show weather</Text>
            <Text style={styles.hint}>
              Adds today's forecast to the Calendar. Off by default. When it is on, the coordinates of your chosen place, rounded to about 1 km,
              are sent from this device to Open-Meteo, a free weather service with no account. Open-Meteo also sees this device's IP address.
              Nothing goes through OpenSlate or its developer. The app does not use your device's location.
            </Text>
          </View>
          <Switch
            value={settings.enabled}
            onValueChange={(enabled) => void save({ ...settings, enabled })}
            trackColor={{ true: accent, false: colors.border }}
            accessibilityLabel="Show weather"
            accessibilityHint="Turns the weather forecast on or off"
          />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.label}>Place</Text>
        <Text style={styles.value} accessibilityLabel={settings.place ? `Chosen place: ${settings.place.name}` : 'No place chosen'}>
          {settings.place ? settings.place.name : 'No place chosen'}
        </Text>
        <Text style={styles.hint}>Type a town or postal code and tap Search. The text is sent to Open-Meteo only when you tap Search.</Text>
        <View style={styles.searchRow}>
          <TextInput
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => void search()}
            returnKeyType="search"
            autoCapitalize="words"
            autoCorrect={false}
            placeholder="Town or postal code"
            placeholderTextColor={colors.placeholder}
            accessibilityLabel="Town or postal code"
            maxLength={100}
          />
          <TouchableOpacity
            style={[styles.button, { backgroundColor: accent }, (searching || !canSearch(settings, query)) && styles.dim]}
            onPress={() => void search()}
            disabled={searching || !canSearch(settings, query)}
            accessibilityRole="button"
            accessibilityLabel="Search for this place"
          >
            {searching ? <ActivityIndicator color={colors.textOnAccent} /> : <Text style={[styles.buttonText, { color: colors.textOnAccent }]}>Search</Text>}
          </TouchableOpacity>
        </View>
        {!settings.enabled && <Text style={styles.hint}>Turn on Show weather to search</Text>}
        {searchError && <Text style={styles.error} accessibilityLiveRegion="polite">{searchError}</Text>}
        {results?.map((p) => (
          <TouchableOpacity key={`${p.name}|${p.lat}|${p.lon}`} style={styles.result} onPress={() => void choose(p)} accessibilityRole="button" accessibilityLabel={`Use ${p.name}`}>
            <Text style={styles.resultText}>{p.name}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.section}>
        <Text style={styles.label}>Temperature</Text>
        <View style={styles.units}>
          {UNIT_CHOICES.map((u) => {
            const selected = settings.unit === u.key
            return (
              <TouchableOpacity
                key={u.label}
                style={[styles.unit, selected && { backgroundColor: accent }]}
                onPress={() => void save({ ...settings, unit: u.key })}
                accessibilityRole="button"
                accessibilityLabel={u.spoken}
                accessibilityState={{ selected }}
              >
                <Text style={[styles.unitText, selected && { color: colors.textOnAccent }]}>{u.label}</Text>
              </TouchableOpacity>
            )
          })}
        </View>
      </View>

      <View style={styles.section}>
        <TouchableOpacity style={styles.link} onPress={() => openLink(ATTRIBUTION_URL)} accessibilityRole="link" accessibilityLabel={`${ATTRIBUTION_TEXT}. Opens open-meteo.com`}>
          <Text style={[styles.linkText, { color: accent }]}>{ATTRIBUTION_TEXT}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.link} onPress={() => openLink(LICENCE_URL)} accessibilityRole="link" accessibilityLabel={`Data licence ${LICENCE_NAME}. Opens the licence`}>
          <Text style={[styles.linkText, { color: accent }]}>Data licence: {LICENCE_NAME}</Text>
        </TouchableOpacity>
        <Text style={styles.hint}>{ATTRIBUTION_CHANGES}</Text>
      </View>
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: 20, paddingBottom: 40 },
    section: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, marginBottom: 16 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: MIN_TAP_TARGET, gap: 12 },
    rowText: { flex: 1 },
    label: { fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    value: { fontSize: 15, color: colors.textPrimary, marginTop: 4 },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 4 },
    searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
    input: {
      flex: 1,
      minHeight: MIN_TAP_TARGET,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      paddingHorizontal: 12,
      fontSize: 16,
      color: colors.textPrimary,
      backgroundColor: colors.surfaceSecondary,
    },
    button: { minHeight: MIN_TAP_TARGET, minWidth: 88, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
    buttonText: { fontSize: 16, fontWeight: '600' },
    dim: { opacity: 0.5 },
    error: { fontSize: 14, color: colors.textSecondary, marginTop: 8 },
    result: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: colors.border },
    resultText: { fontSize: 16, color: colors.textPrimary },
    units: { flexDirection: 'row', gap: 8, marginTop: 8 },
    unit: { flex: 1, minHeight: MIN_TAP_TARGET, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceSecondary },
    unitText: { fontSize: 15, fontWeight: '600', color: colors.textSecondary },
    link: { minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    linkText: { fontSize: 14, textDecorationLine: 'underline' },
  })
