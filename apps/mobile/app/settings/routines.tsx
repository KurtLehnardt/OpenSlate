import React, { useCallback, useMemo, useState } from 'react'
import { View, TouchableOpacity, StyleSheet, ScrollView, Alert } from 'react-native'
import { Text } from '../../components/ui/Text'
import { useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useAdminGate } from '../../hooks/useAdminGate'
import { useTimeBlockBounds } from '../../hooks/useTimeBlockBounds'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { TimeSelect } from '../../components/ui/TimeSelect'
import { requireAdminAccess } from '../../lib/pin-guard'
import { DEFAULT_TIME_BLOCK_BOUNDS, TIME_BLOCKS, timeBlockBoundsProblem, timeBlockRangeLabel, type TimeBlockBounds } from '../../lib/time-blocks'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'

/**
 * Where the routine blocks start (issue #245): morning runs from midnight to
 * the afternoon, afternoon to the evening, evening to midnight. A household
 * setting (kv tasks.timeBlocks, in backups) and an admin area like sleep mode:
 * with a parental PIN set, entering asks for it and each change re-checks it.
 */
export default function RoutineSettingsScreen() {
  const router = useRouter()
  const { allowed } = useAdminGate('Routine settings')
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const { household } = useHousehold()
  const { bounds, setBounds } = useTimeBlockBounds()
  const { formatHHmm } = useTimeFormat()
  const [open, setOpen] = useState<keyof TimeBlockBounds | null>(null)

  const change = useCallback(
    async (next: TimeBlockBounds) => {
      const problem = timeBlockBoundsProblem(next)
      if (problem) {
        Alert.alert('Cannot use that time', problem)
        return
      }
      if (!(await requireAdminAccess('Change routine times'))) return
      try {
        await setBounds(next)
        setOpen(null)
      } catch (err) {
        Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
      }
    },
    [setBounds]
  )

  if (!allowed) return <View style={styles.container} />

  const isDefault = bounds.afternoon === DEFAULT_TIME_BLOCK_BOUNDS.afternoon && bounds.evening === DEFAULT_TIME_BLOCK_BOUNDS.evening

  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]}>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>When each routine shows</Text>
        <Text style={styles.hint}>
          A routine shows on the Tasks screen and the wall display only during its part of the day. Chores always show.
        </Text>
        <View style={styles.spaced}>
          <TimeSelect
            label="Afternoon starts"
            value={bounds.afternoon}
            onChange={(afternoon) => void change({ ...bounds, afternoon })}
            open={open === 'afternoon'}
            onToggle={() => setOpen((o) => (o === 'afternoon' ? null : 'afternoon'))}
          />
          <TimeSelect
            label="Evening starts"
            value={bounds.evening}
            onChange={(evening) => void change({ ...bounds, evening })}
            open={open === 'evening'}
            onToggle={() => setOpen((o) => (o === 'evening' ? null : 'evening'))}
          />
        </View>
        <View style={styles.spaced} accessible accessibilityLabel={TIME_BLOCKS.map((b) => timeBlockRangeLabel(b, bounds, formatHHmm)).join('. ')}>
          {TIME_BLOCKS.map((b) => (
            <Text key={b} style={styles.summary}>
              {timeBlockRangeLabel(b, bounds, formatHHmm)}
            </Text>
          ))}
        </View>
        <Text style={[styles.hint, styles.spaced]}>
          While sleep mode has the screen dark, the evening routine shows until midnight and the morning routine after it.
        </Text>
        <Text style={styles.hint}>
          {household?.timezone ? `Times are in the household timezone (${household.timezone}).` : 'Times are in the household timezone.'}
        </Text>
        {!isDefault && (
          <TouchableOpacity
            style={styles.reset}
            onPress={() => void change({ ...DEFAULT_TIME_BLOCK_BOUNDS })}
            accessibilityRole="button"
            accessibilityLabel="Reset to the default times"
          >
            <Text style={[styles.resetText, { color: accent }]}>Reset to the default times</Text>
          </TouchableOpacity>
        )}
      </View>

      <TouchableOpacity onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Done" style={styles.done}>
        <Text style={[styles.doneText, { color: accent }]}>Done</Text>
      </TouchableOpacity>
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: 20, paddingBottom: 40 },
    section: {
      backgroundColor: colors.surface,
      borderRadius: 12,
      padding: 16,
      marginBottom: 16,
      shadowColor: colors.black,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 4,
      elevation: 2,
    },
    sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, marginBottom: 8 },
    spaced: { marginTop: 16 },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 6 },
    summary: { fontSize: 15, color: colors.textPrimary, marginTop: 4 },
    reset: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', marginTop: 12 },
    resetText: { fontSize: 15, fontWeight: '600' },
    done: { minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    doneText: { fontSize: 16, fontWeight: '600' },
  })
