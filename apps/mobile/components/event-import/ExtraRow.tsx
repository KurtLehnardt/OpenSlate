import React, { useMemo } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { dayLabel } from '../../lib/event-import/review'
import type { ExtraItem } from '../../lib/event-import/extras'
import { Text, TextInput } from '../ui/Text'

interface Props {
  item: ExtraItem
  /** Today's date in the household's zone, to know when a day needs its year. */
  today: string
  onToggle: (id: string) => void
  onTitle: (id: string, title: string) => void
}

/** One chore or list item that was found in a document: a checkbox, the title (editable in place) and the day of a chore. */
function ExtraRowImpl({ item, today, onToggle, onTitle }: Props) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const day = item.kind === 'task' ? (item.due ? dayLabel(item.due, today) : 'No date') : null
  const what = item.kind === 'task' ? 'chore' : 'list item'
  return (
    <View style={[styles.row, !item.checked && styles.rowOff]}>
      <TouchableOpacity
        style={styles.check}
        onPress={() => onToggle(item.id)}
        accessibilityRole="checkbox"
        accessibilityLabel={[item.title || `Untitled ${what}`, what, ...(day ? [day] : [])].join(', ')}
        accessibilityState={{ checked: item.checked }}
      >
        <Ionicons name={item.checked ? 'checkbox' : 'square-outline'} size={28} color={item.checked ? accent : colors.textSecondary} />
      </TouchableOpacity>
      <View style={styles.body}>
        <TextInput
          style={styles.title}
          value={item.title}
          onChangeText={(t) => onTitle(item.id, t)}
          accessibilityLabel={`Title of ${item.title || `this ${what}`}`}
          placeholder="Title"
          placeholderTextColor={colors.placeholder}
          returnKeyType="done"
        />
        {day ? <Text style={styles.note}>{day}</Text> : null}
        {item.warnings.map((w) => (
          <Text key={w} style={styles.note}>
            {w}
          </Text>
        ))}
      </View>
    </View>
  )
}

export const ExtraRow = React.memo(ExtraRowImpl)

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 12,
      paddingVertical: spacing.sm,
      paddingRight: spacing.sm,
      marginBottom: spacing.sm,
    },
    rowOff: { opacity: 0.7 },
    check: { width: MIN_TAP_TARGET, minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    body: { flex: 1, paddingHorizontal: spacing.xs },
    title: { minHeight: MIN_TAP_TARGET, fontSize: 17, fontWeight: '600', color: colors.textPrimary, paddingVertical: spacing.xs },
    note: { fontSize: 13, color: colors.textSecondary, marginTop: spacing.xs },
  })
