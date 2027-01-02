import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AccessibilityInfo, Modal, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useCalendarTargets } from '../../hooks/useDeviceCalendars'
import { usePresented } from '../../hooks/usePresented'
import { useSaveNewEvent } from '../../hooks/useSaveNewEvent'
import type { EventToChange } from '../../lib/commands/event-form'
import { SAY } from '../../lib/commands/sentences'
import { presentation } from '../../lib/screensaver/presented'
import { sleepControl } from '../../lib/screensaver/sleep-control'
import { useAppTheme, type Palette } from '../../theme'
import EventForm from '../events/EventForm'
import { Text } from '../ui/Text'
import { heldCommands } from './commandRuntime'
import { eventToChange } from './eventToChange'

/**
 * "Change it": the event form with what Siri read out, over whatever screen is open. Mounted once in the root layout, so it
 * does not matter where the app is. A sheet that is open is never closed for it: the form comes after it.
 */
export function EventToChangeForm({ ready }: { ready: boolean }) {
  const wanted = useSyncExternalStore(eventToChange.subscribe, eventToChange.get)
  const taken = useSyncExternalStore(presentation.subscribeChanges, presentation.isBlocked)
  const [open, setOpen] = useState<EventToChange | null>(null)
  // First, because the dark screen of sleep mode counts as something that is open.
  useEffect(() => {
    if (ready && wanted) sleepControl.wake()
  }, [ready, wanted])
  useEffect(() => {
    // A second tap on Change: its form is open already.
    if (wanted && wanted.id === open?.id) return eventToChange.set(null)
    if (!ready || !wanted || open || taken) return
    setOpen(wanted)
    eventToChange.set(null)
  }, [ready, wanted, open, taken])
  const visible = usePresented(open !== null)
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(null)}>
      {open ? <Sheet key={open.id} {...open} onClose={() => setOpen(null)} /> : null}
    </Modal>
  )
}

function Sheet({ id, event, onClose }: EventToChange & { onClose: () => void }) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { members, timezone } = useHousehold()
  const { targets, defaultId } = useCalendarTargets()
  const save = useSaveNewEvent()
  // The form is still there while the note is written, and a second tap on Save would add the event again.
  const saved = useRef(false)
  const onSave = async (values: Record<string, unknown>) => {
    if (saved.current || !(await save(values, () => heldCommands.formSaves(id)))) return
    saved.current = true
    await heldCommands.formSaved(id)
    AccessibilityInfo.announceForAccessibility(SAY.added)
    onClose()
  }
  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>New Event</Text>
      </View>
      <EventForm
        initialValues={{ title: event.title, start_time: event.start, end_time: event.end, all_day: event.allDay }}
        exactTimes
        householdTimezone={timezone}
        members={members.map(({ id: memberId, name, color, avatar_url }) => ({ id: memberId, name, color, avatar_url }))}
        calendarTargets={targets}
        defaultCalendarId={defaultId}
        onSave={(values) => void onSave(values)}
        onCancel={onClose}
      />
    </SafeAreaView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    header: { padding: 16, borderBottomWidth: 1, borderBottomColor: colors.border },
    title: { fontSize: 18, fontWeight: '600', color: colors.textPrimary, textAlign: 'center' },
  })
