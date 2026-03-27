import React, { useState, useCallback, useMemo } from 'react'
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActionSheetIOS,
} from 'react-native'
import {
  generate5MinIntervals,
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
  initialValues?: {
    id?: string
    title?: string
    start_time?: string
    end_time?: string
    all_day?: boolean
    location?: string
    description?: string
    member_id?: string
    color_override?: string
    recurrence_rule?: string
    reminder_minutes?: number
  }
  members: Member[]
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

const REMINDER_OPTIONS = [
  { value: null, label: 'None' },
  { value: 5, label: '5 minutes before' },
  { value: 10, label: '10 minutes before' },
  { value: 15, label: '15 minutes before' },
  { value: 30, label: '30 minutes before' },
  { value: 60, label: '1 hour before' },
]

function parseDate(iso: string): Date {
  return new Date(iso)
}

function formatDisplayDate(date: Date): string {
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ]
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return `${days[date.getDay()]}, ${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`
}

function formatDisplayTime(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h
  const ampm = h < 12 ? 'AM' : 'PM'
  return `${hour12}:${m.toString().padStart(2, '0')} ${ampm}`
}

export default function EventForm({
  initialValues,
  members,
  isRecurring,
  onSave,
  onDelete,
  onCancel,
}: EventFormProps) {
  const isEditing = !!initialValues?.id

  const now = new Date()
  const defaultStartDate = formatDateForInput(now)
  const defaultStartTime = roundTo5Min(formatTimeForInput(now))
  const defaultEndResult = addMinutesToTime(defaultStartTime, 60)

  const [title, setTitle] = useState(initialValues?.title || '')
  const [allDay, setAllDay] = useState(initialValues?.all_day || false)
  const [startDate, setStartDate] = useState(
    initialValues?.start_time ? formatDateForInput(parseDate(initialValues.start_time)) : defaultStartDate
  )
  const [startTime, setStartTime] = useState(
    initialValues?.start_time ? roundTo5Min(formatTimeForInput(parseDate(initialValues.start_time))) : defaultStartTime
  )
  const [endDate, setEndDate] = useState(
    initialValues?.end_time ? formatDateForInput(parseDate(initialValues.end_time)) : defaultStartDate
  )
  const [endTime, setEndTime] = useState(
    initialValues?.end_time
      ? roundTo5Min(formatTimeForInput(parseDate(initialValues.end_time)))
      : defaultEndResult.time
  )
  const [location, setLocation] = useState(initialValues?.location || '')
  const [description, setDescription] = useState(initialValues?.description || '')
  const [memberId, setMemberId] = useState<string | undefined>(initialValues?.member_id)
  const [recurrenceRule, setRecurrenceRule] = useState<string | null>(
    initialValues?.recurrence_rule || null
  )
  const [reminderMinutes, setReminderMinutes] = useState<number | null>(
    initialValues?.reminder_minutes ?? null
  )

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

  const timeIntervals = useMemo(() => generate5MinIntervals(), [])

  // Auto-bump end date on midnight crossing
  const handleDurationSelect = useCallback(
    (minutes: number) => {
      const result = addMinutesToTime(startTime, minutes)
      setEndTime(result.time)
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
      // Recalculate end time with same duration
      const startMins = parseInt(startTime.split(':')[0]) * 60 + parseInt(startTime.split(':')[1])
      const endMins = parseInt(endTime.split(':')[0]) * 60 + parseInt(endTime.split(':')[1])
      let duration = endMins - startMins
      if (duration <= 0) duration = 60
      const result = addMinutesToTime(time, duration)
      setEndTime(result.time)
      if (result.crossesMidnight) {
        const sd = new Date(startDate + 'T00:00:00')
        sd.setDate(sd.getDate() + 1)
        setEndDate(formatDateForInput(sd))
      }
    },
    [startTime, endTime, startDate]
  )

  const handleEndTimeSelect = useCallback(
    (time: string) => {
      setEndTime(time)
      setShowEndTimePicker(false)
    },
    []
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
        : `${endDate}T${endTime}:00`

      onSave(
        {
          title: title.trim(),
          start_time: startISO,
          end_time: endISO,
          all_day: allDay,
          location: location.trim() || undefined,
          description: description.trim() || undefined,
          member_id: memberId,
          recurrence_rule: recurrenceRule || undefined,
          reminder_minutes: reminderMinutes || undefined,
        },
        editMode
      )
    },
    [title, allDay, startDate, startTime, endDate, endTime, location, description, memberId, recurrenceRule, reminderMinutes, onSave]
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

      if (Platform.OS === 'ios') {
        const options =
          action === 'save'
            ? ['Edit this event only', 'This and following events', 'All events', 'Cancel']
            : ['Delete this event only', 'This and following events', 'All events', 'Cancel']

        ActionSheetIOS.showActionSheetWithOptions(
          {
            options,
            destructiveButtonIndex: action === 'delete' ? 0 : undefined,
            cancelButtonIndex: 3,
          },
          (buttonIndex) => {
            const modes: EditMode[] = ['this', 'thisAndFollowing', 'all']
            if (buttonIndex < 3) {
              if (action === 'save') handleSave(modes[buttonIndex])
              else handleDelete(modes[buttonIndex])
            }
          }
        )
      } else {
        // Android: use Alert
        Alert.alert(
          action === 'save' ? 'Edit Recurring Event' : 'Delete Recurring Event',
          'How would you like to apply this change?',
          [
            { text: 'This event only', onPress: () => action === 'save' ? handleSave('this') : handleDelete('this') },
            { text: 'This and following', onPress: () => action === 'save' ? handleSave('thisAndFollowing') : handleDelete('thisAndFollowing') },
            { text: 'All events', onPress: () => action === 'save' ? handleSave('all') : handleDelete('all') },
            { text: 'Cancel', style: 'cancel' },
          ]
        )
      }
    },
    [isRecurring, handleSave, handleDelete]
  )

  const recurrenceLabel = useMemo(() => {
    const opt = RECURRENCE_OPTIONS.find((o) => o.value === recurrenceRule)
    return opt?.label || 'None'
  }, [recurrenceRule])

  const reminderLabel = useMemo(() => {
    const opt = REMINDER_OPTIONS.find((o) => o.value === reminderMinutes)
    return opt?.label || 'None'
  }, [reminderMinutes])

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={100}
    >
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* Title */}
        <View style={styles.field}>
          <Text style={styles.label}>Title</Text>
          <TextInput
            style={styles.textInput}
            value={title}
            onChangeText={setTitle}
            placeholder="Event title"
            accessibilityLabel="Event title"
            autoFocus={!isEditing}
          />
        </View>

        {/* All Day Switch */}
        <View style={styles.switchRow}>
          <Text style={styles.label}>All Day</Text>
          <Switch
            value={allDay}
            onValueChange={setAllDay}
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
          >
            <Text style={styles.pickerButtonText}>
              {formatDisplayDate(new Date(startDate + 'T00:00:00'))}
            </Text>
          </TouchableOpacity>
          {showStartDatePicker && (
            <ScrollView horizontal style={styles.datePickerScroll} showsHorizontalScrollIndicator={false}>
              {Array.from({ length: 60 }, (_, i) => {
                const d = new Date()
                d.setDate(d.getDate() + i - 7)
                const val = formatDateForInput(d)
                return (
                  <TouchableOpacity
                    key={val}
                    style={[styles.dateChip, val === startDate && styles.dateChipActive]}
                    onPress={() => { setStartDate(val); setShowStartDatePicker(false) }}
                  >
                    <Text style={[styles.dateChipText, val === startDate && styles.dateChipTextActive]}>
                      {formatDisplayDate(d)}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          )}
        </View>

        {/* Start Time (if not all-day) */}
        {!allDay && (
          <View style={styles.field}>
            <Text style={styles.label}>Start Time</Text>
            <TouchableOpacity
              style={styles.pickerButton}
              onPress={() => togglePicker('startTime', showStartTimePicker)}
              accessibilityLabel={`Start time: ${formatDisplayTime(startTime)}`}
            >
              <Text style={styles.pickerButtonText}>{formatDisplayTime(startTime)}</Text>
            </TouchableOpacity>
            {showStartTimePicker && (
              <ScrollView style={styles.timePickerScroll} nestedScrollEnabled>
                {timeIntervals.map((interval) => (
                  <TouchableOpacity
                    key={interval.value}
                    style={[
                      styles.timeOption,
                      interval.value === startTime && styles.timeOptionActive,
                    ]}
                    onPress={() => handleStartTimeSelect(interval.value)}
                  >
                    <Text
                      style={[
                        styles.timeOptionText,
                        interval.value === startTime && styles.timeOptionTextActive,
                      ]}
                    >
                      {interval.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>
        )}

        {/* End Time (if not all-day) */}
        {!allDay && (
          <View style={styles.field}>
            <Text style={styles.label}>End Time</Text>
            <TouchableOpacity
              style={styles.pickerButton}
              onPress={() => togglePicker('endTime', showEndTimePicker)}
              accessibilityLabel={`End time: ${formatDisplayTime(endTime)}`}
            >
              <Text style={styles.pickerButtonText}>{formatDisplayTime(endTime)}</Text>
            </TouchableOpacity>
            {showEndTimePicker && (
              <ScrollView style={styles.timePickerScroll} nestedScrollEnabled>
                {timeIntervals.map((interval) => (
                  <TouchableOpacity
                    key={interval.value}
                    style={[
                      styles.timeOption,
                      interval.value === endTime && styles.timeOptionActive,
                    ]}
                    onPress={() => handleEndTimeSelect(interval.value)}
                  >
                    <Text
                      style={[
                        styles.timeOptionText,
                        interval.value === endTime && styles.timeOptionTextActive,
                      ]}
                    >
                      {interval.label}
                    </Text>
                  </TouchableOpacity>
                ))}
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
                    style={[styles.durationChip, isActive && styles.durationChipActive]}
                    onPress={() => handleDurationSelect(opt.minutes)}
                    accessibilityLabel={`Set duration to ${opt.label}`}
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
            accessibilityLabel="Event location"
          />
        </View>

        {/* Member Picker */}
        {members.length > 0 && (
          <View style={styles.field}>
            <Text style={styles.label}>Assign To</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.memberRow}>
              <TouchableOpacity
                style={[styles.memberAvatar, !memberId && styles.memberAvatarActive]}
                onPress={() => setMemberId(undefined)}
                accessibilityLabel="Unassigned"
              >
                <Text style={styles.memberInitialText}>-</Text>
              </TouchableOpacity>
              {members.map((member) => (
                <TouchableOpacity
                  key={member.id}
                  style={[
                    styles.memberAvatar,
                    { backgroundColor: member.color || '#3B82F6' },
                    memberId === member.id && styles.memberAvatarActive,
                  ]}
                  onPress={() => setMemberId(member.id)}
                  accessibilityLabel={`Assign to ${member.name}`}
                >
                  <Text style={styles.memberInitialText}>
                    {member.name.charAt(0).toUpperCase()}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        {/* Recurrence */}
        <View style={styles.field}>
          <Text style={styles.label}>Repeat</Text>
          <TouchableOpacity
            style={styles.pickerButton}
            onPress={() => togglePicker('recurrence', showRecurrencePicker)}
            accessibilityLabel={`Repeat: ${recurrenceLabel}`}
          >
            <Text style={styles.pickerButtonText}>{recurrenceLabel}</Text>
          </TouchableOpacity>
          {showRecurrencePicker && (
            <View style={styles.optionsList}>
              {RECURRENCE_OPTIONS.map((opt) => (
                <TouchableOpacity
                  key={opt.label}
                  style={[
                    styles.optionItem,
                    recurrenceRule === opt.value && styles.optionItemActive,
                  ]}
                  onPress={() => {
                    setRecurrenceRule(opt.value)
                    setShowRecurrencePicker(false)
                  }}
                >
                  <Text
                    style={[
                      styles.optionItemText,
                      recurrenceRule === opt.value && styles.optionItemTextActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>

        {/* Reminder */}
        <View style={styles.field}>
          <Text style={styles.label}>Reminder</Text>
          <TouchableOpacity
            style={styles.pickerButton}
            onPress={() => togglePicker('reminder', showReminderPicker)}
            accessibilityLabel={`Reminder: ${reminderLabel}`}
          >
            <Text style={styles.pickerButtonText}>{reminderLabel}</Text>
          </TouchableOpacity>
          {showReminderPicker && (
            <View style={styles.optionsList}>
              {REMINDER_OPTIONS.map((opt) => (
                <TouchableOpacity
                  key={opt.label}
                  style={[
                    styles.optionItem,
                    reminderMinutes === opt.value && styles.optionItemActive,
                  ]}
                  onPress={() => {
                    setReminderMinutes(opt.value)
                    setShowReminderPicker(false)
                  }}
                >
                  <Text
                    style={[
                      styles.optionItemText,
                      reminderMinutes === opt.value && styles.optionItemTextActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>

        {/* Description */}
        <View style={styles.field}>
          <Text style={styles.label}>Description</Text>
          <TextInput
            style={[styles.textInput, styles.textArea]}
            value={description}
            onChangeText={setDescription}
            placeholder="Add description"
            multiline
            numberOfLines={4}
            accessibilityLabel="Event description"
          />
        </View>

        {/* Action Buttons */}
        <View style={styles.actions}>
          <TouchableOpacity
            style={styles.saveButton}
            onPress={() => isRecurring ? showEditModePrompt('save') : handleSave(undefined)}
            accessibilityLabel="Save event"
            accessibilityRole="button"
          >
            <Text style={styles.saveButtonText}>{isEditing ? 'Update' : 'Create'} Event</Text>
          </TouchableOpacity>

          {isEditing && onDelete && (
            <TouchableOpacity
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
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  field: {
    marginBottom: 16,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 6,
  },
  textInput: {
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#111',
    backgroundColor: '#F9FAFB',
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
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#F9FAFB',
    minHeight: 44,
    justifyContent: 'center',
  },
  pickerButtonText: {
    fontSize: 15,
    color: '#111',
  },
  datePickerScroll: {
    marginTop: 8,
    maxHeight: 44,
  },
  dateChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#F3F4F6',
    marginRight: 6,
    minHeight: 36,
    justifyContent: 'center',
  },
  dateChipActive: {
    backgroundColor: '#3B82F6',
  },
  dateChipText: {
    fontSize: 13,
    color: '#374151',
  },
  dateChipTextActive: {
    color: '#fff',
    fontWeight: '600',
  },
  timePickerScroll: {
    maxHeight: 160,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 8,
  },
  timeOption: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#F3F4F6',
    minHeight: 44,
    justifyContent: 'center',
  },
  timeOptionActive: {
    backgroundColor: '#EFF6FF',
  },
  timeOptionText: {
    fontSize: 15,
    color: '#374151',
  },
  timeOptionTextActive: {
    color: '#3B82F6',
    fontWeight: '600',
  },
  durationRow: {
    flexDirection: 'row',
  },
  durationChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#F3F4F6',
    marginRight: 8,
    minHeight: 36,
    justifyContent: 'center',
  },
  durationChipActive: {
    backgroundColor: '#3B82F6',
  },
  durationChipText: {
    fontSize: 13,
    color: '#374151',
    fontWeight: '500',
  },
  durationChipTextActive: {
    color: '#fff',
    fontWeight: '600',
  },
  memberRow: {
    flexDirection: 'row',
  },
  memberAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  memberAvatarActive: {
    borderColor: '#3B82F6',
    borderWidth: 3,
  },
  memberInitialText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#fff',
  },
  optionsList: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 8,
    overflow: 'hidden',
  },
  optionItem: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#F3F4F6',
    minHeight: 44,
    justifyContent: 'center',
  },
  optionItemActive: {
    backgroundColor: '#EFF6FF',
  },
  optionItemText: {
    fontSize: 15,
    color: '#374151',
  },
  optionItemTextActive: {
    color: '#3B82F6',
    fontWeight: '600',
  },
  actions: {
    marginTop: 24,
    gap: 12,
  },
  saveButton: {
    backgroundColor: '#3B82F6',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  saveButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  deleteButton: {
    backgroundColor: '#FEE2E2',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  deleteButtonText: {
    color: '#DC2626',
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
    color: '#6B7280',
    fontSize: 16,
  },
})
