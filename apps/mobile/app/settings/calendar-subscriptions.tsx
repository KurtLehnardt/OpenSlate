import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { View, Switch, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator } from 'react-native'
import { Text } from '../../components/ui/Text'
import { useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useAdminGate } from '../../hooks/useAdminGate'
import { useIcsSubscriptionsQuery } from '../../hooks/queries/useIcsSubscriptionsQuery'
import { getIcsRefresher } from '../../components/external-calendar/icsRuntime'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { getRepos } from '../../lib/db/client'
import { feedHost } from '../../lib/external-calendar/ics/url'
import { memberSummary, rowAccessibilityLabel } from '../../lib/external-calendar/ics/form'
import { describeUpdateState } from '../../lib/external-calendar/ics/relative-time'
import { requireAdminAccess } from '../../lib/pin-guard'
import { useAppTheme, type Palette } from '../../theme'

/**
 * More, Calendar subscriptions: the iCal subscriptions of the household (docs/specs/ics-subscriptions.md).
 * An admin area like the other settings screens. A row shows the calendar's name,
 * only the HOST of its address (the address may be a secret), who it is for and
 * when it was last updated.
 */
export default function CalendarsSettingsScreen() {
  const router = useRouter()
  const { allowed } = useAdminGate('Calendar subscriptions')
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('list')
  const { members } = useHousehold()
  const { data: subs = [], isLoading } = useIcsSubscriptionsQuery()
  const [now, setNow] = useState(() => new Date())
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [allBusy, setAllBusy] = useState(false)

  // "Updated 5 minutes ago" keeps counting while the screen is open.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])

  const withBusy = useCallback(async (id: string, run: () => Promise<unknown>) => {
    setBusy((s) => new Set(s).add(id))
    try {
      await run()
    } finally {
      setBusy((s) => {
        const next = new Set(s)
        next.delete(id)
        return next
      })
      setNow(new Date())
    }
  }, [])

  const refreshOne = useCallback(
    async (id: string) => {
      await withBusy(id, () => getIcsRefresher().refresh(id))
    },
    [withBusy]
  )

  const refreshAll = useCallback(async () => {
    setAllBusy(true)
    try {
      await getIcsRefresher().refreshAll()
    } finally {
      setAllBusy(false)
      setNow(new Date())
    }
  }, [])

  const setEnabled = useCallback(
    async (id: string, enabled: boolean) => {
      if (!(await requireAdminAccess(enabled ? 'Show a calendar' : 'Hide a calendar'))) return
      await withBusy(id, async () => {
        await (await getRepos()).icsSubscriptions.update(id, { enabled })
        if (enabled) await getIcsRefresher().refreshStale()
      })
    },
    [withBusy]
  )

  const add = useCallback(async () => {
    if (!(await requireAdminAccess('Subscribe to a calendar'))) return
    router.push('/settings/calendar-subscription')
  }, [router])

  const edit = useCallback(
    async (id: string) => {
      if (!(await requireAdminAccess('Change a calendar'))) return
      router.push({ pathname: '/settings/calendar-subscription', params: { id } })
    },
    [router]
  )

  if (!allowed) return <View style={styles.container} />

  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]}>
      <View style={styles.card}>
        <Text style={styles.intro}>
          Show school, team, club and other calendars here. OpenSlate downloads them straight from the address you paste, on this device, and only reads them. Nothing goes through an OpenSlate server and nothing is written back.
        </Text>
        <TouchableOpacity
          style={[styles.primary, { backgroundColor: accent }]}
          onPress={() => void add()}
          accessibilityRole="button"
          accessibilityLabel="Subscribe to a calendar"
        >
          <Text style={[styles.primaryText, { color: colors.textOnAccent }]}>Subscribe to a calendar</Text>
        </TouchableOpacity>
        {subs.length > 1 ? (
          <TouchableOpacity
            style={styles.secondary}
            onPress={() => void refreshAll()}
            disabled={allBusy}
            accessibilityRole="button"
            accessibilityLabel="Refresh all calendars"
            accessibilityState={{ disabled: allBusy, busy: allBusy }}
          >
            {allBusy ? <ActivityIndicator color={accent} /> : <Text style={[styles.secondaryText, { color: accent }]}>Refresh all</Text>}
          </TouchableOpacity>
        ) : null}
      </View>

      {isLoading ? <ActivityIndicator color={accent} style={styles.loading} /> : null}

      {!isLoading && subs.length === 0 ? (
        <Text style={styles.empty} accessibilityLabel="No calendars yet. Subscribe to one with the button above.">
          No calendars yet.
        </Text>
      ) : null}

      {subs.map((sub) => {
        const state = describeUpdateState(sub, now)
        const people = memberSummary(sub.memberIds, members)
        const host = feedHost(sub.url)
        const refreshing = busy.has(sub.id)
        return (
          <View key={sub.id} style={[styles.card, !sub.enabled && styles.dimmed]}>
            <TouchableOpacity
              onPress={() => void edit(sub.id)}
              style={styles.rowMain}
              accessibilityRole="button"
              accessibilityLabel={rowAccessibilityLabel({ name: sub.name, host, enabled: sub.enabled, stateText: state.text, members: people })}
              accessibilityHint="Opens the settings of this calendar"
            >
              <View style={[styles.dot, { backgroundColor: sub.color }]} />
              <View style={styles.rowText}>
                <Text style={styles.name} numberOfLines={2}>
                  {sub.name}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {host} · {people}
                </Text>
                <Text style={[styles.meta, state.kind === 'error' && styles.errorText]} numberOfLines={3}>
                  {state.text}
                </Text>
                {state.detail ? <Text style={styles.meta}>{state.detail}</Text> : null}
              </View>
            </TouchableOpacity>
            <View style={styles.rowActions}>
              <TouchableOpacity
                style={styles.secondary}
                onPress={() => void refreshOne(sub.id)}
                disabled={refreshing || !sub.enabled}
                accessibilityRole="button"
                accessibilityLabel={`Refresh ${sub.name} now`}
                accessibilityState={{ disabled: refreshing || !sub.enabled, busy: refreshing }}
              >
                {refreshing ? <ActivityIndicator color={accent} /> : <Text style={[styles.secondaryText, { color: accent }]}>Refresh now</Text>}
              </TouchableOpacity>
              <Switch
                value={sub.enabled}
                onValueChange={(v) => void setEnabled(sub.id, v)}
                accessibilityLabel={`Show ${sub.name} on the calendar`}
              />
            </View>
          </View>
        )
      })}
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: 20, paddingBottom: 40 },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 12,
      padding: 16,
      marginBottom: 12,
      shadowColor: colors.black,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 4,
      elevation: 2,
    },
    dimmed: { opacity: 0.7 },
    intro: { fontSize: 14, color: colors.textSecondary, lineHeight: 20, marginBottom: 12 },
    primary: { minHeight: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
    primaryText: { fontSize: 16, fontWeight: '600' },
    secondary: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
    secondaryText: { fontSize: 15, fontWeight: '600' },
    loading: { marginTop: 24 },
    empty: { textAlign: 'center', color: colors.textSecondary, marginTop: 24, fontSize: 15 },
    rowMain: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, minHeight: 44 },
    dot: { width: 14, height: 14, borderRadius: 7, marginTop: 4 },
    rowText: { flex: 1 },
    name: { fontSize: 17, fontWeight: '600', color: colors.textPrimary },
    meta: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
    errorText: { color: colors.dangerText },
    rowActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  })
