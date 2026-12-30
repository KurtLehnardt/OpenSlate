import React, { useState, useSyncExternalStore } from 'react'
import { AccessibilityInfo, StyleSheet, TouchableOpacity, View } from 'react-native'
import { MIN_TAP_TARGET, useAppTheme } from '../../theme'
import { Text } from '../ui/Text'
import type { HeldStep } from '../../lib/commands/bridge'
import type { HeldCommand } from '../../lib/commands/held'
import { heldCommands } from './commandRuntime'
import { eventToChange } from './eventToChange'

/**
 * What was said to Siri and needs a person: something that is old or that a rule stopped ("Add milk?", with Add and
 * Discard), and something that cannot be done, so that it does not just disappear. One at a time, and nothing at all when
 * there is none, which is nearly always. It is on Lists, on Today and on Calendar, except where the app opens on Today.
 */
export function HeldCommands() {
  const all = useHeld()
  const first = all[0]
  return first ? <HeldCard key={first.id} command={first} more={all.length - 1} /> : null
}

/** All of them at once, for Settings > Siri. */
export function HeldCommandList() {
  const { colors } = useAppTheme()
  const all = useHeld()
  if (all.length === 0) return <Text style={[styles.detail, { color: colors.textSecondary }]}>Nothing needs your decision.</Text>
  return (
    <>
      {all.map((command) => (
        <HeldCard key={command.id} command={command} inList />
      ))}
    </>
  )
}

const useHeld = () => useSyncExternalStore(heldCommands.subscribe, heldCommands.get)

/**
 * One command. An event is never cut off, because Add is the yes to its day and its time. `more` is how many follow it where
 * only one is shown. In the list the page sets the width.
 */
function HeldCard({ command, more = 0, inList = false }: { command: HeldCommand; more?: number; inList?: boolean }) {
  const { colors, accent } = useAppTheme()
  const [busy, setBusy] = useState(false)
  /** Why it could not be added, or what has to be read first. Then the next Add goes on with `next`. */
  const [problem, setProblem] = useState<{ text: string; next?: HeldStep } | null>(null)

  const add = async () => {
    if (busy) return
    setBusy(true)
    const { done, sentence, next } = await heldCommands.add(command.id, problem?.next)
    setBusy(false)
    setProblem(done ? null : { text: sentence, next })
    AccessibilityInfo.announceForAccessibility(sentence)
  }

  const { id, event } = command
  const details = [problem?.text ?? command.when, more > 0 ? `${more} more after this.` : null]
  const button = (label: string, color: string, onPress: () => void) => (
    <TouchableOpacity style={styles.action} onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: busy }}>
      <Text style={[styles.actionText, { color }]}>{label}</Text>
    </TouchableOpacity>
  )
  return (
    <View style={[styles.card, inList && styles.inList, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.words}>
        <Text style={[styles.question, { color: colors.textPrimary }]} numberOfLines={command.event ? undefined : 3}>{command.question}</Text>
        <Text style={[styles.detail, { color: colors.textSecondary }]}>{details.filter(Boolean).join(' ')}</Text>
      </View>
      <View style={styles.actions}>
        {command.canAdd ? button('Discard', colors.textSecondary, () => heldCommands.discard(command.id)) : null}
        {command.canAdd && event ? button('Change', colors.textSecondary, () => eventToChange.set({ id, event })) : null}
        {command.canAdd ? button('Add', accent, () => void add()) : button('OK', accent, () => heldCommands.discard(command.id))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    columnGap: 16,
    borderWidth: 1,
    borderRadius: 12,
    marginHorizontal: 16,
    marginVertical: 8,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
  },
  inList: { marginHorizontal: 0, marginTop: 0 },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 220, gap: 2, paddingBottom: 4 },
  question: { fontSize: 16, fontWeight: '600' },
  detail: { fontSize: 14 },
  actions: { flexDirection: 'row', gap: 20 },
  action: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, justifyContent: 'center', alignItems: 'center' },
  actionText: { fontSize: 16, fontWeight: '600' },
})
