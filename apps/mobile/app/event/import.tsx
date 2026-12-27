import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native'
import { Text, TextInput } from '../../components/ui/Text'
import * as Calendar from 'expo-calendar'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Stack, useRouter } from 'expo-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { usePresented } from '../../hooks/usePresented'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useCalendarTargets } from '../../hooks/useDeviceCalendars'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import EventForm from '../../components/events/EventForm'
import { ReviewRow } from '../../components/event-import/ReviewRow'
import { openAppSettings } from '../../components/recipes/importPhoto'
import { pdfReadingAvailable, pickPdfText, pickPhotoText, type PickedText } from '../../components/event-import/pickers'
import { getRepos } from '../../lib/db/client'
import { householdTodayKey } from '../../lib/dates'
import { createEvent, deleteEvent, eventFieldsFromForm } from '../../lib/event-series'
import { expandEventRows } from '../../lib/recurrence'
import { LOCAL_TARGET } from '../../lib/external-calendar/device/constants'
import { createDeviceEvent, deleteDeviceEvent, type DeviceEventInput } from '../../lib/external-calendar/device/write'
import { targetLabel } from '../../lib/external-calendar/device/targets'
import { parseWallClock } from '../../lib/wallclock'
import { toggleMemberId } from '../../lib/member-assign'
import { parseEvents } from '../../lib/event-import/parse'
import { addBatch, undoBatch, type AddDeps, type CreatedRef } from '../../lib/event-import/add-batch'
import { candidateDays, deviceEventToExisting, loadExistingKeys } from '../../lib/event-import/existing'
import {
  addLabel, applyExisting, canAdd as canAddNow, daysWithEdited, itemsFromCandidates, selectedItems, setAllChecked, toggleItem, updateItemValues,
  type ExistingEvent, type ReviewItem, type ReviewValues,
} from '../../lib/event-import/review'
import type { SkippedLine } from '../../lib/event-import/types'
import type { PhotoSource } from '../../lib/recipe-import/photo-flow'

type Phase = 'source' | 'review' | 'added'

const MAX_SKIPPED_SHOWN = 8

/**
 * Import events (Calendar "+" menu). The text of a photo, a PDF or a paste is
 * found by the pure parser in lib/event-import, shown for review, and only the
 * ticked events are saved when the person taps Add. Everything happens on the
 * device: photos are read with Apple Vision, a PDF with PDFKit, and nothing is
 * sent anywhere. Photos are not kept.
 */
export default function ImportEventsScreen() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const { household, members, timezone } = useHousehold()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const { targets, defaultId } = useCalendarTargets()

  const [phase, setPhase] = useState<Phase>('source')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [cameraDenied, setCameraDenied] = useState(false)
  const [items, setItems] = useState<ReviewItem[]>([])
  const [skipped, setSkipped] = useState<SkippedLine[]>([])
  const [existing, setExisting] = useState<Set<string>>(new Set())
  const [notes, setNotes] = useState<string[]>([])
  /** What the PDF reader said about pages it did not read; shown with the events too. */
  const [sourceNote, setSourceNote] = useState<string | null>(null)
  /** The days the duplicate check reads: where the found events start. */
  const [days, setDays] = useState<string[]>([])
  const [checking, setChecking] = useState(false)
  const [memberIds, setMemberIds] = useState<string[]>([])
  const [calendarId, setCalendarId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [created, setCreated] = useState<CreatedRef[]>([])
  const [outcome, setOutcome] = useState<string | null>(null)
  const editorVisible = usePresented(editingId !== null)

  const mounted = useRef(true)
  const running = useRef(false)
  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )

  const chosenCalendar = calendarId ?? defaultId
  const deviceTarget = chosenCalendar !== LOCAL_TARGET
  const chosenTarget = targets.find((t) => t.id === chosenCalendar)
  // The reminder lead from Settings, which the event form also starts a new event with.
  const { data: notificationPrefs, isPending: reminderPending } = useQuery({
    queryKey: ['notification-prefs'],
    queryFn: async () => (await getRepos()).notificationPrefs.get(),
  })
  const defaultReminder = notificationPrefs?.event_reminders ? notificationPrefs.event_reminder_minutes : null
  const tz = timezone ?? null
  const pdfOk = pdfReadingAvailable()
  const todayKey = householdTodayKey(tz)

  // ---- Reading a source ----

  const append = useCallback((incoming: string) => {
    setText((prev) => (prev.trim() === '' ? incoming : `${prev.trimEnd()}\n\n${incoming}`))
    setMessage('Check the text below against your document and fix any mistakes, then tap Find events.')
  }, [])

  const handlePicked = useCallback(
    (r: PickedText) => {
      if (!mounted.current) return
      if (r.kind === 'text') {
        append(r.text)
        if (r.note) {
          setMessage((m) => `${m ?? ''} ${r.note}`.trim())
          setSourceNote(r.note)
        }
      } else if (r.kind !== 'cancelled') {
        setMessage(r.message)
        setCameraDenied(r.kind === 'denied')
      }
    },
    [append]
  )

  const read = useCallback(
    async (pick: () => Promise<PickedText>) => {
      if (running.current) return
      running.current = true
      setBusy(true)
      setMessage(null)
      setCameraDenied(false)
      try {
        handlePicked(await pick())
      } finally {
        running.current = false
        if (mounted.current) setBusy(false)
      }
    },
    [handlePicked]
  )

  const readPhoto = (source: PhotoSource) => void read(() => pickPhotoText(source))
  const readPdf = () => void read(pickPdfText)

  // ---- Finding events ----

  const findEvents = useCallback(async () => {
    if (running.current || text.trim() === '' || !household?.id) return
    running.current = true
    setBusy(true)
    try {
      const parsed = parseEvents(text, householdTodayKey(tz))
      // The duplicate check runs in the effect below, so it also runs again when the calendar to add to changes.
      setExisting(new Set())
      setDays(candidateDays(parsed.candidates))
      setItems(itemsFromCandidates(parsed.candidates, new Set()))
      setSkipped(parsed.skipped)
      setNotes(sourceNote ? [...parsed.notes, sourceNote] : parsed.notes)
      setPhase('review')
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }, [text, household?.id, tz, sourceNote])

  // Which of the found events are already on the calendar: OpenSlate's and the chosen device calendar's. Read only.
  useEffect(() => {
    if (phase !== 'review' || !household?.id || days.length === 0) return
    let cancelled = false
    setChecking(true)
    const householdId = household.id
    void (async () => {
      const repos = await getRepos()
      const keys = await loadExistingKeys(days, {
        local: async (start, end): Promise<ExistingEvent[]> => expandEventRows(await repos.events.listRange(householdId, start, end), start, end),
        device:
          deviceTarget && tz
            ? async (day, next): Promise<ExistingEvent[]> => {
                const events = await Calendar.getEventsAsync([chosenCalendar], parseWallClock(`${day}T00:00:00`, tz), parseWallClock(`${next}T00:00:00`, tz))
                return events.map((e) => deviceEventToExisting(e, tz)).filter((e): e is ExistingEvent => e !== null)
              }
            : undefined,
      })
      if (cancelled || !mounted.current) return
      setExisting(keys)
      setItems((prev) => applyExisting(prev, keys))
      setChecking(false)
    })().catch(() => {
      if (!cancelled && mounted.current) setChecking(false)
    })
    return () => {
      cancelled = true
    }
  }, [phase, household?.id, days, deviceTarget, chosenCalendar, tz])

  // ---- Reviewing ----

  const onToggle = useCallback((id: string) => setItems((prev) => toggleItem(prev, id)), [])
  const onTitle = useCallback(
    (id: string, title: string) =>
      setItems((prev) => {
        const it = prev.find((p) => p.id === id)
        return it ? updateItemValues(prev, id, { ...it.values, title }, existing) : prev
      }),
    [existing]
  )
  const onFormSave = useCallback(
    (values: Record<string, unknown>) => {
      if (editingId === null) return
      const id = editingId
      // The form reports "None" as no value; 0 keeps that choice from being replaced by the Settings reminder later.
      const saved = { ...(values as unknown as ReviewValues) }
      saved.reminder_minutes = saved.reminder_minutes ?? 0
      setItems((prev) => updateItemValues(prev, id, saved, existing))
      // A date changed in the form may be on a day the duplicate check has not read yet.
      setDays((prev) => daysWithEdited(prev, saved))
      setEditingId(null)
    },
    [editingId, existing]
  )

  const selected = selectedItems(items)
  const editing = items.find((i) => i.id === editingId) ?? null

  // ---- Adding and undoing ----

  const deps = useMemo<AddDeps>(
    () => ({
      createLocalBatch: async (list) => {
        const householdId = household?.id
        if (!householdId) throw new Error('No household')
        // One transaction: if one event cannot be saved, none of them is.
        return (await getRepos()).tx(async (r) => {
          const ids: string[] = []
          for (const values of list) {
            ids.push(await createEvent(r, householdId, eventFieldsFromForm(values as unknown as Record<string, unknown>)))
          }
          return ids
        })
      },
      createDevice: async (calendarId, values) => {
        if (!tz) throw new Error('The household time zone is not known yet.')
        return createDeviceEvent(calendarId, values as unknown as DeviceEventInput, tz)
      },
      deleteLocal: async (id) => deleteEvent(await getRepos(), { id }),
      deleteDevice: async (calendarId, id, startTime, allDay, recurring) => {
        if (!tz) throw new Error('The household time zone is not known yet.')
        const [y, m, d] = startTime.slice(0, 10).split('-').map(Number)
        const start = allDay ? new Date(y, m - 1, d, 0, 0, 0) : parseWallClock(startTime, tz)
        await deleteDeviceEvent({
          ref: { eventId: id, start: start.toISOString() },
          original: { recurring, readOnly: false, calendarId },
          // A repeating event goes from its first occurrence onward, so none of the repeats is left behind.
          editMode: recurring ? 'thisAndFollowing' : undefined,
        })
      },
    }),
    [household?.id, tz]
  )

  const refreshCalendar = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['events', household?.id] }),
      queryClient.invalidateQueries({ queryKey: ['external-events'] }),
    ])
  }, [queryClient, household?.id])

  const add = useCallback(async () => {
    if (running.current || selected.length === 0) return
    running.current = true
    setBusy(true)
    try {
      const result = await addBatch(items, { calendarId: chosenCalendar, localTarget: LOCAL_TARGET, memberIds: deviceTarget ? [] : memberIds, defaultReminderMinutes: defaultReminder }, deps)
      await refreshCalendar()
      if (!mounted.current) return
      setCreated(result.created)
      const added = result.created.length
      const failed = result.failed.length
      setOutcome(
        `Added ${added} ${added === 1 ? 'event' : 'events'}.` +
          (failed > 0 ? ` ${failed} could not be added: ${result.failed.map((f) => `${f.title} (${f.message})`).join('; ')}` : '')
      )
      setPhase('added')
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }, [items, selected.length, chosenCalendar, deviceTarget, memberIds, defaultReminder, deps, refreshCalendar])

  const undo = useCallback(async () => {
    if (running.current || created.length === 0) return
    running.current = true
    setBusy(true)
    try {
      const r = await undoBatch(created, deps)
      await refreshCalendar()
      if (!mounted.current) return
      setCreated([])
      setOutcome(
        `Removed ${r.removed} ${r.removed === 1 ? 'event' : 'events'}.` +
          (r.failed > 0 ? ` ${r.failed} could not be removed. Delete them from the calendar.` : '')
      )
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }, [created, deps, refreshCalendar])

  const pickButton = (label: string, a11y: string, onPress: () => void, disabled = false) => (
    <TouchableOpacity
      key={label}
      style={[styles.sourceButton, { borderColor: accent }, (busy || disabled) && styles.disabled]}
      onPress={onPress}
      disabled={busy || disabled}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled: busy || disabled }}
    >
      <Text style={[styles.sourceButtonText, { color: accent }]}>{label}</Text>
    </TouchableOpacity>
  )

  // ---- Screens ----

  // While a read or an add runs, the person cannot leave: the swipe back and the back button are off.
  const header = <Stack.Screen options={{ title: 'Import events', gestureEnabled: !busy, headerBackVisible: !busy }} />

  if (phase === 'source') {
    const canFind = text.trim() !== '' && !busy
    return (
      <View style={styles.container}>
        {header}
        <ScrollView contentContainerStyle={[contentStyle, styles.content]} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
          <Text style={styles.help}>
            Choose a photo or a PDF of a school calendar, a team schedule or an invitation, or paste an email. OpenSlate reads
            it on this device: nothing is uploaded and photos are not kept. You check every event before anything is added.
          </Text>
          <View style={styles.buttons}>
            {pickButton('Take photo', 'Take a photo of the document', () => readPhoto('camera'))}
            {pickButton('Choose photo', 'Choose a photo from your library', () => readPhoto('library'))}
            {pickButton('Choose PDF', 'Choose a PDF file', readPdf, !pdfOk)}
          </View>
          {!pdfOk ? <Text style={styles.small}>Reading a PDF needs the latest version of the app.</Text> : null}
          {busy ? (
            <View style={styles.busyRow} accessibilityLiveRegion="polite">
              <ActivityIndicator color={accent} />
              <Text style={styles.small}>Reading on this device...</Text>
            </View>
          ) : null}
          {message ? (
            <View accessibilityLiveRegion="polite">
              <Text style={styles.message}>{message}</Text>
              {cameraDenied ? (
                <TouchableOpacity
                  style={[styles.sourceButton, { borderColor: accent }]}
                  onPress={() => void openAppSettings()}
                  accessibilityRole="button"
                  accessibilityLabel="Open Settings to allow the camera"
                >
                  <Text style={[styles.sourceButtonText, { color: accent }]}>Open Settings</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
          <Text style={styles.label}>Text to read (paste here)</Text>
          <TextInput
            style={styles.textBox}
            value={text}
            onChangeText={setText}
            multiline
            textAlignVertical="top"
            placeholder="Paste an email, a schedule or a list of dates"
            placeholderTextColor={colors.placeholder}
            accessibilityLabel="Text to read for events"
            autoCorrect={false}
          />
          <Text style={styles.small}>
            Works best on lines such as "Mar 5 Picture Day" or a date followed by its events. Times with no morning or evening marker are skipped unless they use 24 hours, like 16:30. Month grids, tables and
            handwriting are read poorly: fix the text above before you continue.
          </Text>
          <TouchableOpacity
            style={[styles.primary, { backgroundColor: canFind ? accent : colors.surfaceSecondary }]}
            onPress={() => void findEvents()}
            disabled={!canFind}
            accessibilityRole="button"
            accessibilityLabel="Find events in the text"
            accessibilityState={{ disabled: !canFind }}
          >
            <Text style={[styles.primaryText, { color: canFind ? colors.textOnAccent : colors.textDisabled }]}>Find events</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    )
  }

  if (phase === 'added') {
    return (
      <View style={styles.container}>
        {header}
        <ScrollView contentContainerStyle={[contentStyle, styles.content]}>
          <Text style={styles.heading} accessibilityLiveRegion="polite">
            {outcome}
          </Text>
          <View style={styles.buttons}>
            {created.length > 0 ? (
              <TouchableOpacity
                style={[styles.sourceButton, { borderColor: colors.danger }, busy && styles.disabled]}
                onPress={() => void undo()}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={`Undo: remove the ${created.length} ${created.length === 1 ? 'event' : 'events'} just added`}
                accessibilityState={{ disabled: busy }}
              >
                <Text style={[styles.sourceButtonText, { color: colors.danger }]}>Undo</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.sourceButton, { borderColor: accent }]}
                onPress={() => setPhase('review')}
                accessibilityRole="button"
                accessibilityLabel="Back to the list of events"
              >
                <Text style={[styles.sourceButtonText, { color: accent }]}>Back to the list</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[styles.primaryInline, { backgroundColor: accent }, busy && styles.disabled]}
              onPress={() => router.back()}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Done"
              accessibilityState={{ disabled: busy }}
            >
              <Text style={[styles.primaryText, { color: colors.textOnAccent }]}>Done</Text>
            </TouchableOpacity>
          </View>
          {created.length > 0 ? <Text style={styles.small}>Undo is available until you leave this screen.</Text> : null}
        </ScrollView>
      </View>
    )
  }

  const anyChecked = selected.length > 0
  // Add waits for the Settings reminder, so the events are not saved before their default reminder is known.
  const canAdd = anyChecked && canAddNow({ selected: selected.length, busy, checking, reminderPending })

  const listHeader =
    items.length === 0 ? (
      <Text style={styles.message} accessibilityLiveRegion="polite">
        No events were found. Go back and check the text: each event needs a date, and a time or a title on the same line.
      </Text>
    ) : (
      <View>
        {notes.map((n) => (
          <Text key={n} style={styles.message}>
            {n}
          </Text>
        ))}
        <View style={styles.summaryRow}>
          <Text style={styles.heading} accessibilityLiveRegion="polite">
            {items.length} {items.length === 1 ? 'event' : 'events'} found
          </Text>
          <TouchableOpacity
            style={styles.linkButton}
            onPress={() => setItems((prev) => setAllChecked(prev, !prev.every((p) => p.checked)))}
            accessibilityRole="button"
            accessibilityLabel={items.every((i) => i.checked) ? 'Untick all events' : 'Tick all events'}
          >
            <Text style={[styles.linkText, { color: accent }]}>{items.every((i) => i.checked) ? 'Select none' : 'Select all'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    )

  const listFooter = (
    <View>
      {items.length > 0 && !deviceTarget && members.length > 0 ? (
        <>
          <Text style={styles.label}>Who is it for? (optional)</Text>
          <View style={styles.chips}>
            {members.map((m) => {
              const on = memberIds.includes(m.id)
              return (
                <TouchableOpacity
                  key={m.id}
                  style={[styles.chip, on && { backgroundColor: accent, borderColor: accent }]}
                  onPress={() => setMemberIds((prev) => toggleMemberId(prev, m.id))}
                  accessibilityRole="checkbox"
                  accessibilityLabel={m.name}
                  accessibilityState={{ checked: on }}
                >
                  <Text style={[styles.chipText, on && { color: colors.textOnAccent }]}>{m.name}</Text>
                </TouchableOpacity>
              )
            })}
          </View>
        </>
      ) : null}

      {items.length > 0 && targets.length > 1 ? (
        <>
          <Text style={styles.label}>Add to calendar</Text>
          <View style={styles.chips}>
            {targets.map((t) => {
              const on = t.id === chosenCalendar
              return (
                <TouchableOpacity
                  key={t.id}
                  style={[styles.chip, on && { backgroundColor: accent, borderColor: accent }]}
                  onPress={() => setCalendarId(t.id)}
                  accessibilityRole="radio"
                  accessibilityLabel={targetLabel(t)}
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.chipText, on && { color: colors.textOnAccent }]}>{t.label}</Text>
                </TouchableOpacity>
              )
            })}
          </View>
        </>
      ) : null}

      {skipped.length > 0 ? (
        <View style={styles.skipped}>
          <Text style={styles.label}>
            {skipped.length} {skipped.length === 1 ? 'line looked' : 'lines looked'} like an event but was left out
          </Text>
          {skipped.slice(0, MAX_SKIPPED_SHOWN).map((s, i) => (
            <Text key={`${i}-${s.line}`} style={styles.small}>
              {s.line} ({s.reason})
            </Text>
          ))}
        </View>
      ) : null}

      <View style={styles.buttons}>
        <TouchableOpacity
          style={[styles.sourceButton, { borderColor: accent }, busy && styles.disabled]}
          onPress={() => setPhase('source')}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Back to the text"
          accessibilityState={{ disabled: busy }}
        >
          <Text style={[styles.sourceButtonText, { color: accent }]}>Back to the text</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.primaryInline, { backgroundColor: canAdd ? accent : colors.surfaceSecondary }]}
          onPress={() => void add()}
          disabled={!canAdd}
          accessibilityRole="button"
          accessibilityLabel={addLabel(selected.length)}
          accessibilityState={{ disabled: !canAdd }}
        >
          <Text style={[styles.primaryText, { color: canAdd ? colors.textOnAccent : colors.textDisabled }]}>
            {addLabel(selected.length)}
          </Text>
        </TouchableOpacity>
      </View>
      {checking ? <Text style={styles.small}>Checking your calendar for events that are already there...</Text> : null}
    </View>
  )

  return (
    <View style={styles.container}>
      {header}
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <ReviewRow item={item} today={todayKey} onToggle={onToggle} onTitle={onTitle} onEdit={setEditingId} />}
        ListHeaderComponent={listHeader}
        ListFooterComponent={listFooter}
        contentContainerStyle={[contentStyle, styles.content]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        initialNumToRender={12}
        windowSize={7}
      />

      <Modal visible={editorVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setEditingId(null)}>
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.heading}>Edit event</Text>
          </View>
          {editing ? (
            <EventForm
              initialValues={editing.values}
              defaultCalendarId={chosenCalendar}
              fixedCalendar={deviceTarget && chosenTarget ? { name: chosenTarget.label, sourceName: chosenTarget.sourceName } : undefined}
              members={deviceTarget ? [] : members.map((m) => ({ id: m.id, name: m.name, color: m.color, avatar_url: m.avatar_url }))}
              onSave={onFormSave}
              onCancel={() => setEditingId(null)}
            />
          ) : null}
        </SafeAreaView>
      </Modal>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: spacing.lg, paddingBottom: spacing.xxl },
    help: { fontSize: 15, color: colors.textSecondary, marginBottom: spacing.lg, lineHeight: 21 },
    buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginVertical: spacing.md },
    sourceButton: {
      minHeight: MIN_TAP_TARGET,
      paddingHorizontal: spacing.lg,
      borderRadius: 10,
      borderWidth: 1.5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sourceButtonText: { fontSize: 16, fontWeight: '600' },
    disabled: { opacity: 0.45 },
    busyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginVertical: spacing.sm },
    message: { fontSize: 15, color: colors.textPrimary, marginVertical: spacing.sm, lineHeight: 21 },
    label: { fontSize: 14, fontWeight: '600', color: colors.textSecondary, marginTop: spacing.lg, marginBottom: spacing.xs },
    textBox: {
      minHeight: 200,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      backgroundColor: colors.surface,
      color: colors.textPrimary,
      padding: spacing.md,
      fontSize: 16,
    },
    small: { fontSize: 13, color: colors.textSecondary, marginTop: spacing.xs, lineHeight: 18 },
    primary: {
      minHeight: MIN_TAP_TARGET,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: spacing.lg,
    },
    primaryInline: {
      minHeight: MIN_TAP_TARGET,
      paddingHorizontal: spacing.xl,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryText: { fontSize: 16, fontWeight: '700' },
    heading: { fontSize: 18, fontWeight: '700', color: colors.textPrimary },
    summaryRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
    linkButton: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', paddingHorizontal: spacing.sm },
    linkText: { fontSize: 16, fontWeight: '600' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    chip: {
      minHeight: MIN_TAP_TARGET,
      paddingHorizontal: spacing.lg,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    chipText: { fontSize: 15, color: colors.textPrimary, fontWeight: '500' },
    skipped: { marginTop: spacing.lg },
    modalContainer: { flex: 1, backgroundColor: colors.surface },
    modalHeader: {
      padding: spacing.lg,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
  })
