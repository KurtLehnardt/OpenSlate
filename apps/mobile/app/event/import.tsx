import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native'
import { Text } from '../../components/ui/Text'
import { LongTextField } from '../../components/ui/LongTextField'
import * as Calendar from 'expo-calendar'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Stack, useRouter } from 'expo-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAnnounce } from '../../hooks/useAnnounce'
import { useDocumentProvider } from '../../hooks/useDocumentProvider'
import { usePresented } from '../../hooks/usePresented'
import { useListsQuery } from '../../hooks/queries/useListsQuery'
import { useSendDocument, type DocumentResult } from '../../hooks/useSendDocument'
import { PREPARING_PHOTOS } from '../../hooks/useSendPhotos'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useCalendarTargets } from '../../hooks/useDeviceCalendars'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { SendPhotoSheets } from '../../components/ai/SendPhotoSheets'
import { ExtraRow } from '../../components/event-import/ExtraRow'
import EventForm from '../../components/events/EventForm'
import { ReviewRow } from '../../components/event-import/ReviewRow'
import { discardPagePhotos, openAppSettings, openPhotoPages } from '../../components/recipes/importPhoto'
import { ImportSwitch } from '../../components/share/ImportSwitch'
import { pdfReadingAvailable, pickDocumentPhoto, pickPdfText, pickPhotoText, readCalendarText, readPdfText, type PickedText } from '../../components/event-import/pickers'
import { useSharedItem } from '../../hooks/useSharedItem'
import { aiInThisBuild } from '../../lib/ai/build'
import { suggestionsFrom } from '../../lib/ai/extract'
import { getRepos } from '../../lib/db/client'
import { householdTodayKey } from '../../lib/dates'
import { createEvent, deleteEvent, eventFieldsFromForm } from '../../lib/event-series'
import { expandEventRows } from '../../lib/recurrence'
import { LOCAL_TARGET } from '../../lib/external-calendar/device/constants'
import { createDeviceEvent, deleteDeviceEvent, type DeviceEventInput } from '../../lib/external-calendar/device/write'
import { targetLabel } from '../../lib/external-calendar/device/targets'
import { deviceTimeZone, parseWallClock } from '../../lib/wallclock'
import { toggleMemberId } from '../../lib/member-assign'
import { parseEvents } from '../../lib/event-import/parse'
import { addBatch, undoBatch, type AddDeps, type CreatedRef } from '../../lib/event-import/add-batch'
import { candidateDays, deviceEventToExisting, loadExistingKeys } from '../../lib/event-import/existing'
import {
  applyExisting, canAdd as canAddNow, daysWithEdited, itemsFromCandidates, keptExdates, selectedItems, setAllChecked, toggleItem, updateItemValues,
  type ExistingEvent, type ReviewItem, type ReviewValues,
} from '../../lib/event-import/review'
import {
  addAllLabel, addExtras, countWords, renameExtra, reviewOfSuggestions, selectedExtras, setAllExtras, toggleExtra, undoExtras,
  type ExtraItem, type ExtraRef,
} from '../../lib/event-import/extras'
import { CALENDAR_UNREADABLE, readCalendarFile, type CalendarFile } from '../../lib/event-import/calendar-file'
import { SERVICE_HINT, foundNotes, noEventsText, nothingFoundText, readPhotoLabel, readTextLabel, readingDocumentText } from '../../lib/event-import/service-words'
import type { SkippedLine } from '../../lib/event-import/types'
import { GROCERIES_LIST_NAME } from '../../lib/list-types'
import { resolveTargetListId } from '../../lib/meal-plan/review'
import { resolveMealPlanSettings } from '../../lib/meal-plan/settings'
import type { PhotoSource } from '../../lib/recipe-import/photo-flow'
import type { AppliedPages } from '../../lib/recipe-import/photo-pages'
import { endedText, readerName } from '../../lib/recipe-import/service-words'
import type { PickedPicture } from '../../lib/media-limits'
import type { SharedContents } from '../../lib/share/item'
import { moveContent, type MovedContent } from '../../lib/share/move'

type Phase = 'source' | 'review' | 'added'

const MAX_SKIPPED_SHOWN = 8
/** Enough for the screen to draw once. */
const BUSY_SHOWN_MS = 50

const KINDS = ['text', 'pdf', 'calendar'] as const
type Arrived = SharedContents[(typeof KINDS)[number]] | MovedContent

/**
 * Import events (Calendar "+" menu). The text of a photo, a PDF or a paste is
 * found by the pure parser in lib/event-import, shown for review, and only the
 * ticked events are saved when the person taps Add. That happens on the
 * device: photos are read with Apple Vision, a PDF with PDFKit, and nothing is
 * sent anywhere. Photos are not kept.
 *
 * When the family's own AI service is set up, it can read the text or a photo
 * instead. A parent sees and approves each one (hooks/useSendDocument.ts).
 * Its suggestions, which can be chores and list items too, come to the same
 * review, and there nothing is ticked until the person ticks it.
 *
 * A calendar file, a PDF or a text that was shared from another app is read by
 * itself, on the device. It goes to the service only with the same taps.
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
  /** Chores and list items, which only the AI service finds. */
  const [extras, setExtras] = useState<ExtraItem[]>([])
  const [createdExtras, setCreatedExtras] = useState<ExtraRef[]>([])
  const [listId, setListId] = useState<string | null>(null)
  /** Whether the review shows what the AI service found, or what the app found itself. */
  const [byService, setByService] = useState(false)
  /** The person corrected something in the review. */
  const edited = useRef(false)
  const provider = useDocumentProvider()
  const { question, preparing, asking, sendText, sendPhoto, answer, hide } = useSendDocument()
  const editorVisible = usePresented(editingId !== null)
  /** Shared pictures that the recipe import has read, so that the service can be asked about them, and the way back keeps them. */
  const [pages] = useState(() => openPhotoPages())
  const applied = useRef<AppliedPages | null>(null)
  /** A calendar file was shared. It is no recipe, and there is no text to go back to. */
  const [fromCalendar, setFromCalendar] = useState(false)
  const now = useRef({ phase, text })
  now.current = { phase, text }

  const mounted = useRef(true)
  const running = useRef(false)
  // The service is being asked. `sent`: the request is out, so it can cost something.
  const service = useRef<AbortController | null>(null)
  const sent = useRef(false)
  sent.current = asking !== null
  useEffect(
    () => () => {
      mounted.current = false
      service.current?.abort()
      pages.close()
    },
    [pages]
  )
  useEffect(() => {
    const app = AppState.addEventListener('change', (next) => {
      if (next !== 'background') return
      pages.discardRead()
      if (!service.current) return
      if (sent.current) setMessage(endedText('background'))
      service.current.abort()
    })
    return () => app.remove()
  }, [pages])
  // The pictures of the pages are here only for the service.
  const noPhotoService = provider.known && provider.photo === null
  useEffect(() => {
    if (noPhotoService) pages.discardRead()
  }, [noPhotoService, pages])
  const askingText = preparing ? PREPARING_PHOTOS : asking && readingDocumentText(asking)
  useAnnounce(askingText)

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
  const { data: knownLists } = useListsQuery()
  const lists = knownLists ?? []
  // The same list as for the meal plan, unless another one is chosen here and still there. Null: a shopping list is made.
  const targetListId = lists.find((l) => l.id === listId)?.id ?? resolveTargetListId(resolveMealPlanSettings(household?.settings).listId, lists)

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

  /** `alone`: nobody tapped. When nothing is found, the text stays in front with a sentence. */
  const find = async (words: string, pageNote: string | null, alone = false) => {
    if (running.current || words.trim() === '' || !household?.id) return
    running.current = true
    setBusy(true)
    try {
      const parsed = parseEvents(words, householdTodayKey(tz))
      if (alone && parsed.candidates.length === 0) {
        setMessage(noEventsText(aiInThisBuild() && !provider.text))
        return
      }
      edited.current = false
      // The duplicate check runs in the effect below, so it also runs again when the calendar to add to changes.
      setExisting(new Set())
      setDays(candidateDays(parsed.candidates))
      setItems(itemsFromCandidates(parsed.candidates, new Set()))
      setExtras([])
      setByService(false)
      setSkipped(parsed.skipped)
      setNotes(pageNote ? [...parsed.notes, pageNote] : parsed.notes)
      setPhase('review')
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }
  const findEvents = () => find(text, sourceNote)

  // ---- What was shared from another app ----

  const showCalendar = async (words: string | null) => {
    running.current = true
    setBusy(true)
    let file: CalendarFile | null = null
    try {
      // A large file holds the screen while it is read, so the screen says first that it reads.
      await new Promise((resolve) => setTimeout(resolve, BUSY_SHOWN_MS))
      if (words !== null) file = readCalendarFile(words, householdTodayKey(tz), tz ?? deviceTimeZone())
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
    if (!mounted.current) return
    if (file?.kind !== 'events') {
      setMessage(file?.message ?? CALENDAR_UNREADABLE)
      return
    }
    edited.current = false
    setExisting(new Set())
    setDays(file.days)
    setItems(file.items)
    setExtras([])
    setByService(false)
    setSkipped([])
    setNotes(file.notes)
    setPhase('review')
  }

  /** As they are in the newest render: the household and the service can be known later than what arrived. */
  const next = useRef({ find, showCalendar })
  next.current = { find, showCalendar }

  /** Reads what arrived, and returns what comes next when the screen stands still. */
  const receive = async (content: Arrived): Promise<(() => unknown) | null> => {
    // The screen can have shown an item before, which came to nothing.
    setMessage(null)
    setSourceNote(null)
    setFromCalendar(content.kind === 'calendar')
    if (content.kind === 'calendar') {
      const words = 'text' in content ? content.text : await readCalendarText(content.file)
      return () => next.current.showCalendar(words)
    }
    let words = content.text ?? ''
    if (content.kind === 'moved') {
      pages.adopt(content.pages)
      applied.current = content.applied
    }
    setText(words)
    let pageNote: string | null = null
    if (content.kind === 'pdf') {
      const read = await readPdfText({ uri: content.file, mimeType: 'application/pdf' })
      if (!mounted.current) return null
      if (read.kind !== 'text') {
        setMessage(read.kind === 'cancelled' ? null : read.message)
        return null
      }
      words = [words, read.text].filter(Boolean).join('\n\n\n')
      pageNote = read.note ?? null
      setText(words)
      setSourceNote(pageNote)
    }
    // Whoever changed the text or went on meanwhile goes on alone.
    return () => (now.current.phase === 'source' && now.current.text === words ? next.current.find(words, pageNote, true) : undefined)
  }

  const arriving = useRef<Promise<(() => unknown) | null> | null>(null)
  const shared = useSharedItem(KINDS, {
    arrived: (content) => {
      running.current = true
      setBusy(true)
      arriving.current = receive(content).finally(() => {
        running.current = false
        if (mounted.current) setBusy(false)
      })
    },
    settled: async () => {
      const goOn = await arriving.current
      if (mounted.current) goOn?.()
    },
    // The text of a PDF or of a picture is nowhere else, and neither are the events of a calendar file.
    unchanged: (content) => phase === 'source' && text === (content.kind === 'text' ? content.text : ''),
    running: () => running.current,
  })

  /** The switch. Only the text goes along, so it asks first when the review holds more than can be found in it again. */
  const switchToRecipe = () => {
    if (phase !== 'review' || !(edited.current || byService)) {
      toRecipe()
      return
    }
    Alert.alert(edited.current ? 'Discard your changes?' : 'Discard what was found?', 'The recipe import gets only the text.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => !running.current && mounted.current && toRecipe() },
    ])
  }
  const toRecipe = () => {
    const given = pages.release()
    const pathname = given.length > 0 ? '/recipe/import-photo' : '/recipe/import'
    router.replace({ pathname, params: { shared: moveContent({ text, pages: given, applied: applied.current }) } })
  }
  const importSwitch = shared && !fromCalendar ? <ImportSwitch side="events" disabled={busy} onSwitch={switchToRecipe} /> : null

  // ---- Asking the AI service ----

  const askService = async (start: (signal: AbortSignal) => Promise<DocumentResult>, more: string[] = []) => {
    if (running.current || !household?.id) return
    running.current = true
    setBusy(true)
    setMessage(null)
    setCameraDenied(false)
    const { signal } = (service.current = new AbortController())
    try {
      const result = await start(signal)
      if (!mounted.current || signal.aborted) return
      if (result.kind === 'failed') setMessage(result.text)
      if (result.kind !== 'read') return
      const found = suggestionsFrom(result.answer, householdTodayKey(tz))
      const review = reviewOfSuggestions(found)
      if (found.suggestions.length === 0 && found.unplaced.length === 0) {
        setMessage(nothingFoundText(result.by, found.dropped))
        return
      }
      edited.current = false
      setExisting(new Set())
      setDays(review.days)
      setItems(review.items)
      setExtras(review.extras)
      setByService(true)
      setSkipped(review.skipped)
      setNotes([...foundNotes(result.by, { dropped: found.dropped, cut: result.cut }), ...more])
      setPhase('review')
    } finally {
      service.current = null
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const askAboutText = () => void askService((signal) => sendText(text, signal), sourceNote ? [sourceNote] : [])

  /** A shared picture stays until the screen closes or the app goes to the background. A chosen one is deleted at once. */
  const askAboutPhoto = (source: PhotoSource | PickedPicture) =>
    void askService(async (signal) => {
      const own = typeof source === 'string'
      const picked = own ? await pickDocumentPhoto(source) : { kind: 'picked' as const, photo: source }
      if (picked.kind !== 'picked') {
        if (picked.kind === 'cancelled') return { kind: 'stopped' }
        if (mounted.current) setCameraDenied(picked.kind === 'denied')
        return { kind: 'failed', text: picked.message }
      }
      try {
        return await sendPhoto(picked.photo, signal)
      } finally {
        if (own) discardPagePhotos([picked.photo])
      }
    })

  const choosePhotoSource = (label: string) => {
    const there = pages.get().flatMap(({ uri, width, height }) => (uri === null ? [] : [{ uri, width, height }]))
    Alert.alert(label, undefined, [
      ...there.map((photo, i) => ({ text: there.length === 1 ? 'Shared photo' : `Shared photo ${i + 1}`, onPress: () => askAboutPhoto(photo) })),
      { text: 'Take photo', onPress: () => askAboutPhoto('camera') },
      { text: 'Choose photo', onPress: () => askAboutPhoto('library') },
      { text: 'Cancel', style: 'cancel' },
    ])
  }

  const stopService = () => {
    if (sent.current) setMessage(endedText('cancel'))
    service.current?.abort()
  }

  // Which of the found events are already on the calendar: OpenSlate's and the chosen device calendar's. Read only.
  useEffect(() => {
    if (phase !== 'review' || !household?.id || days.length === 0) {
      // A check that was stopped must not hold back Add for chores and list items.
      setChecking(false)
      return
    }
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
    (id: string, title: string) => {
      edited.current = true
      setItems((prev) => {
        const it = prev.find((p) => p.id === id)
        return it ? updateItemValues(prev, id, { ...it.values, title }, existing) : prev
      })
    },
    [existing]
  )
  const onFormSave = useCallback(
    (values: Record<string, unknown>) => {
      if (editingId === null) return
      edited.current = true
      const id = editingId
      // The form reports "None" as no value; 0 keeps that choice from being replaced by the Settings reminder later.
      const saved = { ...(values as unknown as ReviewValues) }
      saved.reminder_minutes = saved.reminder_minutes ?? 0
      setItems((prev) => {
        const before = prev.find((p) => p.id === id)
        return updateItemValues(prev, id, before ? { ...saved, exdates: keptExdates(before.values, saved) } : saved, existing)
      })
      // A date changed in the form may be on a day the duplicate check has not read yet.
      setDays((prev) => daysWithEdited(prev, saved))
      setEditingId(null)
    },
    [editingId, existing]
  )

  const selected = selectedItems(items)
  const onExtraToggle = useCallback((id: string) => setExtras((prev) => toggleExtra(prev, id)), [])
  const onExtraTitle = useCallback((id: string, title: string) => setExtras((prev) => renameExtra(prev, id, title)), [])
  const chosenExtras = selectedExtras(extras)
  const selectedCount = selected.length + chosenExtras.length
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
            const id = await createEvent(r, householdId, eventFieldsFromForm(values as unknown as Record<string, unknown>))
            if (values.exdates?.length) await r.events.update(id, { exdates: values.exdates })
            ids.push(id)
          }
          return ids
        })
      },
      createDevice: async (calendarId, values) => {
        if (!tz) throw new Error('The household time zone is not known yet.')
        // EventKit would show the days that the file leaves out.
        if (values.exdates?.length) throw new Error('It leaves out some days, which only the OpenSlate calendar can do.')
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
      queryClient.invalidateQueries({ queryKey: ['tasks', household?.id] }),
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] }),
      queryClient.invalidateQueries({ queryKey: ['list-detail'] }),
    ])
  }, [queryClient, household?.id])

  const add = useCallback(async () => {
    const householdId = household?.id
    if (running.current || selectedCount === 0 || !householdId) return
    running.current = true
    setBusy(true)
    try {
      // The list on the screen can be gone, deleted on another device. Nothing goes to another one that nobody chose.
      if (targetListId !== null && chosenExtras.some((e) => e.kind === 'list_item') && !(await (await getRepos()).lists.get(targetListId))) {
        await queryClient.invalidateQueries({ queryKey: ['lists', householdId] })
        if (mounted.current) Alert.alert('This list is no longer there', 'Nothing was added. Check which list is chosen now, then tap Add again.')
        return
      }
      const result = await addBatch(items, { calendarId: chosenCalendar, localTarget: LOCAL_TARGET, memberIds: deviceTarget ? [] : memberIds, defaultReminderMinutes: defaultReminder }, deps)
      // In a transaction of their own: a device calendar cannot be part of one.
      let refs: ExtraRef[] = []
      if (chosenExtras.length > 0) {
        try {
          refs = await (await getRepos()).tx((r) => addExtras(r, chosenExtras, { householdId, memberIds, listId: targetListId }))
        } catch {
          for (const { title } of chosenExtras) result.failed.push({ title, message: 'It could not be saved.' })
        }
      }
      await refreshCalendar()
      if (!mounted.current) return
      setCreated(result.created)
      setCreatedExtras(refs)
      const added = result.created.length
      const failed = result.failed.length
      setOutcome(
        `Added ${refs.length > 0 ? countWords(added, chosenExtras) : `${added} ${added === 1 ? 'event' : 'events'}`}.` +
          (failed > 0 ? ` ${failed} could not be added: ${result.failed.map((f) => `${f.title} (${f.message})`).join('; ')}` : '')
      )
      setPhase('added')
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }, [household?.id, items, selectedCount, chosenExtras, targetListId, chosenCalendar, deviceTarget, memberIds, defaultReminder, deps, refreshCalendar, queryClient])

  const undo = useCallback(async () => {
    if (running.current || created.length + createdExtras.length === 0) return
    running.current = true
    setBusy(true)
    try {
      const r = await undoBatch(created, deps)
      let extrasLeft = false
      try {
        if (createdExtras.length > 0) await (await getRepos()).tx((repos) => undoExtras(repos, createdExtras))
      } catch {
        extrasLeft = true
      }
      await refreshCalendar()
      if (!mounted.current) return
      setCreated([])
      setCreatedExtras([])
      const extrasGone = extrasLeft ? [] : createdExtras.flatMap(({ kind }) => (kind === 'list' ? [] : [{ kind }]))
      setOutcome(
        `Removed ${countWords(r.removed, extrasGone) || '0 events'}.` +
          (r.failed > 0 ? ` ${r.failed} could not be removed. Delete them from the calendar.` : '') +
          (extrasLeft ? ' The chores and list items could not be removed. Delete them where they are.' : '')
      )
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }, [created, createdExtras, deps, refreshCalendar])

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
          {importSwitch}
          <Text style={styles.help}>
            Choose a photo or a PDF of a school calendar, a team schedule or an invitation, or paste an email. You check
            every event before anything is added.
          </Text>
          <View style={styles.buttons}>
            {pickButton('Take photo', 'Take a photo of the document', () => readPhoto('camera'))}
            {pickButton('Choose photo', 'Choose a photo from your library', () => readPhoto('library'))}
            {pickButton('Choose PDF', 'Choose a PDF file', readPdf, !pdfOk)}
          </View>
          {!pdfOk ? <Text style={styles.small}>Reading a PDF needs the latest version of the app.</Text> : null}
          {provider.photo ? (
            <View style={styles.buttons}>{pickButton(readPhotoLabel(provider.photo), readPhotoLabel(provider.photo), () => choosePhotoSource(readPhotoLabel(provider.photo!)))}</View>
          ) : null}
          {askingText ? (
            <View style={styles.busyRow} accessibilityLiveRegion="polite">
              <ActivityIndicator color={accent} />
              <Text style={[styles.small, styles.grow]}>{askingText}</Text>
              <TouchableOpacity
                style={styles.linkButton}
                onPress={stopService}
                accessibilityRole="button"
                accessibilityLabel={asking ? `Stop reading with ${readerName(asking)}` : 'Cancel'}
              >
                <Text style={[styles.linkText, { color: colors.textSecondary }]}>Cancel</Text>
              </TouchableOpacity>
            </View>
          ) : busy && !question ? (
            <View style={styles.busyRow} accessibilityLiveRegion="polite">
              <ActivityIndicator color={accent} />
              <Text style={styles.small}>Reading...</Text>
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
          <Text style={styles.label}>Text to read</Text>
          <LongTextField
            label="Text to read for events"
            title="Text to read"
            value={text}
            onChange={setText}
            placeholder="Tap to paste an email, a schedule or a list of dates"
            editorPlaceholder="Paste an email, a schedule or a list of dates"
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
          {provider.text ? (
            <>
              <View style={styles.buttons}>{pickButton(readTextLabel(provider.text), readTextLabel(provider.text), askAboutText, text.trim() === '')}</View>
              <Text style={styles.small}>{SERVICE_HINT}</Text>
            </>
          ) : null}
        </ScrollView>
        <SendPhotoSheets question={question} onHide={hide} onAnswer={answer} />
      </View>
    )
  }

  if (phase === 'added') {
    const createdCount = created.length + createdExtras.filter((e) => e.kind !== 'list').length
    return (
      <View style={styles.container}>
        {header}
        <ScrollView contentContainerStyle={[contentStyle, styles.content]}>
          <Text style={styles.heading} accessibilityLiveRegion="polite">
            {outcome}
          </Text>
          <View style={styles.buttons}>
            {createdCount > 0 ? (
              <TouchableOpacity
                style={[styles.sourceButton, { borderColor: colors.danger }, busy && styles.disabled]}
                onPress={() => void undo()}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={`Undo: remove the ${createdCount} ${createdExtras.length > 0 ? (createdCount === 1 ? 'item' : 'items') : createdCount === 1 ? 'event' : 'events'} just added`}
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
          {createdCount > 0 ? <Text style={styles.small}>Undo is available until you leave this screen.</Text> : null}
        </ScrollView>
      </View>
    )
  }

  // Add waits for the Settings reminder, so the events are not saved before their default reminder is known.
  // Before the lists are read nobody can see where the list items go.
  const listKnown = knownLists !== undefined || !chosenExtras.some((e) => e.kind === 'list_item')
  const canAdd = canAddNow({ selected: selectedCount, busy, checking, reminderPending }) && listKnown
  const tasks = extras.filter((e) => e.kind === 'task')
  const listItems = extras.filter((e) => e.kind === 'list_item')
  const foundCount = items.length + extras.length
  const allChecked = items.every((i) => i.checked) && extras.every((e) => e.checked)
  const label = addAllLabel(selected.length, chosenExtras.length, extras.length > 0)

  const listHeader =
    foundCount === 0 ? (
      <View>
        {importSwitch}
        <Text style={styles.message} accessibilityLiveRegion="polite">
          {byService
            ? 'Nothing was found that can be added.'
            : 'No events were found. Go back and check the text: each event needs a date, and a time or a title on the same line.'}
        </Text>
      </View>
    ) : (
      <View>
        {importSwitch}
        {notes.map((n) => (
          <Text key={n} style={styles.message}>
            {n}
          </Text>
        ))}
        <View style={styles.summaryRow}>
          <Text style={styles.heading} accessibilityLiveRegion="polite">
            {countWords(items.length, extras)} found
          </Text>
          <TouchableOpacity
            style={styles.linkButton}
            onPress={() => {
              setItems((prev) => setAllChecked(prev, !allChecked))
              setExtras((prev) => setAllExtras(prev, !allChecked))
            }}
            accessibilityRole="button"
            accessibilityLabel={`${allChecked ? 'Untick' : 'Tick'} all${extras.length > 0 ? '' : ' events'}`}
          >
            <Text style={[styles.linkText, { color: accent }]}>{allChecked ? 'Select none' : 'Select all'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    )

  const extraRows = (title: string, rows: readonly ExtraItem[]) =>
    rows.length > 0 ? (
      <View>
        <Text style={styles.label}>{title}</Text>
        {rows.map((e) => (
          <ExtraRow key={e.id} item={e} today={todayKey} onToggle={onExtraToggle} onTitle={onExtraTitle} />
        ))}
      </View>
    ) : null

  const forEvents = items.length > 0 && !deviceTarget
  const listFooter = (
    <View>
      {extraRows('Chores', tasks)}
      {extraRows('List items', listItems)}
      {listItems.length > 0 ? (
        <>
          <Text style={styles.label}>Add the list items to</Text>
          {knownLists && targetListId === null ? <Text style={styles.small}>{`A new list called ${GROCERIES_LIST_NAME}`}</Text> : null}
          <View style={styles.chips}>
            {lists.map((l) => {
              const on = l.id === targetListId
              return (
                <TouchableOpacity
                  key={l.id}
                  style={[styles.chip, on && { backgroundColor: accent, borderColor: accent }]}
                  onPress={() => setListId(l.id)}
                  accessibilityRole="radio"
                  accessibilityLabel={`List ${l.name}`}
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.chipText, on && { color: colors.textOnAccent }]}>{l.name}</Text>
                </TouchableOpacity>
              )
            })}
          </View>
        </>
      ) : null}
      {(forEvents || tasks.length > 0) && members.length > 0 ? (
        <>
          <Text style={styles.label}>{forEvents || items.length === 0 ? 'Who is it for? (optional)' : 'Who are the chores for? (optional)'}</Text>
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
            {byService ? `${skipped.length} left out because of the date` : `${skipped.length} ${skipped.length === 1 ? 'line looked' : 'lines looked'} like an event but was left out`}
          </Text>
          {skipped.slice(0, MAX_SKIPPED_SHOWN).map((s, i) => (
            <Text key={`${i}-${s.line}`} style={styles.small}>
              {s.line} ({s.reason})
            </Text>
          ))}
        </View>
      ) : null}

      <View style={styles.buttons}>
        {fromCalendar && text === '' ? null : (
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
        )}
        <TouchableOpacity
          style={[styles.primaryInline, { backgroundColor: canAdd ? accent : colors.surfaceSecondary }]}
          onPress={() => void add()}
          disabled={!canAdd}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled: !canAdd }}
        >
          <Text style={[styles.primaryText, { color: canAdd ? colors.textOnAccent : colors.textDisabled }]}>
            {label}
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
              householdTimezone={timezone}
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
    grow: { flex: 1 },
    message: { fontSize: 15, color: colors.textPrimary, marginVertical: spacing.sm, lineHeight: 21 },
    label: { fontSize: 14, fontWeight: '600', color: colors.textSecondary, marginTop: spacing.lg, marginBottom: spacing.xs },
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
