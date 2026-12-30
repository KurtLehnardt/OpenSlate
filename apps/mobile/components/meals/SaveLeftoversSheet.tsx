import React, { useMemo, useRef, useState } from 'react'
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { MAX_PANTRY_NAME } from '../../lib/db/repos/pantry'
import { logError } from '../../lib/logger'
import { pantryNameKey } from '../../lib/pantry-key'
import { dishOf, LEFTOVERS_ADVICE, longDate, useByFrom } from '../../lib/recipe-ideas/leftovers'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { DateChipStrip } from '../ui/DateChipStrip'
import { Text, TextInput } from '../ui/Text'

interface Props {
  /** The dishes of the meal; the first is filled in. None: the name is typed. */
  dishes?: readonly string[]
  /** The day of the meal. */
  mealDate: string
  /** The household's date. */
  today: string
  /** Rejects when it could not be saved. */
  onSave: (dish: string, useBy: string) => Promise<void>
  onCancel: () => void
}

/** The days offered as a use-by date, from today on. */
const DAYS = 14

/**
 * "Save leftovers" (docs/specs/recipe-ideas.md 3.3): a name, the use-by date and the one fixed line about how long they
 * keep. It draws no Modal of its own: the meal sheet shows it in its own page sheet.
 */
export function SaveLeftoversSheet({ dishes = [], mealDate, today, onSave, onCancel }: Props) {
  const { colors, isDark } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [name, setName] = useState(dishes[0] ?? '')
  const [useBy, setUseBy] = useState(() => useByFrom(mealDate))
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)
  const unnamed = pantryNameKey(dishOf(name)) === ''
  const off = unnamed || saving

  const save = async () => {
    if (busy.current || unnamed) return
    busy.current = true
    setSaving(true)
    setFailed(false)
    try {
      await onSave(dishOf(name), useBy)
    } catch (error) {
      logError('ideas', error, { op: 'save-leftovers' })
      setFailed(true)
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.headerButton} onPress={onCancel} accessibilityRole="button" accessibilityLabel="Cancel">
          <Text style={styles.headerText}>Cancel</Text>
        </TouchableOpacity>
        <Text style={styles.title} accessibilityRole="header">
          Save leftovers
        </Text>
        <TouchableOpacity
          style={[styles.headerButton, styles.headerEnd, off && styles.off]}
          onPress={() => void save()}
          disabled={off}
          accessibilityRole="button"
          accessibilityLabel="Save"
          accessibilityState={{ disabled: off, busy: saving }}
        >
          <Text style={[styles.headerText, styles.saveText]}>Save</Text>
        </TouchableOpacity>
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        {failed ? (
          <Text style={styles.error} accessibilityRole="alert">
            Could not save. Please try again.
          </Text>
        ) : null}
        <View>
          <Text style={styles.label}>Name</Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            maxLength={MAX_PANTRY_NAME}
            keyboardAppearance={isDark ? 'dark' : 'light'}
            returnKeyType="done"
            accessibilityLabel="Name of the leftovers"
          />
          {dishes.length > 1 ? (
            <View style={styles.chips}>
              {dishes.map((dish) => (
                <TouchableOpacity
                  key={dish}
                  style={[styles.chip, name === dish && styles.chipOn]}
                  onPress={() => setName(dish)}
                  accessibilityRole="button"
                  accessibilityLabel={dish}
                  accessibilityState={{ selected: name === dish }}
                >
                  <Text style={styles.chipText}>{dish}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
        </View>
        <View>
          <Text style={styles.label}>Use by: {longDate(useBy)}</Text>
          <DateChipStrip anchor={today} count={DAYS} value={useBy} onChange={setUseBy} />
        </View>
        <Text style={styles.advice}>{LEFTOVERS_ADVICE}</Text>
      </ScrollView>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    headerButton: { minWidth: 60, minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    headerEnd: { alignItems: 'flex-end' },
    headerText: { fontSize: 16, fontWeight: '600', color: colors.textSecondary },
    saveText: { color: colors.textPrimary },
    title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600', color: colors.textPrimary },
    content: { padding: spacing.lg, gap: spacing.lg },
    label: { fontSize: 15, fontWeight: '600', color: colors.textSecondary, marginBottom: 4 },
    input: {
      minHeight: MIN_TAP_TARGET,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.borderInput,
      backgroundColor: colors.surface,
      paddingHorizontal: spacing.md,
      fontSize: 17,
      color: colors.textPrimary,
    },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
    chip: {
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      paddingHorizontal: 14,
      borderRadius: 22,
      borderWidth: 1.5,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      justifyContent: 'center',
    },
    chipOn: { borderColor: colors.primary, backgroundColor: colors.surfaceSecondary },
    chipText: { fontSize: 15, color: colors.textPrimary },
    advice: { fontSize: 15, color: colors.textSecondary },
    error: { fontSize: 15, color: colors.dangerText },
    off: { opacity: 0.5 },
  })
