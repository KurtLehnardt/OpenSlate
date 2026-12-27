import React from 'react'
import { StyleSheet, View } from 'react-native'
import { Text } from '../ui/Text'
import { assigneesLabel, visibleAvatars, type AssignableMember } from '../../lib/member-assign'
import { readableOnLoose, useAppTheme } from '../../theme'
import { dimmedColors } from '../../theme/dim'

interface MemberAvatarStackProps {
  /** The members to show, primary first. */
  members: readonly AssignableMember[]
  /** Avatar diameter in points. */
  size?: number
  /** Most avatars before the rest collapse into "+N". */
  max?: number
  /** Fainter, for a past event. */
  dim?: boolean
}

/**
 * Overlapping initials avatars for an event or task with several members
 * (schema v4). Read-only: one accessibility element labelled with every
 * member's name, so VoiceOver reads "Assigned to Ann and Bo" once instead of
 * each initial.
 */
export function MemberAvatarStack({ members, size = 24, max = 3, dim = false }: MemberAvatarStackProps) {
  const { colors } = useAppTheme()
  if (members.length === 0) return null
  const { shown, extra } = visibleAvatars(members, max)
  const circle = { width: size, height: size, borderRadius: size / 2, borderColor: colors.surface }
  const font = { fontSize: Math.round(size * 0.45) }
  return (
    <View
      style={styles.row}
      accessible
      accessibilityRole="text"
      accessibilityLabel={assigneesLabel(members.map((m) => m.name))}
    >
      {shown.map((m, i) => {
        const { fill, text } = dim
          ? dimmedColors(m.color || colors.textTertiary, colors)
          : { fill: m.color || colors.textTertiary, text: readableOnLoose(m.color, colors.textOnAccent) }
        return (
          <View key={m.id} style={[styles.avatar, circle, { backgroundColor: fill }, i > 0 && { marginLeft: -size / 3 }]}>
            <Text style={[styles.initial, font, { color: text }]}>{m.name.charAt(0).toUpperCase()}</Text>
          </View>
        )
      })}
      {extra > 0 ? (
        <View style={[styles.avatar, circle, { backgroundColor: colors.surfaceSecondary, marginLeft: -size / 3 }]}>
          <Text style={[styles.initial, font, { color: colors.textSecondary }]}>+{extra}</Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  avatar: { alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  initial: { fontWeight: '700' },
})
