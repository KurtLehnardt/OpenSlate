import React from 'react'
import { StyleSheet, View } from 'react-native'
import { Text } from '../ui/Text'
import { assigneesLabel, visibleAvatars, type AssignableMember } from '../../lib/member-assign'
import { readableOnLoose, useAppTheme } from '../../theme'
import { dimmedColors } from '../../theme/dim'
import { memberInitial } from '../../lib/member-avatar'
import { MemberAvatar } from './MemberAvatar'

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
 * each initial. A member with a picture (#257) shows it in place of the initial.
 */
export function MemberAvatarStack({ members, size = 24, max = 3, dim = false }: MemberAvatarStackProps) {
  const { colors } = useAppTheme()
  if (members.length === 0) return null
  const { shown, extra } = visibleAvatars(members, max)
  const circle = { width: size, height: size, borderRadius: size / 2, borderColor: colors.surface }
  const ring = { borderWidth: 2, borderColor: colors.surface }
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
          <MemberAvatar
            key={m.id}
            avatar={m.avatar_url}
            initial={memberInitial(m.name)}
            size={size}
            fill={fill}
            textColor={text}
            textStyle={[styles.initial, font]}
            style={[ring, i > 0 && { marginLeft: -size / 3 }]}
            faded={dim}
          />
        )
      })}
      {extra > 0 ? (
        <View style={[styles.more, circle, { backgroundColor: colors.surfaceSecondary, marginLeft: -size / 3 }]}>
          <Text style={[styles.initial, font, { color: colors.textSecondary }]}>+{extra}</Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  more: { alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  initial: { fontWeight: '700' },
})
