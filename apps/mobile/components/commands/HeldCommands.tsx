import React, { useState, useSyncExternalStore } from 'react'
import { AccessibilityInfo, StyleSheet, TouchableOpacity, View } from 'react-native'
import { MIN_TAP_TARGET, useAppTheme } from '../../theme'
import { Text } from '../ui/Text'
import type { HeldStep } from '../../lib/commands/bridge'
import { heldCommands } from './commandRuntime'

/**
 * What was said to Siri and needs a person: something that is old or that a rule stopped ("Add milk?", with Add and
 * Discard), and something that cannot be done, so that it does not just disappear. One at a time, and nothing at all when
 * there is none, which is nearly always. It is on Lists and on the first screen: Today, or Calendar when Today is off.
 */
export function HeldCommands() {
  const { colors, accent } = useAppTheme()
  const all = useSyncExternalStore(heldCommands.subscribe, heldCommands.get)
  const [busy, setBusy] = useState(false)
  /** Why the one on the screen could not be added, or what has to be read first. Then Add goes on with `next`. */
  const [problem, setProblem] = useState<{ id: string; text: string; next?: HeldStep } | null>(null)
  const first = all[0]
  if (!first) return null

  const add = async () => {
    if (busy) return
    setBusy(true)
    const { done, sentence, next } = await heldCommands.add(first.id, problem?.id === first.id ? problem.next : undefined)
    setBusy(false)
    setProblem(done ? null : { id: first.id, text: sentence, next })
    AccessibilityInfo.announceForAccessibility(sentence)
  }

  const details = [problem?.id === first.id ? problem.text : first.when, all.length > 1 ? `${all.length - 1} more after this.` : null]
  const button = (label: string, color: string, onPress: () => void) => (
    <TouchableOpacity style={styles.action} onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: busy }}>
      <Text style={[styles.actionText, { color }]}>{label}</Text>
    </TouchableOpacity>
  )
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.words}>
        <Text style={[styles.question, { color: colors.textPrimary }]} numberOfLines={first.event ? undefined : 3}>{first.question}</Text>
        <Text style={[styles.detail, { color: colors.textSecondary }]}>{details.filter(Boolean).join(' ')}</Text>
      </View>
      <View style={styles.actions}>
        {first.canAdd ? button('Discard', colors.textSecondary, () => heldCommands.discard(first.id)) : null}
        {first.canAdd ? button('Add', accent, () => void add()) : button('OK', accent, () => heldCommands.discard(first.id))}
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
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 220, gap: 2, paddingBottom: 4 },
  question: { fontSize: 16, fontWeight: '600' },
  detail: { fontSize: 14 },
  actions: { flexDirection: 'row', gap: 20 },
  action: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, justifyContent: 'center', alignItems: 'center' },
  actionText: { fontSize: 16, fontWeight: '600' },
})
