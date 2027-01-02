import { usePresented } from '../../hooks/usePresented'
import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import {
  Alert,
  View,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Modal,
  AppState,
} from 'react-native'
import { Text } from '../../components/ui/Text'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRepos } from '../../lib/db/client'
import { loadEventDetail, type EventDetail } from '../../lib/event-series'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useUpdateEvent, useDeleteEvent } from '../../hooks/mutations/useEventMutations'
import EventForm from '../../components/events/EventForm'
import { ScreenContainer } from '../../components/layout/ScreenContainer'
import { assignedIds, assigneesLabel, membersFor } from '../../lib/member-assign'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { useAppTheme, readableOnLoose, type Palette } from '../../theme'
import { resolveEventColor } from '../../lib/event-colors'
import { isDeviceEventRef } from '../../lib/external-calendar/device/event-ref'
import { detailInZone, loadDeviceEventDetail, realDetailDeps, type DeviceEventDetail } from '../../lib/external-calendar/device/detail'
import { removeDeviceEvent, saveDeviceEdit } from '../../lib/external-calendar/device/actions'
import type { DeviceEventInput } from '../../lib/external-calendar/device/write'
import { EXTERNAL_EVENTS_KEY, isForegroundTransition } from '../../lib/external-calendar/refresh'
import { FAMILY_LABEL } from '../../lib/external-calendar/to-calendar-event'
import { createAfterDismiss } from '../../lib/after-dismiss'
import { deleteAccessNow, deleteIsGated, requireDeleteAccess } from '../../lib/delete-guard'
import { useDeviceMode } from '../../hooks/useDeviceMode'
import { useLeaveScreen } from '../../components/layout/useLeaveScreen'
import { homePath } from '../../lib/shell/route'

function formatDate(iso: string): string {
  const d = new Date(iso)
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ]
  return `${days[d.getDay()]}, ${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
}

function describeRecurrence(rule: string): string {
  if (rule.includes('DAILY')) return 'Repeats daily'
  if (rule.includes('WEEKLY')) return 'Repeats weekly'
  if (rule.includes('MONTHLY')) return 'Repeats monthly'
  if (rule.includes('YEARLY')) return 'Repeats yearly'
  return 'Repeats'
}

export default function EventDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const { members, timezone, startOnToday } = useHousehold()
  const { leave, header } = useLeaveScreen(homePath(startOnToday), startOnToday ? 'Shows Today' : 'Shows the calendar')
  const { colors } = useAppTheme()
  const timeFmt = useTimeFormat()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const queryClient = useQueryClient()
  const updateEvent = useUpdateEvent()
  const deleteEvent = useDeleteEvent()

  const [showEditForm, setShowEditForm] = useState(false)
  const { mode: deviceMode } = useDeviceMode()
  // A delete that needs the PIN runs once the edit sheet is gone (iOS presents one modal at a time).
  const [afterSheet] = useState(() => createAfterDismiss())
  useEffect(() => () => afterSheet.cancel(), [afterSheet])
  // The device event as it was when Edit was pressed. The form holds these values, so a save is checked against
  // them, not against the detail the foreground refetch has replaced since.
  const [editBase, setEditBase] = useState<DeviceEventDetail | null>(null)
  const editFormVisible = usePresented(showEditForm)

  // `id` may be an occurrence id (`${seriesId}~${yyyymmddThhmmss}`): the
  // detail then shows that occurrence's own date and time.
  // An event of one of the iPad's calendars has a reference id (lib/external-calendar/device/event-ref)
  // and is read from EventKit; everything else on this screen is shared with OpenSlate's own events.
  const isDevice = isDeviceEventRef(id)
  const { data: loaded, isLoading } = useQuery({
    queryKey: ['event', id],
    queryFn: async (): Promise<EventDetail | DeviceEventDetail | null> =>
      isDevice
        ? loadDeviceEventDetail(
            id!,
            realDetailDeps(timezone, () => members.map((m) => m.id))
          )
        : loadEventDetail(await getRepos(), id!),
    enabled: !!id,
    // A device event can change outside this app at any time and nothing tells us (R7.2), so its detail is read
    // again whenever the screen asks for it and is not kept once the screen is gone.
    ...(isDevice ? { staleTime: 0, gcTime: 0 } : {}),
  })
  // The times of a device event are put in the household zone here, not only when it is read: the zone can change
  // while the event is open, and nothing reads it again then.
  const device: DeviceEventDetail | null = useMemo(
    () => (isDevice && loaded && 'ref' in loaded ? detailInZone(loaded, timezone) : null),
    [isDevice, loaded, timezone]
  )
  const event = device ?? loaded

  // Device views and this detail read EventKit live: refresh both after any write, failed or not, and when the app
  // returns to the foreground (the event may have changed in the Calendar app meanwhile).
  const refreshDevice = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [EXTERNAL_EVENTS_KEY] }),
      queryClient.invalidateQueries({ queryKey: ['event', id] }),
    ])
  }, [queryClient, id])
  useEffect(() => {
    if (!isDevice) return
    let previous = AppState.currentState
    const sub = AppState.addEventListener('change', (next) => {
      if (isForegroundTransition(previous, next)) void refreshDevice()
      previous = next
    })
    return () => sub.remove()
  }, [isDevice, refreshDevice])
  // An event that is gone means the calendar views still show it: refresh them once.
  const missing = isDevice && !isLoading && !event
  useEffect(() => {
    if (missing) void queryClient.invalidateQueries({ queryKey: [EXTERNAL_EVENTS_KEY] })
  }, [missing, queryClient])

  // An occurrence or an edited single occurrence of a series offers the
  // this / this-and-following / all choice.
  const isRecurring = useMemo(() => {
    if (device) return device.recurring
    return !!event?.recurrence_rule || !!(event && 'series_id' in event && event.series_id)
  }, [event, device])

  // Every member of the event (schema v4), primary first.
  const assigned = useMemo(
    () => (event ? membersFor(assignedIds(event, event.member_id), members) : []),
    [event, members]
  )
  const memberInfo = assigned[0] ?? null

  const eventColor = useMemo(() => {
    return resolveEventColor({ color_override: event?.color_override, members: memberInfo }, colors.primary)
  }, [event, memberInfo, colors.primary])

  /*
   * `EventForm` fires `onSave` / `onDelete` without awaiting them, so nothing
   * downstream can observe a rejection. Both mutations can reject (a
   * validation error, or the event was deleted meanwhile). Unguarded, that
   * left the sheet open, skipped `router.back()` and told the user nothing.
   * Mirrors `app/settings/notifications.tsx`.
   */
  const submittingRef = useRef(false)

  const handleSaveEdit = useCallback(
    async (values: Record<string, unknown>, editMode?: string) => {
      if (!event || submittingRef.current) return
      submittingRef.current = true
      try {
        if (device) {
          // Written through EventKit. A repeating event always carries the user's choice of span, and the event is
          // read again first so a form opened before another change cannot overwrite it.
          await saveDeviceEdit({
            base: editBase ?? device,
            input: values as unknown as DeviceEventInput,
            tz: timezone,
            deps: realDetailDeps(timezone, () => members.map((m) => m.id)),
            editMode: editMode as 'this' | 'thisAndFollowing' | undefined,
          })
          await refreshDevice()
          setShowEditForm(false)
          leave()
          return
        }
        const result = await updateEvent.mutateAsync({
          ...values,
          id: event.id,
          editMode: editMode as 'this' | 'thisAndFollowing' | 'all' | undefined,
        })
        setShowEditForm(false)
        // Editing one occurrence (or splitting the series) gives the entry a
        // new id; follow it so the detail shows what was saved.
        if (result.id !== id) router.replace(`/event/${result.id}`)
        else queryClient.invalidateQueries({ queryKey: ['event', id] })
      } catch (err) {
        // Leave the sheet open so the edits are not lost on the way out.
        if (device) void refreshDevice()
        Alert.alert(
          'Could not save event',
          err instanceof Error ? err.message : 'Please try again.'
        )
      } finally {
        submittingRef.current = false
      }
    },
    [event, device, editBase, timezone, members, updateEvent, queryClient, id, router, leave, refreshDevice]
  )

  const runDelete = useCallback(
    async (editMode?: string) => {
      if (!event || submittingRef.current) return
      submittingRef.current = true
      try {
        if (device) {
          await removeDeviceEvent({
            base: device,
            deps: realDetailDeps(timezone, () => members.map((m) => m.id)),
            editMode: editMode as 'this' | 'thisAndFollowing' | undefined,
          })
          setShowEditForm(false)
          leave()
          // Not the detail: the event is gone, and this screen is leaving.
          void queryClient.invalidateQueries({ queryKey: [EXTERNAL_EVENTS_KEY] })
          return
        }
        await deleteEvent.mutateAsync({
          id: event.id,
          editMode: editMode as 'this' | 'thisAndFollowing' | 'all' | undefined,
        })
        setShowEditForm(false)
        leave()
      } catch (err) {
        if (device) void refreshDevice()
        Alert.alert(
          'Could not delete event',
          err instanceof Error ? err.message : 'Please try again.'
        )
      } finally {
        submittingRef.current = false
      }
    },
    [event, device, timezone, members, deleteEvent, leave, refreshDevice]
  )

  /*
   * Deleting an event asks for the Security PIN when one is set, on every
   * device (issue #366, lib/delete-guard.ts). The question and the
   * this/following/all choice were answered inside the edit sheet, and a PIN
   * modal cannot open over a sheet: within the unlock window (or with no PIN)
   * the delete runs at once; otherwise the sheet closes, the PIN is asked
   * once it is gone, and a cancelled PIN changes nothing. An event of the
   * device's own calendars on a personal device is not household content and
   * is deleted as before (deleteIsGated).
   */
  const handleDelete = useCallback(
    async (editMode?: string) => {
      if (!event || submittingRef.current) return
      if (!deleteIsGated('event', { deviceCalendar: !!device, mode: deviceMode }) || (await deleteAccessNow())) {
        await runDelete(editMode)
        return
      }
      afterSheet.arm(() => {
        void (async () => {
          if (await requireDeleteAccess('event')) await runDelete(editMode)
        })()
      })
      setShowEditForm(false)
    },
    [event, device, deviceMode, runDelete, afterSheet]
  )

  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        {header}
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    )
  }

  if (!event) {
    return (
      <View style={styles.loadingContainer}>
        {header}
        <Text style={styles.errorText}>
          {isDevice ? 'This event is no longer on the calendar.' : 'Event not found'}
        </Text>
        <TouchableOpacity
          style={styles.backButton}
          onPress={leave}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <Text style={styles.backButtonText}>Go Back</Text>
        </TouchableOpacity>
      </View>
    )
  }

  return (
    <View style={styles.container}>
      {header}
      <ScreenContainer variant="form" style={styles.content}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* Color banner */}
        <View style={[styles.banner, { backgroundColor: eventColor }]}>
          <Text
            style={[styles.bannerTitle, { color: readableOnLoose(eventColor) }]}
            accessibilityRole="header"
          >
            {event.title}
          </Text>
        </View>

        {/* Date & Time */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Date</Text>
          <Text style={styles.sectionValue}>{formatDate(event.start_time)}</Text>
        </View>
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Time</Text>
          <Text style={styles.sectionValue}>
            {event.all_day
              ? 'All Day'
              : timeFmt.formatTimeRange(new Date(event.start_time), event.end_time ? new Date(event.end_time) : null)}
          </Text>
        </View>

        {/* Location */}
        {event.location && (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Location</Text>
            <Text style={styles.sectionValue}>{event.location}</Text>
          </View>
        )}

        {/* Calendar a device event belongs to */}
        {device && (
          <View
            style={styles.section}
            accessible
            accessibilityLabel={`Calendar: ${device.calendarName}${device.sourceName ? `, ${device.sourceName}` : ''}${device.readOnly ? ', read only' : ''}`}
          >
            <Text style={styles.sectionLabel}>Calendar</Text>
            <Text style={styles.sectionValue}>{device.calendarName}</Text>
            {device.sourceName ? <Text style={styles.descriptionText}>{device.sourceName}</Text> : null}
            {device.readOnly ? <Text style={styles.descriptionText}>Read only</Text> : null}
          </View>
        )}

        {/* Assigned member */}
        {device && assigned.length === 0 && (
          <View style={styles.section} accessible accessibilityLabel={`Assigned to ${FAMILY_LABEL}`}>
            <Text style={styles.sectionLabel}>Assigned To</Text>
            <Text style={styles.sectionValue}>{FAMILY_LABEL}</Text>
          </View>
        )}
        {assigned.length > 0 && (
          <View
            style={styles.section}
            accessible
            accessibilityLabel={assigneesLabel(assigned.map((m) => m.name))}
          >
            <Text style={styles.sectionLabel}>Assigned To</Text>
            {assigned.map((m) => (
              <View key={m.id} style={styles.memberRow}>
                <View style={[styles.memberDot, { backgroundColor: m.color || colors.primary }]} />
                <Text style={styles.sectionValue}>{m.name}</Text>
              </View>
            ))}
          </View>
        )}

        {/* Recurrence */}
        {device?.repeatLocked && (
          <View style={styles.section} accessible accessibilityLabel={device.repeatDescription ?? 'Repeats'}>
            <Text style={styles.sectionLabel}>Recurrence</Text>
            <Text style={styles.sectionValue}>{device.repeatDescription ?? 'Repeats'}</Text>
          </View>
        )}
        {event.recurrence_rule && (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Recurrence</Text>
            <Text style={styles.sectionValue}>{describeRecurrence(event.recurrence_rule)}</Text>
          </View>
        )}

        {/* Reminder */}
        {event.reminder_minutes && (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Reminder</Text>
            <Text style={styles.sectionValue}>
              {event.reminder_minutes >= 60
                ? `${event.reminder_minutes / 60} hour${event.reminder_minutes > 60 ? 's' : ''} before`
                : `${event.reminder_minutes} minutes before`}
            </Text>
          </View>
        )}

        {/* Description */}
        {event.description && (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Description</Text>
            <Text style={styles.descriptionText}>{event.description}</Text>
          </View>
        )}

        {/* Action Buttons */}
        {!device?.readOnly && (
          <View style={styles.actions}>
            <TouchableOpacity
              style={styles.editButton}
              onPress={() => {
                setEditBase(device)
                setShowEditForm(true)
              }}
              accessibilityLabel="Edit event"
              accessibilityRole="button"
            >
              <Text style={styles.editButtonText}>Edit Event</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
      </ScreenContainer>

      {/* Edit Modal */}
      <Modal
        visible={editFormVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowEditForm(false)}
        onDismiss={() => afterSheet.dismissed()}
      >
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Edit Event</Text>
          </View>
          <EventForm
            initialValues={{
              id: event.id,
              title: event.title,
              start_time: event.start_time,
              end_time: event.end_time,
              all_day: event.all_day,
              location: event.location,
              description: event.description,
              member_id: event.member_id,
              memberIds: event.memberIds,
              color_override: event.color_override,
              recurrence_rule: event.recurrence_rule,
              reminder_minutes: event.reminder_minutes,
              countdown: 'countdown' in event && event.countdown,
            }}
            members={members.map((m) => ({
              id: m.id,
              name: m.name,
              color: m.color,
              avatar_url: m.avatar_url,
            }))}
            householdTimezone={timezone}
            isRecurring={isRecurring}
            fixedCalendar={device ? { name: device.calendarName, sourceName: device.sourceName } : undefined}
            repeatReadOnly={device?.repeatLocked ? { description: device.repeatDescription ?? 'Repeats' } : undefined}
            onSave={handleSaveEdit}
            onDelete={handleDelete}
            onCancel={() => setShowEditForm(false)}
          />
        </SafeAreaView>
      </Modal>
    </View>
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  errorText: {
    fontSize: 16,
    color: colors.textSecondary,
    marginBottom: 16,
  },
  backButton: {
    backgroundColor: colors.primary,
    borderRadius: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
  backButtonText: {
    color: colors.textOnAccent,
    fontSize: 15,
    fontWeight: '600',
  },
  // Content sits flush to the capped column; sections carry their own padding.
  content: {
    paddingHorizontal: 0,
    backgroundColor: colors.surface,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 40,
  },
  banner: {
    paddingHorizontal: 20,
    paddingVertical: 24,
    paddingTop: 16,
  },
  bannerTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: colors.textOnAccent,
  },
  section: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderLight,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textTertiary,
    marginBottom: 4,
    textTransform: 'uppercase',
  },
  sectionValue: {
    fontSize: 16,
    color: colors.textPrimary,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  memberDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  descriptionText: {
    fontSize: 15,
    color: colors.textSecondary,
    lineHeight: 22,
  },
  actions: {
    padding: 20,
    gap: 12,
  },
  editButton: {
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  editButtonText: {
    color: colors.textOnAccent,
    fontSize: 16,
    fontWeight: '600',
  },
  modalContainer: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  modalHeader: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
})
