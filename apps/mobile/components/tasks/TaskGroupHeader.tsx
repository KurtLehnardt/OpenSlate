import React, { useMemo } from 'react'
import { TouchableOpacity, View, StyleSheet } from 'react-native'
import { Text, useTextSize } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'
import {
  groupHeaderA11yLabel,
  groupProgressFraction,
  groupProgressLabel,
  type TaskGroup,
  type GroupableTask,
} from '../../lib/tasks-group'

interface Props {
  group: Pick<TaskGroup<GroupableTask>, 'key' | 'label' | 'done' | 'total'>
  collapsed: boolean
  onToggle: (key: string) => void
}

/**
 * Section header of the Tasks list: category, "N of M done", a progress bar
 * and a chevron. The whole row is one 44 pt target that collapses or expands
 * the section. It carries the header role (so VoiceOver's rotor can jump
 * between sections) and reads title, progress and state in one label.
 */
export const TaskGroupHeader = React.memo(function TaskGroupHeader({ group, collapsed, onToggle }: Props) {
  const { colors } = useAppTheme()
  const { roomy } = useTextSize()
  const styles = useMemo(() => roomy(makeStyles(colors), ['row']), [colors, roomy])
  const fraction = groupProgressFraction(group)
  const complete = group.total > 0 && group.done === group.total

  return (
    <TouchableOpacity
      style={styles.row}
      onPress={() => onToggle(group.key)}
      accessibilityRole="header"
      accessibilityLabel={groupHeaderA11yLabel(group, collapsed)}
      accessibilityHint={collapsed ? 'Double tap to expand' : 'Double tap to collapse'}
      accessibilityState={{ expanded: !collapsed }}
    >
      <View style={styles.main}>
        <View style={styles.titleLine}>
          <Text style={styles.title} numberOfLines={1}>
            {group.label}
          </Text>
          <Text style={styles.count}>{groupProgressLabel(group)}</Text>
        </View>
        <View style={styles.track} importantForAccessibility="no-hide-descendants">
          <View
            style={[
              styles.fill,
              { width: `${Math.round(fraction * 100)}%`, backgroundColor: complete ? colors.success : colors.primary },
            ]}
          />
        </View>
      </View>
      <Ionicons name={collapsed ? 'chevron-down' : 'chevron-up'} size={20} color={colors.textSecondary} />
    </TouchableOpacity>
  )
})

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: MIN_TAP_TARGET,
      paddingVertical: 8,
      paddingHorizontal: 4,
    },
    main: {
      flex: 1,
      gap: 6,
    },
    titleLine: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: 12,
    },
    title: {
      flexShrink: 1,
      fontSize: 17,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    count: {
      fontSize: 14,
      color: colors.textSecondary,
    },
    track: {
      height: 6,
      borderRadius: 3,
      overflow: 'hidden',
      backgroundColor: colors.surfaceSecondary,
    },
    fill: {
      height: 6,
      borderRadius: 3,
    },
  })
