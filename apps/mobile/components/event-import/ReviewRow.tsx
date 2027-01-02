import React, { useMemo } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text, TextInput } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { describeRule } from '../../lib/event-repeat'
import { dayLabel, hasTitle, whenParts, type ReviewItem } from '../../lib/event-import/review'

interface Props {
  item: ReviewItem
  /** Today's date in the household's zone, to know when a day needs its year. */
  today: string
  onToggle: (id: string) => void
  onTitle: (id: string, title: string) => void
  onEdit: (id: string) => void
}

/** One candidate: a checkbox, the title (editable in place), when and where, and a button for the full form. */
function ReviewRowImpl({ item, today, onToggle, onTitle, onEdit }: Props) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { formatHHmm } = useTimeFormat()
  const when = whenParts(item.values)

  const day = when.endDate ? `${dayLabel(when.date, today)} to ${dayLabel(when.endDate, today)}` : dayLabel(when.date, today)
  const time = when.allDay
    ? 'All day'
    : when.end
      ? `${formatHHmm(when.start ?? '')} to ${formatHHmm(when.end)}`
      : formatHHmm(when.start ?? '')
  const where = item.values.location ? `, ${item.values.location}` : ''
  const { recurrence_rule: rule, exdates = [] } = item.values
  const without = exdates.length > 0 ? `, without ${exdates.length} ${exdates.length === 1 ? 'day' : 'days'}` : ''
  const summary = `${day}, ${time}${where}${rule ? `. ${describeRule(rule)}${without}` : ''}`
  const titled = hasTitle(item.values)
  const label = `${item.values.title || 'Untitled event'}, ${summary}${item.duplicate ? ', already on your calendar' : ''}`

  return (
    <View style={[styles.row, !item.checked && styles.rowOff]}>
      <TouchableOpacity
        style={styles.check}
        onPress={() => onToggle(item.id)}
        accessibilityRole="checkbox"
        accessibilityLabel={label}
        accessibilityState={{ checked: item.checked }}
      >
        <Ionicons
          name={item.checked ? 'checkbox' : 'square-outline'}
          size={28}
          color={item.checked ? accent : colors.textSecondary}
        />
      </TouchableOpacity>
      <View style={styles.body}>
        <TextInput
          style={styles.title}
          value={item.values.title}
          onChangeText={(t) => onTitle(item.id, t)}
          accessibilityLabel={`Title of ${item.values.title || 'this event'}`}
          placeholder="Title"
          placeholderTextColor={colors.placeholder}
          returnKeyType="done"
        />
        <Text style={styles.when}>{summary}</Text>
        {!titled ? <Text style={[styles.note, { color: colors.warning }]}>Add a title to include this event</Text> : null}
        {item.duplicate ? <Text style={[styles.note, { color: colors.warning }]}>Already on your calendar</Text> : null}
        {item.warnings.map((w) => (
          <Text key={w} style={styles.note}>
            {w}
          </Text>
        ))}
      </View>
      <TouchableOpacity
        style={styles.edit}
        onPress={() => onEdit(item.id)}
        accessibilityRole="button"
        accessibilityLabel={`Edit details of ${item.values.title}`}
      >
        <Ionicons name="create-outline" size={24} color={accent} />
      </TouchableOpacity>
    </View>
  )
}

/** Rows are rebuilt only when their own item changes, so typing in one title does not redraw a long list. */
export const ReviewRow = React.memo(ReviewRowImpl)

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
      paddingRight: spacing.xs,
      marginBottom: spacing.sm,
    },
    rowOff: { opacity: 0.7 },
    check: { width: MIN_TAP_TARGET, minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    body: { flex: 1, paddingHorizontal: spacing.xs },
    title: {
      minHeight: MIN_TAP_TARGET,
      fontSize: 17,
      fontWeight: '600',
      color: colors.textPrimary,
      paddingVertical: spacing.xs,
    },
    when: { fontSize: 14, color: colors.textSecondary },
    note: { fontSize: 13, color: colors.textSecondary, marginTop: spacing.xs },
    edit: { width: MIN_TAP_TARGET, minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
  })
