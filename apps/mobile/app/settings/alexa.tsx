import React, { useMemo, useState } from 'react'
import { Alert, Linking, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { alexaSync } from '../../components/alexa/alexaRuntime'
import { AlexaVoice } from '../../components/alexa/AlexaVoice'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { Text } from '../../components/ui/Text'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useAdminGate } from '../../hooks/useAdminGate'
import { useCalendarAccess, useDeviceCalendarSettings, useDeviceCalendars } from '../../hooks/useDeviceCalendars'
import { ALEXA_SERVER_URL } from '../../lib/alexa/server'
import { describeAccess } from '../../lib/external-calendar/device/permission'
import { resolveDeviceSettings } from '../../lib/external-calendar/device/settings'
import { LOCAL_TARGET, LOCAL_TARGET_LABEL } from '../../lib/external-calendar/device/targets'
import { requireAdminAccess } from '../../lib/pin-guard'
import { ALEXA_PHRASES, alexaCalendars, chooseCalendar } from '../../lib/settings/alexa'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'

/**
 * Settings > Calendars & weather > Alexa (issue #554): which calendar OpenSlate and Alexa share, how to link it in the Alexa
 * app, and what works that way. An admin area like Settings > Calendars, whose "New events go to" it changes. Nothing is
 * chosen until a parent does it, and OpenSlate never contacts Amazon. In a build with a server of the family for Alexa,
 * groceries, dinner and chores come first (components/alexa/AlexaVoice.tsx).
 */
export default function AlexaSettingsScreen() {
  const { allowed } = useAdminGate('Alexa settings')
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const { members } = useHousehold()
  const { access, request } = useCalendarAccess()
  const { calendars, loading } = useDeviceCalendars(access)
  const { settings: stored, update } = useDeviceCalendarSettings()
  const [busy, setBusy] = useState(false)
  const { options, current } = useMemo(
    () => alexaCalendars(calendars, resolveDeviceSettings(stored, calendars, members.map((m) => m.id))),
    [stored, calendars, members]
  )

  // Also for the row that is marked: OpenSlate is marked too while the stored calendar is away or read-only, and without
  // saving it new events would go to that calendar again as soon as it is back.
  const choose = async (id: string) => {
    if (!(await requireAdminAccess('Change calendar settings'))) return
    setBusy(true)
    try {
      await update(chooseCalendar(id))
    } catch (err) {
      Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!allowed) return <View style={styles.container} />
  const voice = alexaSync && ALEXA_SERVER_URL ? <AlexaVoice sync={alexaSync} host={new URL(ALEXA_SERVER_URL).host} /> : null
  if (access === null) return <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]}>{voice}</ScrollView>

  const copy = describeAccess(access)
  const row = (id: string, label: string, account: string) => {
    const on = current === id
    return (
      <TouchableOpacity
        key={id}
        style={styles.row}
        onPress={() => void choose(id)}
        disabled={busy}
        accessibilityRole="radio"
        accessibilityLabel={account ? `${label}, ${account}` : label}
        accessibilityHint="New events go here"
        accessibilityState={{ selected: on, disabled: busy }}
      >
        <View style={styles.rowText}>
          <Text style={styles.body}>{label}</Text>
          {account ? <Text style={styles.hint}>{account}</Text> : null}
        </View>
        {on ? <Ionicons name="checkmark-circle" size={20} color={colors.primary} /> : null}
      </TouchableOpacity>
    )
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]}>
      {voice}
      {access !== 'granted' ? (
        <View style={styles.card}>
          <Text style={styles.label}>{copy.title}</Text>
          <Text style={styles.body}>{copy.body}</Text>
          {copy.action ? (
            <TouchableOpacity
              style={styles.button}
              onPress={() => void (copy.action === 'request' ? request() : Linking.openSettings())}
              accessibilityRole="button"
              accessibilityLabel={copy.actionLabel ?? undefined}
            >
              <Text style={[styles.buttonText, { color: accent }]}>{copy.actionLabel}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : (
        <>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            New events go to
          </Text>
          <View style={styles.card} accessibilityRole="radiogroup">
            {row(LOCAL_TARGET, LOCAL_TARGET_LABEL, '')}
            {options.map((c) => row(c.id, c.title, c.sourceName))}
          </View>
          {options.length === 0 && !loading ? (
            <Text style={styles.note}>
              Alexa can read a Google, Apple or Microsoft calendar. Add one of these accounts in the Settings app, then come back.
            </Text>
          ) : (
            <>
              <Text style={styles.note}>
                Alexa can read a Google, Apple or Microsoft calendar, not OpenSlate itself. Amazon copies the calendar you link, and anybody
                near a speaker can hear it.
              </Text>
              <Text style={styles.note}>
                OpenSlate then shows all events of the calendar you choose. New events in it do not go through Household sharing, and a
                person is set for the whole calendar, not for each event.
              </Text>
            </>
          )}
          {current === null ? <Text style={styles.note}>New events go to a calendar that Alexa cannot read.</Text> : null}
        </>
      )}

      <Text style={[styles.sectionTitle, styles.nextSection]} accessibilityRole="header">
        In the Alexa app
      </Text>
      <View style={styles.card}>
        <Text style={styles.body}>1. Open the settings of that app, then Calendar. It may be under Preferences.</Text>
        <Text style={styles.body}>2. Add the account of the calendar you chose here. For iCloud, first make an app-specific password in your Apple Account.</Text>
        <Text style={styles.body}>3. Choose the same calendar there, also for new events.</Text>
      </View>

      <Text style={[styles.sectionTitle, styles.nextSection]} accessibilityRole="header">
        Say to Alexa
      </Text>
      <View style={styles.card}>
        {ALEXA_PHRASES.map(({ title, phrase }) => (
          <View key={title} style={styles.group}>
            <Text style={styles.label}>{title}</Text>
            <Text style={styles.body}>{`“${phrase}”`}</Text>
          </View>
        ))}
      </View>

      <Text style={[styles.sectionTitle, styles.nextSection]} accessibilityRole="header">
        Good to know
      </Text>
      <View style={styles.card}>
        {voice ? null : <Text style={styles.body}>Groceries, dinner and chores do not work with Alexa.</Text>}
        <Text style={styles.body}>Alexa does not hear events that are only in OpenSlate. Those are not moved.</Text>
        <Text style={styles.body}>A device without the account of the calendar and this choice does not show its events.</Text>
        <Text style={styles.body}>To stop, choose OpenSlate above and remove the account in the Alexa app. To hide the calendar too, turn it off in Calendars.</Text>
      </View>
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    // Side padding comes from useContentStyle.
    content: { paddingVertical: 20, paddingBottom: 40 },
    sectionTitle: { fontSize: 13, fontWeight: '600', color: colors.textSecondary, textTransform: 'uppercase', marginBottom: 8 },
    nextSection: { marginTop: 24 },
    card: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, gap: 12 },
    group: { gap: 4 },
    row: { flexDirection: 'row', alignItems: 'center', minHeight: MIN_TAP_TARGET, gap: 12 },
    rowText: { flex: 1 },
    label: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    body: { fontSize: 16, color: colors.textPrimary },
    hint: { fontSize: 13, color: colors.textSecondary },
    note: { fontSize: 13, color: colors.textSecondary, marginTop: 8 },
    button: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', alignItems: 'center' },
    buttonText: { fontSize: 16, fontWeight: '600' },
  })
