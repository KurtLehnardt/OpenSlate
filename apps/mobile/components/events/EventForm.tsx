import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { DateChipStrip } from '../ui/DateChipStrip'
import { EventColorRow } from './EventColorRow'
import { CustomRepeatEditor } from './CustomRepeatEditor'
import { isEventColor } from '../../lib/event-colors'
import {
  customFromRule,
  describeCustomRepeat,
  parseRepeat,
  resolveRepeatRule,
  type CustomRepeat,
} from '../../lib/event-repeat'
import { describeRecurrence } from '@skylite/shared'
import {
  View,
  TouchableOpacity,
  ScrollView,
  Switch,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActionSheetIOS,
  findNodeHandle,
} from 'react-native'
import { Text, TextInput } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useQuery } from '@tanstack/react-query'
import { getRepos } from '../../lib/db/client'
import { useAppTheme, readableOnLoose, MIN_TAP_TARGET, type Palette } from '../../theme'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { pickerInitialIds, toggleMemberId } from '../../lib/member-assign'
import { ToggleRow } from '../ui/ToggleRow'
import { ScreenContainer } from '../layout/ScreenContainer'
import { editPrompt, modeForButton } from '../../lib/event-edit-prompt'
import { initialFormTime, textToSave } from '../../lib/event-form-values'
import { LOCAL_TARGET } from '../../lib/external-calendar/device/constants'
import { targetLabel, type CalendarTarget } from '../../lib/external-calendar/device/targets'
import {
  addMinutesToTime,
  formatDateForInput,
  formatTimeForInput,
  roundTo5Min,
} from '@skylite/shared'
import { DURATION_OPTIONS } from '@skylite/shared'
import type { EditMode } from '@skylite/shared'

interface Member {
  id: string
  name: string
  color: string | null
}

interface EventFormProps {
  /**
   * Accepts values straight off a typed database row, where a nullable column
   * is `string | null` rather than `string | undefined`. Every field below is
   * already coalesced before use.
   */
  initialValues?: {
    id?: string
    title?: string | null
    start_time?: string | null
    end_time?: string | null
    all_day?: boolean | null
    location?: string | null
    description?: string | null
    member_id?: string | null
    /** Every member (schema v4), primary first; falls back to member_id. */
    memberIds?: string[] | null
    color_override?: string | null
    recurrence_rule?: string | null
    reminder_minutes?: number | null
    /** "Show countdown" (#248); OpenSlate's own events only. */
    countdown?: boolean
  }
  members: Member[]
  /** New event: the 'YYYY-MM-DD' it starts on when `initialValues` names no time (default today). */
  defaultDate?: string
  /**
   * New event: the calendars it can be saved to (OpenSlate first, then the writable device calendars the user
   * chose). The Calendar field shows only when there is more than one.
   */
  calendarTargets?: CalendarTarget[]
  /** The target a new event starts on (default OpenSlate). */
  defaultCalendarId?: string
  /** Editing a device event: the calendar it is in, shown as a fixed label (an event is not moved between calendars). */
  fixedCalendar?: { name: string; sourceName: string }
  /**
   * Editing an event whose repeat has parts this form cannot show (for example "the second Tuesday"): the repeat is
   * shown as this text, cannot be changed here and is never rewritten.
   */
  repeatReadOnly?: { description: string }
  isRecurring?: boolean
  onSave: (values: Record<string, unknown>, editMode?: EditMode) => void
  onDelete?: (editMode?: EditMode) => void
  onCancel: () => void
}

const RECURRENCE_OPTIONS = [
  { value: null, label: 'None' },
  { value: 'RRULE:FREQ=DAILY', label: 'Daily' },
  { value: 'RRULE:FREQ=WEEKLY', label: 'Weekly' },
  { value: 'RRULE:FREQ=MONTHLY', label: 'Monthly' },
  { value: 'RRULE:FREQ=YEARLY', label: 'Yearly' },
]

/** The picker value for "Custom"; the rule itself is built from the custom editor. */
const CUSTOM_OPTION = 'custom'

const REMINDER_OPTIONS = [
  { value: null, label: 'None' },
  { value: 5, label: '5 minutes before' },
  { value: 10, label: '10 minutes before' },
  { value: 15, label: '15 minutes before' },
  { value: 30, label: '30 minutes before' },
  { value: 60, label: '1 hour before' },
]

/** A stored plain preset (FREQ=WEEKLY;INTERVAL=1, any case) as the picker's own value, so it is highlighted. */
function presetValue(rule: string | null): string | null {
  const parsed = parseRepeat(rule)
  return parsed.kind === 'preset' ? `RRULE:FREQ=${parsed.freq}` : rule
}

function recurrenceLabelFor(rule: string): string {
  const text = describeRecurrence(rule)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function parseDate(iso: string): Date {
  return new Date(iso)
}

/** The 'YYYY-MM-DD' after `day`. */
function dayAfter(day: string): string {
  const date = new Date(`${day}T00:00:00`)
  date.setDate(date.getDate() + 1)
  return formatDateForInput(date)
}

/** 'HH:MM' as minutes after midnight. */
function minutesOfDay(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

function formatDisplayDate(date: Date): string {
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ]
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return `${days[date.getDay()]}, ${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`
}

export default function EventForm({
  initialValues,
  members,
  defaultDate,
  calendarTargets,
  defaultCalendarId,
  fixedCalendar,
  repeatReadOnly,
  isRecurring,
  onSave,
  onDelete,
  onCancel,
}: EventFormProps) {
  const { accent, colors } = useAppTheme()
  const timeFmt = useTimeFormat()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const isEditing = !!initialValues?.id
  // Calendar field: a new event can go to OpenSlate or a device calendar; a device event being edited stays where it is.
  const [calendarId, setCalendarId] = useState(defaultCalendarId ?? LOCAL_TARGET)
  // The default calendar can arrive after the form opens (the permission and the settings load asynchronously):
  // follow it until the person has picked a calendar themselves.
  const calendarTouched = useRef(false)
  useEffect(() => {
    if (calendarTouched.current) return
    setCalendarId(defaultCalendarId ?? LOCAL_TARGET)
  }, [defaultCalendarId])
  const isDeviceEvent = !!fixedCalendar || (!isEditing && calendarId !== LOCAL_TARGET)
  const showCalendarChoice = !isEditing && (calendarTargets?.length ?? 0) > 1

  // Buttons that open the recurring-edit action sheet. On iPad the sheet is a
  // popover and needs an anchor view, or it appears detached from the tap.
  const saveButtonRef = useRef<View>(null)
  const deleteButtonRef = useRef<View>(null)

  const now = new Date()
  const defaultStartDate = defaultDate ?? formatDateForInput(now)
  const defaultStartTime = roundTo5Min(formatTimeForInput(now))
  const defaultEndResult = addMinutesToTime(defaultStartTime, 60)
  // An hour that runs past midnight ends on the day after.
  const defaultEndDate = defaultEndResult.crossesMidnight ? dayAfter(defaultStartDate) : defaultStartDate

  // A device event keeps its exact minutes when edited: rounding them would silently move it (23:58 becomes 00:00).
  const keepExactTimes = isEditing && !!fixedCalendar
  const [title, setTitle] = useState(initialValues?.title || '')
  const [allDay, setAllDay] = useState(initialValues?.all_day || false)
  const [startDate, setStartDate] = useState(
    initialValues?.start_time ? formatDateForInput(parseDate(initialValues.start_time)) : defaultStartDate
  )
  const [startTime, setStartTime] = useState(
    initialValues?.start_time
      ? initialFormTime(formatTimeForInput(parseDate(initialValues.start_time)), keepExactTimes, roundTo5Min)
      : defaultStartTime
  )
  const [endDate, setEndDate] = useState(
    initialValues?.end_time ? formatDateForInput(parseDate(initialValues.end_time)) : defaultEndDate
  )
  const [endTime, setEndTime] = useState(
    initialValues?.end_time
      ? initialFormTime(formatTimeForInput(parseDate(initialValues.end_time)), keepExactTimes, roundTo5Min)
      : defaultEndResult.time
  )
  const [location, setLocation] = useState(initialValues?.location || '')
  const [description, setDescription] = useState(initialValues?.description || '')
  // Every assigned member, primary first (schema v4: several members per event).
  const [memberIds, setMemberIds] = useState<string[]>(() =>
    // Soft-deleted members are not in the picker: leave them out of the state.
    initialValues ? pickerInitialIds(initialValues, initialValues.member_id, members) : []
  )
  // Repeat: a plain rule string (None, a preset, or a stored rule this form
  // cannot edit, kept as it is) or a custom repeat edited by CustomRepeatEditor.
  const initialRepeat = useMemo(() => parseRepeat(initialValues?.recurrence_rule), [initialValues?.recurrence_rule])
  const [recurrenceRule, setRecurrenceRule] = useState<string | null>(() =>
    initialRepeat.kind === 'custom' ? null : initialValues?.recurrence_rule || null
  )
  const [customRepeat, setCustomRepeat] = useState<CustomRepeat | null>(
    initialRepeat.kind === 'custom' ? initialRepeat.custom : null
  )
  const [colorOverride, setColorOverride] = useState<string | null>(
    isEventColor(initialValues?.color_override) ? initialValues.color_override.trim() : null
  )
  const [reminderMinutes, setReminderMinutes] = useState<number | null>(
    initialValues?.reminder_minutes ?? null
  )

  const [countdown, setCountdown] = useState(initialValues?.countdown ?? false)

  // A NEW event starts with the reminder lead from Settings (when reminders
  // are on) until the user picks one themselves; "None" stays available.
  const reminderTouched = useRef(false)
  const { data: notificationPrefs } = useQuery({
    queryKey: ['notification-prefs'],
    queryFn: async () => (await getRepos()).notificationPrefs.get(),
    enabled: !isEditing,
  })
  useEffect(() => {
    if (isEditing || reminderTouched.current || !notificationPrefs?.event_reminders) return
    if (initialValues?.reminder_minutes != null) return
    setReminderMinutes(notificationPrefs.event_reminder_minutes)
  }, [isEditing, notificationPrefs, initialValues?.reminder_minutes])

  // True while the end is on the next day because the hours run past midnight, not because a date was put there:
  // the form rolled it, or a timed event opened that way. Only then do the start time, the end time and All Day
  // move the end date.
  const ranOver = useRef(!allDay && endDate === dayAfter(startDate) && endTime <= startTime)

  // Picker state — only one open at a time to prevent overlap on small screens
  const [showStartTimePicker, setShowStartTimePicker] = useState(false)
  const [showEndTimePicker, setShowEndTimePicker] = useState(false)
  const [showStartDatePicker, setShowStartDatePicker] = useState(false)
  const [showEndDatePicker, setShowEndDatePicker] = useState(false)
  const [showRecurrencePicker, setShowRecurrencePicker] = useState(false)
  const [showReminderPicker, setShowReminderPicker] = useState(false)

  // Close all pickers except the one being toggled
  const togglePicker = useCallback((picker: string, currentValue: boolean) => {
    setShowStartTimePicker(picker === 'startTime' ? !currentValue : false)
    setShowEndTimePicker(picker === 'endTime' ? !currentValue : false)
    setShowStartDatePicker(picker === 'startDate' ? !currentValue : false)
    setShowEndDatePicker(picker === 'endDate' ? !currentValue : false)
    setShowRecurrencePicker(picker === 'recurrence' ? !currentValue : false)
    setShowReminderPicker(picker === 'reminder' ? !currentValue : false)
  }, [])

  const { timeOptions } = timeFmt
  const timeIntervals = useMemo(() => timeOptions(), [timeOptions])

  // Auto-bump end date on midnight crossing
  const handleDurationSelect = useCallback(
    (minutes: number) => {
      const result = addMinutesToTime(startTime, minutes)
      setEndTime(result.time)
      ranOver.current = result.crossesMidnight
      if (result.crossesMidnight) {
        const sd = new Date(startDate + 'T00:00:00')
        sd.setDate(sd.getDate() + 1)
        setEndDate(formatDateForInput(sd))
      } else {
        setEndDate(startDate)
      }
    },
    [startTime, startDate]
  )

  const handleStartTimeSelect = useCallback(
    (time: string) => {
      setStartTime(time)
      setShowStartTimePicker(false)
      // Recalculate end time with same duration. An event running over midnight counts its length from there.
      const overnight = ranOver.current && endDate === dayAfter(startDate) && endTime <= startTime
      const gap = minutesOfDay(endTime) - minutesOfDay(startTime)
      const duration = overnight ? gap + 24 * 60 : gap
      const result = addMinutesToTime(time, duration > 0 ? duration : 60)
      if (endDate > startDate && !overnight) {
        // An end on a later day stays on it, and its time follows the start only while that stays within the day.
        // An earlier time of day there is kept, except 00:00: an all-day event's times, once All Day is off.
        if ((gap > 0 || endTime === '00:00') && !result.crossesMidnight) setEndTime(result.time)
        return
      }
      setEndTime(result.time)
      ranOver.current = result.crossesMidnight
      if (result.crossesMidnight) setEndDate(dayAfter(startDate))
      else if (overnight) setEndDate(startDate)
    },
    [startTime, endTime, startDate, endDate]
  )

  const handleEndTimeSelect = useCallback(
    (time: string) => {
      setEndTime(time)
      setShowEndTimePicker(false)

      // Picking an end time at or before the start time on the same day means
      // the user wants an overnight event — roll the end date forward rather
      // than leaving a range that ends before it begins.
      if (endDate === startDate) {
        ranOver.current = time <= startTime
        if (time <= startTime) setEndDate(dayAfter(startDate))
      } else if (!isEditing && ranOver.current && endDate === dayAfter(startDate) && endTime <= startTime && time > startTime) {
        // A new event that ran over midnight, now ending later than it starts: the same day, not a day and more.
        setEndDate(startDate)
      }
    },
    [startDate, startTime, endDate, endTime, isEditing]
  )

  const handleAllDay = useCallback(
    (on: boolean) => {
      setAllDay(on)
      // A new event running over midnight is one day as an all-day event, and runs over midnight again without it.
      if (isEditing || !ranOver.current || endTime > startTime) return
      if (on && endDate === dayAfter(startDate)) setEndDate(startDate)
      else if (!on && endDate === startDate) setEndDate(dayAfter(startDate))
    },
    [isEditing, startDate, startTime, endDate, endTime]
  )

  const handleSave = useCallback(
    (editMode?: EditMode) => {
      if (!title.trim()) {
        Alert.alert('Title Required', 'Please enter an event title.')
        return
      }

      const startISO = allDay
        ? `${startDate}T00:00:00`
        : `${startDate}T${startTime}:00`
      const endISO = allDay
        ? `${endDate || startDate}T23:59:59`
        : `${endDate || startDate}T${endTime}:00`

      // Backstop: never let an event be saved that ends before it begins.
      // Downstream the calendar measures blocks from these two values, so a
      // reversed range renders as a negative-height sliver rather than an error.
      const startAt = new Date(startISO)
      const endAt = new Date(endISO)
      if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
        Alert.alert('Invalid Date', 'Please check the start and end date and time.')
        return
      }
      if (endAt.getTime() <= startAt.getTime()) {
        Alert.alert(
          'Invalid Time Range',
          'The event must end after it starts. Move the end date to the next day for an overnight event.'
        )
        return
      }

      // A repeat this form cannot show is left alone: it is not read back from the form.
      let rule: string | null | undefined
      if (!repeatReadOnly) {
        const repeat = resolveRepeatRule({
          rule: recurrenceRule,
          custom: customRepeat,
          startDate,
          stored: initialValues?.recurrence_rule,
        })
        if (repeat.problem) {
          Alert.alert('Check the repeat', repeat.problem)
          return
        }
        rule = repeat.rule
      }

      onSave(
        {
          title: title.trim(),
          start_time: startISO,
          end_time: endISO,
          all_day: allDay,
          location: textToSave(location, initialValues?.location),
          description: textToSave(description, initialValues?.description),
          member_id: memberIds[0],
          memberIds,
          color_override: colorOverride ?? undefined,
          recurrence_rule: rule || undefined,
          reminder_minutes: reminderMinutes || undefined,
          // A device calendar has no place to keep it.
          countdown: isDeviceEvent ? undefined : countdown,
          calendar_id: isEditing ? undefined : calendarId,
        },
        editMode
      )
    },
    [title, allDay, startDate, startTime, endDate, endTime, location, description, initialValues?.location, initialValues?.description, memberIds, recurrenceRule, customRepeat, colorOverride, initialValues?.recurrence_rule, reminderMinutes, countdown, isDeviceEvent, onSave, isEditing, calendarId, repeatReadOnly]
  )

  const handleDelete = useCallback(
    (editMode?: EditMode) => {
      if (onDelete) onDelete(editMode)
    },
    [onDelete]
  )

  const showEditModePrompt = useCallback(
    (action: 'save' | 'delete') => {
      if (!isRecurring) {
        if (action === 'save') handleSave(undefined)
        else handleDelete(undefined)
        return
      }

      // A device event (EventKit) has two spans: this event, or this and every later one.
      const prompt = editPrompt(action, !!fixedCalendar)
      const run = (mode: EditMode) => (action === 'save' ? handleSave(mode) : handleDelete(mode))

      if (Platform.OS === 'ios') {
        const anchorRef = action === 'save' ? saveButtonRef : deleteButtonRef
        const anchor = Platform.isPad
          ? (findNodeHandle(anchorRef.current) ?? undefined)
          : undefined

        ActionSheetIOS.showActionSheetWithOptions(
          {
            options: [...prompt.labels, 'Cancel'],
            destructiveButtonIndex: prompt.destructiveIndex,
            cancelButtonIndex: prompt.cancelIndex,
            anchor,
          },
          (buttonIndex) => {
            const mode = modeForButton(prompt, buttonIndex)
            if (mode) run(mode)
          }
        )
      } else {
        // Android: use Alert
        Alert.alert(
          action === 'save' ? 'Edit Recurring Event' : 'Delete Recurring Event',
          'How would you like to apply this change?',
          [
            ...prompt.modes.map((mode, i) => ({ text: prompt.alertLabels[i], onPress: () => run(mode) })),
            { text: 'Cancel', style: 'cancel' as const },
          ]
        )
      }
    },
    [isRecurring, fixedCalendar, handleSave, handleDelete]
  )

  // A stored rule the form cannot edit is offered as its own selected option.
  const keptRule = initialRepeat.kind === 'other' ? initialRepeat.rule : null
  const recurrenceLabel = useMemo(() => {
    if (customRepeat) return describeCustomRepeat(customRepeat)
    const opt = RECURRENCE_OPTIONS.find((o) => o.value === presetValue(recurrenceRule))
    if (opt) return opt.label
    return recurrenceRule ? recurrenceLabelFor(recurrenceRule) : 'None'
  }, [recurrenceRule, customRepeat])

  // The color "Use member color" resolves to, shown on its swatch.
  const defaultEventColor = useMemo(
    () => members.find((m) => m.id === memberIds[0])?.color || accent,
    [members, memberIds, accent]
  )

  const reminderLabel = useMemo(() => {
    const opt = REMINDER_OPTIONS.find((o) => o.value === reminderMinutes)
    return opt?.label || 'None'
  }, [reminderMinutes])

  return (
    <AndroidKeyboardAvoider>
    <ScreenContainer variant="form" style={styles.container}>
      {/* On iOS the scroll view insets itself for the keyboard, which stays
          correct inside an iPad pageSheet where a fixed KeyboardAvoidingView
          offset does not. Android keeps the KeyboardAvoidingView below. */}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
      >
        {/* Title */}
        <View style={styles.field}>
          <Text style={styles.label}>Title</Text>
          <TextInput
            style={styles.textInput}
            value={title}
            onChangeText={setTitle}
            placeholder="Event title"
            placeholderTextColor={colors.placeholder}
            accessibilityLabel="Event title"
            autoFocus={!isEditing}
          />
        </View>

        {/* All Day Switch */}
        <View style={styles.switchRow}>
          <Text style={styles.label}>All Day</Text>
          <Switch
            value={allDay}
            onValueChange={handleAllDay}
            accessibilityLabel="All day event"
          />
        </View>

        {/* Start Date */}
        <View style={styles.field}>
          <Text style={styles.label}>Start Date</Text>
          <TouchableOpacity
            style={styles.pickerButton}
            onPress={() => togglePicker('startDate', showStartDatePicker)}
            accessibilityLabel={`Start date: ${formatDisplayDate(new Date(startDate + 'T00:00:00'))}`}
            accessibilityRole="button"
            accessibilityState={{ expanded: showStartDatePicker }}
          >
            <Text style={styles.pickerButtonText}>
              {formatDisplayDate(new Date(startDate + 'T00:00:00'))}
            </Text>
          </TouchableOpacity>
          {showStartDatePicker && (
            <DateChipStrip
              anchor={formatDateForInput(new Date())}
              daysBefore={7}
              value={startDate}
              onChange={(val) => {
                // Days picked for an all-day event are the person's own.
                if (allDay && val !== startDate) ranOver.current = false
                setStartDate(val)
                setShowStartDatePicker(false)
              }}
            />
          )}
        </View>

        {/* Start Time (if not all-day) */}
        {!allDay && (
          <View style={styles.field}>
            <Text style={styles.label}>Start Time</Text>
            <TouchableOpacity
              style={styles.pickerButton}
              onPress={() => togglePicker('startTime', showStartTimePicker)}
              accessibilityLabel={`Start time: ${timeFmt.formatHHmm(startTime)}`}
              accessibilityRole="button"
              accessibilityState={{ expanded: showStartTimePicker }}
            >
              <Text style={styles.pickerButtonText}>{timeFmt.formatHHmm(startTime)}</Text>
            </TouchableOpacity>
            {showStartTimePicker && (
              <ScrollView style={styles.timePickerScroll} nestedScrollEnabled>
                {timeIntervals.map((interval) => {
                  const selected = interval.value === startTime
                  return (
                    <TouchableOpacity
                      key={interval.value}
                      style={[
                        styles.timeOption,
                        selected && { backgroundColor: colors.primaryLight },
                      ]}
                      onPress={() => handleStartTimeSelect(interval.value)}
                      accessibilityRole="button"
                      accessibilityLabel={`Start at ${interval.label}`}
                      accessibilityState={{ selected }}
                    >
                      <Text style={[styles.timeOptionText, selected && { color: accent, fontWeight: '600' }]}>
                        {interval.label}
                      </Text>
                    </TouchableOpacity>
                  )
                })}
              </ScrollView>
            )}
          </View>
        )}

        {/* End Date — previously unreachable: the picker state existed but no
            control ever opened it, so overnight and multi-day events could not
            be expressed at all. */}
        <View style={styles.field}>
          <Text style={styles.label}>End Date</Text>
          <TouchableOpacity
            style={styles.pickerButton}
            onPress={() => togglePicker('endDate', showEndDatePicker)}
            accessibilityLabel={`End date: ${formatDisplayDate(new Date((endDate || startDate) + 'T00:00:00'))}`}
            accessibilityRole="button"
            accessibilityState={{ expanded: showEndDatePicker }}
          >
            <Text style={styles.pickerButtonText}>
              {formatDisplayDate(new Date((endDate || startDate) + 'T00:00:00'))}
            </Text>
          </TouchableOpacity>
          {showEndDatePicker && (
            <DateChipStrip
              anchor={startDate}
              value={endDate}
              onChange={(val) => {
                ranOver.current = false
                setEndDate(val)
                setShowEndDatePicker(false)
              }}
            />
          )}
        </View>

        {/* End Time (if not all-day) */}
        {!allDay && (
          <View style={styles.field}>
            <Text style={styles.label}>End Time</Text>
            <TouchableOpacity
              style={styles.pickerButton}
              onPress={() => togglePicker('endTime', showEndTimePicker)}
              accessibilityLabel={`End time: ${timeFmt.formatHHmm(endTime)}`}
              accessibilityRole="button"
              accessibilityState={{ expanded: showEndTimePicker }}
            >
              <Text style={styles.pickerButtonText}>{timeFmt.formatHHmm(endTime)}</Text>
            </TouchableOpacity>
            {showEndTimePicker && (
              <ScrollView style={styles.timePickerScroll} nestedScrollEnabled>
                {timeIntervals.map((interval) => {
                  const selected = interval.value === endTime
                  return (
                    <TouchableOpacity
                      key={interval.value}
                      style={[
                        styles.timeOption,
                        selected && { backgroundColor: colors.primaryLight },
                      ]}
                      onPress={() => handleEndTimeSelect(interval.value)}
                      accessibilityRole="button"
                      accessibilityLabel={`End at ${interval.label}`}
                      accessibilityState={{ selected }}
                    >
                      <Text style={[styles.timeOptionText, selected && { color: accent, fontWeight: '600' }]}>
                        {interval.label}
                      </Text>
                    </TouchableOpacity>
                  )
                })}
              </ScrollView>
            )}
          </View>
        )}

        {/* Duration Quick Select (if not all-day) */}
        {!allDay && (
          <View style={styles.field}>
            <Text style={styles.label}>Duration</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.durationRow}>
              {DURATION_OPTIONS.map((opt) => {
                const result = addMinutesToTime(startTime, opt.minutes)
                const isActive = endTime === result.time
                return (
                  <TouchableOpacity
                    key={opt.minutes}
                    style={[styles.durationChip, isActive && { backgroundColor: accent }]}
                    onPress={() => handleDurationSelect(opt.minutes)}
                    accessibilityLabel={`Set duration to ${opt.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isActive }}
                  >
                    <Text style={[styles.durationChipText, isActive && styles.durationChipTextActive]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          </View>
        )}

        {/* Location */}
        <View style={styles.field}>
          <Text style={styles.label}>Location</Text>
          <TextInput
            style={styles.textInput}
            value={location}
            onChangeText={setLocation}
            placeholder="Add location"
            placeholderTextColor={colors.placeholder}
            accessibilityLabel="Event location"
          />
        </View>

        {/* Calendar: OpenSlate or a device calendar for a new event; fixed for an existing device event. */}
        {showCalendarChoice && calendarTargets ? (
          <View style={styles.field}>
            <Text style={styles.label}>Calendar</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              accessibilityLabel="Calendar, choose where to save the event"
              accessibilityRole="radiogroup"
            >
              {calendarTargets.map((t) => {
                const selected = t.id === calendarId
                return (
                  <TouchableOpacity
                    key={t.id}
                    style={[styles.calendarChip, { backgroundColor: colors.surfaceSecondary }, selected && { backgroundColor: accent }]}
                    onPress={() => {
                      calendarTouched.current = true
                      setCalendarId(t.id)
                    }}
                    accessibilityRole="radio"
                    accessibilityLabel={`Calendar ${targetLabel(t)}`}
                    accessibilityState={{ selected }}
                  >
                    {/* The calendar's own colour is data. */}
                    {t.color ? <View style={[styles.calendarDot, { backgroundColor: t.color }]} /> : null}
                    <Text style={[styles.calendarChipText, selected && { color: colors.textOnAccent }]}>{t.label}</Text>
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          </View>
        ) : null}
        {fixedCalendar ? (
          <View
            style={styles.field}
            accessible
            accessibilityLabel={`Calendar: ${fixedCalendar.name}${fixedCalendar.sourceName ? `, ${fixedCalendar.sourceName}` : ''}`}
          >
            <Text style={styles.label}>Calendar</Text>
            <Text style={styles.calendarFixed}>{fixedCalendar.name}</Text>
          </View>
        ) : null}
        {isDeviceEvent ? (
          <Text style={styles.deviceNote}>
            Members and color come from this calendar's setting in More, Calendars & weather, Calendars.
          </Text>
        ) : null}

        {/* Member Picker: several members can share one event */}
        {!isDeviceEvent && members.length > 0 && (
          <View style={styles.field}>
            <Text style={styles.label}>Assign To</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.memberRow}
              accessibilityLabel="Assign to, choose one or more members"
            >
              <TouchableOpacity
                style={[
                  styles.memberAvatar,
                  { backgroundColor: colors.surfaceSecondary },
                  memberIds.length === 0 && [styles.memberAvatarActive, { borderColor: accent }],
                ]}
                onPress={() => setMemberIds([])}
                accessibilityLabel="Nobody, no member assigned"
                accessibilityRole="button"
                accessibilityState={{ selected: memberIds.length === 0 }}
              >
                <Ionicons name="person-outline" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
              {members.map((member) => {
                const on = memberIds.includes(member.id)
                return (
                  <TouchableOpacity
                    key={member.id}
                    style={[
                      styles.memberAvatar,
                      { backgroundColor: member.color || accent },
                      on && [styles.memberAvatarActive, { borderColor: accent }],
                    ]}
                    onPress={() => setMemberIds((ids) => toggleMemberId(ids, member.id))}
                    accessibilityLabel={`Assign to ${member.name}`}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                  >
                    <Text style={[styles.memberInitialText, { color: readableOnLoose(member.color || accent) }]}>
                      {member.name.charAt(0).toUpperCase()}
                    </Text>
                    {on ? (
                      <View style={[styles.memberCheck, { backgroundColor: accent, borderColor: colors.surface }]}>
                        <Ionicons name="checkmark" size={10} color={readableOnLoose(accent)} />
                      </View>
                    ) : null}
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          </View>
        )}

        {/* Color: the member's, or one palette color (saved in color_override) */}
        {!isDeviceEvent ? (
          <View style={styles.field}>
            <Text style={styles.label}>Color</Text>
            <EventColorRow value={colorOverride} onChange={setColorOverride} defaultColor={defaultEventColor} />
          </View>
        ) : null}

        {/* Recurrence */}
        <View style={styles.field}>
          <Text style={styles.label}>Repeat</Text>
          {repeatReadOnly ? (
            <View
              accessible
              accessibilityLabel={`Repeat: ${repeatReadOnly.description}. This repeat cannot be changed here.`}
            >
              <Text style={styles.calendarFixed}>{repeatReadOnly.description}</Text>
              <Text style={styles.deviceNote}>This repeat cannot be changed here, and editing the event keeps it as it is.</Text>
            </View>
          ) : (
          <TouchableOpacity
            style={styles.pickerButton}
            onPress={() => togglePicker('recurrence', showRecurrencePicker)}
            accessibilityLabel={`Repeat: ${recurrenceLabel}`}
            accessibilityRole="button"
            accessibilityState={{ expanded: showRecurrencePicker }}
          >
            <Text style={styles.pickerButtonText}>{recurrenceLabel}</Text>
          </TouchableOpacity>
          )}
          {!repeatReadOnly && showRecurrencePicker && (
            <View style={styles.optionsList}>
              {(keptRule ? [{ value: keptRule as string | null, label: recurrenceLabelFor(keptRule) }, ...RECURRENCE_OPTIONS] : RECURRENCE_OPTIONS).map((opt) => {
                const selected = !customRepeat && presetValue(recurrenceRule) === opt.value
                return (
                  <TouchableOpacity
                    key={opt.label}
                    style={[styles.optionItem, selected && { backgroundColor: colors.primaryLight }]}
                    onPress={() => {
                      setRecurrenceRule(opt.value)
                      setCustomRepeat(null)
                      setShowRecurrencePicker(false)
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Repeat ${opt.label}`}
                    accessibilityState={{ selected }}
                  >
                    <Text style={[styles.optionItemText, selected && { color: accent, fontWeight: '600' }]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                )
              })}
              <TouchableOpacity
                key={CUSTOM_OPTION}
                style={[styles.optionItem, !!customRepeat && { backgroundColor: colors.primaryLight }]}
                onPress={() => {
                  if (!customRepeat) {
                    setCustomRepeat(customFromRule(recurrenceRule))
                    setRecurrenceRule(null)
                  }
                  setShowRecurrencePicker(false)
                }}
                accessibilityRole="button"
                accessibilityLabel="Repeat Custom"
                accessibilityHint="Set how often and when the repeat ends"
                accessibilityState={{ selected: !!customRepeat }}
              >
                <Text style={[styles.optionItemText, !!customRepeat && { color: accent, fontWeight: '600' }]}>
                  Custom...
                </Text>
              </TouchableOpacity>
            </View>
          )}
          {!repeatReadOnly && customRepeat ? (
            <CustomRepeatEditor
              value={customRepeat}
              startDate={startDate}
              editingSeries={!!isRecurring}
              onChange={setCustomRepeat}
            />
          ) : null}
        </View>

        {/* Reminder */}
        <View style={styles.field}>
          <Text style={styles.label}>Reminder</Text>
          <TouchableOpacity
            style={styles.pickerButton}
            onPress={() => togglePicker('reminder', showReminderPicker)}
            accessibilityLabel={`Reminder: ${reminderLabel}`}
            accessibilityRole="button"
            accessibilityState={{ expanded: showReminderPicker }}
          >
            <Text style={styles.pickerButtonText}>{reminderLabel}</Text>
          </TouchableOpacity>
          {showReminderPicker && (
            <View style={styles.optionsList}>
              {REMINDER_OPTIONS.map((opt) => {
                const selected = reminderMinutes === opt.value
                return (
                  <TouchableOpacity
                    key={opt.label}
                    style={[styles.optionItem, selected && { backgroundColor: colors.primaryLight }]}
                    onPress={() => {
                      reminderTouched.current = true
                      setReminderMinutes(opt.value)
                      setShowReminderPicker(false)
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Reminder ${opt.label}`}
                    accessibilityState={{ selected }}
                  >
                    <Text style={[styles.optionItemText, selected && { color: accent, fontWeight: '600' }]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </View>
          )}
        </View>

        {/* Countdown (#248): a flag of OpenSlate's own events */}
        {!isDeviceEvent ? (
          <View style={styles.field}>
            <ToggleRow
              label="Show countdown"
              hint={
                recurrenceRule || customRepeat || isRecurring
                  ? 'The calendar shows the days left to the next one, each time.'
                  : 'The calendar shows the days left.'
              }
              value={countdown}
              onValueChange={setCountdown}
            />
          </View>
        ) : null}

        {/* Description */}
        <View style={styles.field}>
          <Text style={styles.label}>Description</Text>
          <TextInput
            style={[styles.textInput, styles.textArea]}
            value={description}
            onChangeText={setDescription}
            placeholder="Add description"
            placeholderTextColor={colors.placeholder}
            multiline
            numberOfLines={4}
            accessibilityLabel="Event description"
          />
        </View>

        {/* Action Buttons */}
        <View style={styles.actions}>
          <TouchableOpacity
            ref={saveButtonRef}
            style={[styles.saveButton, { backgroundColor: accent }]}
            onPress={() => isRecurring ? showEditModePrompt('save') : handleSave(undefined)}
            accessibilityLabel="Save event"
            accessibilityRole="button"
          >
            <Text style={styles.saveButtonText}>{isEditing ? 'Update' : 'Create'} Event</Text>
          </TouchableOpacity>

          {isEditing && onDelete && (
            <TouchableOpacity
              ref={deleteButtonRef}
              style={styles.deleteButton}
              onPress={() => {
                Alert.alert(
                  'Delete Event',
                  'Are you sure you want to delete this event?',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Delete',
                      style: 'destructive',
                      onPress: () => isRecurring ? showEditModePrompt('delete') : handleDelete(undefined),
                    },
                  ]
                )
              }}
              accessibilityLabel="Delete event"
              accessibilityRole="button"
            >
              <Text style={styles.deleteButtonText}>Delete Event</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.cancelButton}
            onPress={onCancel}
            accessibilityLabel="Cancel"
            accessibilityRole="button"
          >
            <Text style={styles.cancelButtonText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </ScreenContainer>
    </AndroidKeyboardAvoider>
  )
}

/**
 * Android only: with edge-to-edge (the SDK 54 default) adjustResize does not
 * shrink a Modal, so the form still needs a KeyboardAvoidingView there. iOS
 * renders the children unwrapped and relies on automaticallyAdjustKeyboardInsets.
 */
const keyboardAvoiderStyles = StyleSheet.create({
  root: { flex: 1 },
})

function AndroidKeyboardAvoider({ children }: { children: React.ReactNode }) {
  if (Platform.OS !== 'android') return <>{children}</>
  return (
    <KeyboardAvoidingView style={keyboardAvoiderStyles.root} behavior="height" keyboardVerticalOffset={100}>
      {children}
    </KeyboardAvoidingView>
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  calendarChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    minHeight: 44,
    borderRadius: 22,
    marginRight: 8,
  },
  calendarDot: { width: 10, height: 10, borderRadius: 5 },
  calendarChipText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
  calendarFixed: { fontSize: 16, color: colors.textPrimary },
  deviceNote: { fontSize: 13, color: colors.textSecondary, marginBottom: 12 },
  container: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  scroll: {
    flex: 1,
  },
  // ScreenContainer supplies the side padding.
  scrollContent: {
    paddingTop: 16,
    paddingBottom: 40,
  },
  field: {
    marginBottom: 16,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 6,
  },
  textInput: {
    borderWidth: 1,
    borderColor: colors.borderInput,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: colors.textPrimary,
    backgroundColor: colors.background,
  },
  textArea: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    paddingVertical: 4,
  },
  pickerButton: {
    borderWidth: 1,
    borderColor: colors.borderInput,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: colors.background,
    minHeight: 44,
    justifyContent: 'center',
  },
  pickerButtonText: {
    fontSize: 15,
    color: colors.textPrimary,
  },
  timePickerScroll: {
    maxHeight: 160,
    marginTop: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
  },
  timeOption: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderLight,
    minHeight: 44,
    justifyContent: 'center',
  },
  timeOptionText: {
    fontSize: 15,
    color: colors.textSecondary,
  },
  durationRow: {
    flexDirection: 'row',
  },
  durationChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: colors.surfaceSecondary,
    marginRight: 8,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
  },
  durationChipText: {
    fontSize: 13,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  durationChipTextActive: {
    color: colors.textOnAccent,
    fontWeight: '600',
  },
  memberRow: {
    flexDirection: 'row',
  },
  memberAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  memberAvatarActive: {
    borderWidth: 3,
  },
  memberInitialText: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textOnAccent,
  },
  memberCheck: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionsList: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    overflow: 'hidden',
  },
  optionItem: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderLight,
    minHeight: 44,
    justifyContent: 'center',
  },
  optionItemText: {
    fontSize: 15,
    color: colors.textSecondary,
  },
  actions: {
    marginTop: 24,
    gap: 12,
  },
  saveButton: {
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  saveButtonText: {
    color: colors.textOnAccent,
    fontSize: 16,
    fontWeight: '600',
  },
  deleteButton: {
    backgroundColor: colors.dangerLight,
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  deleteButtonText: {
    color: colors.dangerText,
    fontSize: 16,
    fontWeight: '600',
  },
  cancelButton: {
    paddingVertical: 14,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  cancelButtonText: {
    color: colors.textSecondary,
    fontSize: 16,
  },
})
