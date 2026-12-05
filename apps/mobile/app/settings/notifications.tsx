import React, { useCallback, useEffect, useState } from 'react'
import {
  View,
  Text,
  Switch,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
} from 'react-native'
import { supabase } from '../../lib/supabase'
import { useHousehold } from '../../contexts/HouseholdContext'
import { queueMutation } from '../../lib/offline-queue'
import { useAppTheme } from '../../theme'
import { ScreenContainer } from '../../components/layout/ScreenContainer'
import { useTwoPane } from '../../components/layout/TwoPane'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { usePaneWidth } from '../../components/layout/PaneWidthContext'
import { breakpoint as breakpointFor } from '../../lib/layout'

const REMINDER_OPTIONS = [5, 10, 15, 30, 60]

interface NotificationPrefs {
  event_reminders: boolean
  event_reminder_minutes: number
  task_digest: boolean
  task_digest_time: string
  quiet_hours_start: string | null
  quiet_hours_end: string | null
}

const DEFAULT_PREFS: NotificationPrefs = {
  event_reminders: true,
  event_reminder_minutes: 15,
  task_digest: true,
  task_digest_time: '08:00',
  quiet_hours_start: null,
  quiet_hours_end: null,
}

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, i) => {
  const h = i.toString().padStart(2, '0')
  return `${h}:00`
})

/** Wrapping row from medium up; a horizontal scroller on compact widths. */
function ChipScroller({ wrap, children }: { wrap: boolean; children: React.ReactNode }) {
  if (wrap) return <>{children}</>
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      {children}
    </ScrollView>
  )
}

export default function NotificationPreferencesScreen() {
  const { accent } = useAppTheme()
  const { width: windowWidth } = useBreakpoint()
  const wrapChips = breakpointFor(usePaneWidth() ?? windowWidth) !== 'compact'
  const { currentMember } = useHousehold()
  const { isSplit } = useTwoPane()
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(false)

  const fetchPrefs = useCallback(async () => {
    if (!currentMember) return

    const { data } = await supabase
      .from('notification_preferences')
      .select('*')
      .eq('member_id', currentMember.id)
      .single()

    if (data) {
      setPrefs({
        event_reminders: data.event_reminders,
        event_reminder_minutes: data.event_reminder_minutes,
        task_digest: data.task_digest,
        task_digest_time: data.task_digest_time,
        quiet_hours_start: data.quiet_hours_start,
        quiet_hours_end: data.quiet_hours_end,
      })
      setQuietHoursEnabled(!!data.quiet_hours_start && !!data.quiet_hours_end)
    }
    setLoading(false)
  }, [currentMember])

  useEffect(() => {
    fetchPrefs()
  }, [fetchPrefs])

  const savePrefs = async (updated: NotificationPrefs) => {
    if (!currentMember) return

    const previous = prefs
    setSaving(true)
    setPrefs(updated)

    const payload = {
      member_id: currentMember.id,
      ...updated,
    }

    try {
      await queueMutation('notification_preferences', 'upsert', payload)
    } catch (err) {
      // Roll the optimistic toggle back so the switch does not lie about
      // a preference that never reached the server.
      setPrefs(previous)
      Alert.alert(
        'Could not save preferences',
        err instanceof Error ? err.message : 'Please try again.'
      )
    } finally {
      setSaving(false)
    }
  }

  const updatePref = <K extends keyof NotificationPrefs>(
    key: K,
    value: NotificationPrefs[K]
  ) => {
    const updated = { ...prefs, [key]: value }
    savePrefs(updated)
  }

  const toggleQuietHours = (enabled: boolean) => {
    setQuietHoursEnabled(enabled)
    if (enabled) {
      savePrefs({
        ...prefs,
        quiet_hours_start: prefs.quiet_hours_start || '22:00',
        quiet_hours_end: prefs.quiet_hours_end || '07:00',
      })
    } else {
      savePrefs({
        ...prefs,
        quiet_hours_start: null,
        quiet_hours_end: null,
      })
    }
  }

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={accent} />
      </View>
    )
  }

  return (
    <ScreenContainer variant="form">
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {isSplit && (
        <Text style={styles.paneTitle} accessibilityRole="header">
          Notification Preferences
        </Text>
      )}

      {saving && (
        <View style={styles.savingBanner}>
          <ActivityIndicator size="small" color={accent} />
          <Text style={[styles.savingText, { color: accent }]}>Saving...</Text>
        </View>
      )}

      {/* Event Reminders */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Event Reminders</Text>

        <View style={styles.row}>
          <Text style={styles.label}>Enable event reminders</Text>
          <Switch
            value={prefs.event_reminders}
            onValueChange={(v) => updatePref('event_reminders', v)}
            accessibilityLabel="Toggle event reminders"
          />
        </View>

        {prefs.event_reminders && (
          <View style={styles.optionGroup}>
            <Text style={styles.subLabel}>Remind me before event</Text>
            <View style={styles.chipRow}>
              {REMINDER_OPTIONS.map((mins) => (
                <TouchableOpacity
                  key={mins}
                  style={[
                    styles.chip,
                    prefs.event_reminder_minutes === mins && { backgroundColor: accent },
                  ]}
                  onPress={() => updatePref('event_reminder_minutes', mins)}
                  accessibilityLabel={`${mins} minutes before`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: prefs.event_reminder_minutes === mins }}
                >
                  <Text
                    style={[
                      styles.chipText,
                      prefs.event_reminder_minutes === mins && styles.chipTextActive,
                    ]}
                  >
                    {mins < 60 ? `${mins}m` : '1hr'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}
      </View>

      {/* Task Digest */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Task Digest</Text>

        <View style={styles.row}>
          <Text style={styles.label}>Daily task digest</Text>
          <Switch
            value={prefs.task_digest}
            onValueChange={(v) => updatePref('task_digest', v)}
            accessibilityLabel="Toggle daily task digest"
          />
        </View>

        {prefs.task_digest && (
          <View style={styles.optionGroup}>
            <Text style={styles.subLabel}>Digest time</Text>
            <ChipScroller wrap={wrapChips}>
              <View style={styles.chipRow}>
                {['07:00', '08:00', '09:00', '10:00', '18:00', '20:00'].map((time) => (
                  <TouchableOpacity
                    key={time}
                    style={[
                      styles.chip,
                      prefs.task_digest_time === time && { backgroundColor: accent },
                    ]}
                    onPress={() => updatePref('task_digest_time', time)}
                    accessibilityLabel={`Digest at ${time}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: prefs.task_digest_time === time }}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        prefs.task_digest_time === time && styles.chipTextActive,
                      ]}
                    >
                      {time}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ChipScroller>
          </View>
        )}
      </View>

      {/* Quiet Hours */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Quiet Hours</Text>

        <View style={styles.row}>
          <Text style={styles.label}>Enable quiet hours</Text>
          <Switch
            value={quietHoursEnabled}
            onValueChange={toggleQuietHours}
            accessibilityLabel="Toggle quiet hours"
          />
        </View>

        {quietHoursEnabled && (
          <View style={styles.optionGroup}>
            <View style={styles.timeRow}>
              <View style={styles.timeBlock}>
                <Text style={styles.subLabel}>Start</Text>
                <ChipScroller wrap={wrapChips}>
                  <View style={styles.chipRow}>
                    {HOUR_OPTIONS.filter((h) => parseInt(h) >= 20 || parseInt(h) <= 2).map(
                      (time) => (
                        <TouchableOpacity
                          key={`start-${time}`}
                          style={[
                            styles.chipSmall,
                            prefs.quiet_hours_start === time && { backgroundColor: accent },
                          ]}
                          onPress={() => updatePref('quiet_hours_start', time)}
                          accessibilityLabel={`Quiet hours start at ${time}`}
                          accessibilityRole="button"
                        >
                          <Text
                            style={[
                              styles.chipText,
                              prefs.quiet_hours_start === time && styles.chipTextActive,
                            ]}
                          >
                            {time}
                          </Text>
                        </TouchableOpacity>
                      )
                    )}
                  </View>
                </ChipScroller>
              </View>

              <View style={styles.timeBlock}>
                <Text style={styles.subLabel}>End</Text>
                <ChipScroller wrap={wrapChips}>
                  <View style={styles.chipRow}>
                    {HOUR_OPTIONS.filter((h) => parseInt(h) >= 5 && parseInt(h) <= 10).map(
                      (time) => (
                        <TouchableOpacity
                          key={`end-${time}`}
                          style={[
                            styles.chipSmall,
                            prefs.quiet_hours_end === time && { backgroundColor: accent },
                          ]}
                          onPress={() => updatePref('quiet_hours_end', time)}
                          accessibilityLabel={`Quiet hours end at ${time}`}
                          accessibilityRole="button"
                        >
                          <Text
                            style={[
                              styles.chipText,
                              prefs.quiet_hours_end === time && styles.chipTextActive,
                            ]}
                          >
                            {time}
                          </Text>
                        </TouchableOpacity>
                      )
                    )}
                  </View>
                </ChipScroller>
              </View>
            </View>
          </View>
        )}
      </View>
    </ScrollView>
    </ScreenContainer>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  // Side padding comes from ScreenContainer.
  content: {
    paddingVertical: 20,
    paddingBottom: 40,
  },
  paneTitle: {
    fontSize: 28,
    fontWeight: '700',
    marginBottom: 20,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  savingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  savingText: {
    fontSize: 13,
  },
  section: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 12,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 44,
  },
  label: {
    fontSize: 15,
    color: '#333',
  },
  subLabel: {
    fontSize: 13,
    color: '#888',
    marginBottom: 8,
  },
  optionGroup: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#f0f0f0',
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: '#f0f0f0',
    minHeight: 44,
    justifyContent: 'center',
  },
  chipSmall: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: '#f0f0f0',
    minHeight: 44,
    justifyContent: 'center',
  },
  chipText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#666',
  },
  chipTextActive: {
    color: '#fff',
  },
  timeRow: {
    gap: 16,
  },
  timeBlock: {
    marginBottom: 8,
  },
})
