import React, { useCallback, useMemo, useState } from 'react'
import { Alert, Linking, ScrollView, StyleSheet, Switch, TouchableOpacity, View } from 'react-native'
import { Text } from '../../components/ui/Text'
import { useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useAdminGate } from '../../hooks/useAdminGate'
import { useCalendarAccess, useDeviceCalendarSettings, useDeviceCalendars } from '../../hooks/useDeviceCalendars'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { requireAdminAccess } from '../../lib/pin-guard'
import { groupBySource, type DeviceCalendar } from '../../lib/external-calendar/device/calendars'
import { describeAccess } from '../../lib/external-calendar/device/permission'
import {
  resolveDeviceSettings,
  setCalendarMembers,
  toggleCalendar,
  type DeviceSettingsPatch,
} from '../../lib/external-calendar/device/settings'
import { LOCAL_TARGET, calendarTargets, targetLabel } from '../../lib/external-calendar/device/targets'
import { toggleMemberId } from '../../lib/member-assign'
import { useAppTheme, type Palette } from '../../theme'

/**
 * Settings, Calendars (issue #188): the permission, which of the iPad's
 * calendars show in OpenSlate, which members each belongs to and where new
 * events are saved by default. An admin area like the other device settings.
 * Everything here is read from and written to the iPad itself.
 */
export default function CalendarSettingsScreen() {
  const router = useRouter()
  const { allowed } = useAdminGate('Calendar settings')
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const { members } = useHousehold()
  const { access, request } = useCalendarAccess()
  const { calendars } = useDeviceCalendars(access)
  const { settings: stored, update } = useDeviceCalendarSettings()
  const [busy, setBusy] = useState(false)

  const settings = useMemo(
    () => resolveDeviceSettings(stored, calendars, members.map((m) => m.id)),
    [stored, calendars, members]
  )
  const groups = useMemo(() => groupBySource(calendars), [calendars])
  const targets = useMemo(() => calendarTargets(calendars, settings), [calendars, settings])

  const change = useCallback(
    async (patch: DeviceSettingsPatch) => {
      if (!(await requireAdminAccess('Change calendar settings'))) return
      setBusy(true)
      try {
        await update(patch)
      } catch (err) {
        Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
      } finally {
        setBusy(false)
      }
    },
    [update]
  )

  const onAccessAction = useCallback(
    async (action: 'request' | 'open-settings') => {
      if (action === 'request') await request()
      else await Linking.openSettings()
    },
    [request]
  )

  if (!allowed || access === null) return <View style={styles.container} />

  const copy = describeAccess(access)

  const memberChip = (label: string, on: boolean, onPress: () => void, key: string, hint: string, role: 'checkbox' | 'radio') => (
    <TouchableOpacity
      key={key}
      style={[styles.chip, on && { backgroundColor: accent }]}
      onPress={onPress}
      disabled={busy}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={role === 'radio' ? { selected: on } : { checked: on }}
    >
      <Text style={[styles.chipText, on && { color: colors.textOnAccent }]}>{label}</Text>
    </TouchableOpacity>
  )

  const calendarRow = (c: DeviceCalendar) => {
    const on = settings.selected.includes(c.id)
    const assigned = settings.members[c.id] ?? []
    const spoken = `${c.title}, ${c.sourceName || 'this device'}${c.allowsModifications ? '' : ', read only'}`
    return (
      <View key={c.id} style={styles.calendarBlock}>
        <View style={styles.row}>
          {/* The calendar's own colour is data, not a theme colour. */}
          <View style={[styles.swatch, c.color ? { backgroundColor: c.color } : { backgroundColor: colors.border }]} />
          <View style={styles.rowText}>
            <Text style={styles.label}>{c.title}</Text>
            {!c.allowsModifications ? <Text style={styles.hint}>Read only</Text> : null}
          </View>
          <Switch
            value={on}
            onValueChange={() => void change((cur) => ({ selected: toggleCalendar(cur.selected, c.id) }))}
            disabled={busy}
            accessibilityRole="switch"
            accessibilityLabel={`Show ${spoken}`}
          />
        </View>
        {on ? (
          <View style={styles.memberBlock}>
            <Text style={styles.subLabel}>Belongs to</Text>
            <View style={styles.chipRow}>
              {memberChip(
                'Family',
                assigned.length === 0,
                () => void change((cur) => ({ members: setCalendarMembers(cur.members, c.id, []) })),
                `${c.id}-family`,
                `Events of ${c.title} are not tied to one person`,
                'radio'
              )}
              {members.map((m) =>
                memberChip(
                  m.name,
                  assigned.includes(m.id),
                  () =>
                    void change((cur) => ({
                      members: setCalendarMembers(cur.members, c.id, toggleMemberId(cur.members[c.id] ?? [], m.id)),
                    })),
                  `${c.id}-${m.id}`,
                  `Events of ${c.title} belong to ${m.name}`,
                  'checkbox'
                )
              )}
            </View>
          </View>
        ) : null}
      </View>
    )
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]}>
      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {copy.title}
        </Text>
        <Text style={styles.body}>{copy.body}</Text>
        {copy.action ? (
          <TouchableOpacity
            style={[styles.button, { backgroundColor: accent }]}
            onPress={() => void onAccessAction(copy.action!)}
            accessibilityRole="button"
            accessibilityLabel={copy.actionLabel ?? undefined}
          >
            <Text style={[styles.buttonText, { color: colors.textOnAccent }]}>{copy.actionLabel}</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {access === 'granted' ? (
        <>
          {groups.length === 0 ? (
            <View style={styles.section}>
              <Text style={styles.body}>There are no calendars on this device yet. Add an account in the Settings app, then come back.</Text>
            </View>
          ) : null}
          {groups.map((g) => (
            <View key={g.id} style={styles.section}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                {g.name}
              </Text>
              {g.calendars.map(calendarRow)}
            </View>
          ))}

          {settings.selected.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                New events go to
              </Text>
              <Text style={styles.hint}>The calendar a new event starts on. You can change it for each event.</Text>
              <View style={[styles.chipRow, styles.spaced]} accessibilityRole="radiogroup">
                {targets.map((t) =>
                  memberChip(
                    t.label,
                    settings.target === t.id,
                    () => void change({ target: t.id }),
                    `target-${t.id}`,
                    t.id === LOCAL_TARGET ? 'New events are saved only in OpenSlate' : `New events are saved to ${targetLabel(t)}`,
                    'radio'
                  )
                )}
              </View>
            </View>
          ) : null}
        </>
      ) : null}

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
    sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, marginBottom: 8 },
    body: { fontSize: 14, color: colors.textSecondary, lineHeight: 20 },
    spaced: { marginTop: 12 },
    button: { marginTop: 14, borderRadius: 10, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
    buttonText: { fontSize: 16, fontWeight: '600' },
    calendarBlock: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderLight, paddingVertical: 4 },
    row: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 12 },
    swatch: { width: 14, height: 14, borderRadius: 7 },
    rowText: { flex: 1 },
    label: { fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    subLabel: { fontSize: 13, color: colors.textSecondary, marginBottom: 8 },
    hint: { fontSize: 13, color: colors.textSecondary },
    memberBlock: { paddingBottom: 10, paddingLeft: 26 },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 20,
      backgroundColor: colors.surfaceSecondary,
      minHeight: 44,
      justifyContent: 'center',
    },
    chipText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
    done: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    doneText: { fontSize: 16, fontWeight: '600' },
  })
