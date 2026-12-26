import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { useAppTheme } from '../../theme'
import { taskPicture } from '../../lib/task-picture'

/** Pictures are large already: Dynamic Type makes them a little larger, never so large that the title has no room. */
const MAX_FONT_SCALE = 1.3

interface TaskPictureProps {
  /** tasks.icon as stored. Nothing is drawn when it is not exactly one emoji. */
  icon: string | null | undefined
  /** Height of the emoji, in points. */
  size: number
}

/**
 * The picture of a task (#247). Decoration for VoiceOver: the title beside it is
 * read, and hearing "toothbrush, Brush teeth" for every chore would only be
 * longer.
 */
export function TaskPicture({ icon, size }: TaskPictureProps) {
  const { colors } = useAppTheme()
  const picture = taskPicture(icon)
  if (!picture) return null
  return (
    <Text
      style={[styles.picture, { color: colors.textPrimary, fontSize: size, lineHeight: Math.round(size * 1.2) }]}
      maxFontSizeMultiplier={MAX_FONT_SCALE}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="task-picture"
    >
      {picture}
    </Text>
  )
}

const styles = StyleSheet.create({
  picture: { textAlign: 'center' },
})
