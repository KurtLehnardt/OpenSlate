import React from 'react'
import { StyleSheet } from 'react-native'
import { Text } from '../ui/Text'
import { useAppTheme } from '../../theme'
import { taskPicture } from '../../lib/task-picture'

/** Pictures are large already: Dynamic Type makes them a little larger, never so large that the title has no room. */
const MAX_FONT_SCALE = 1.3
/** The most width a picture takes, in heights: one emoji at the largest text size (they are drawn about 1.25 wide). */
const MAX_WIDTH = 1.7
/**
 * iOS draws a joined emoji it has no single picture for (a family with skin
 * tones, or one newer than this iOS) as its parts, side by side. Those shrink to
 * fit MAX_WIDTH instead of running out of the card.
 */
const JOINER = '\u200D'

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
      style={[styles.picture, { color: colors.textPrimary, fontSize: size, lineHeight: Math.round(size * 1.2), maxWidth: Math.round(size * MAX_WIDTH) }]}
      numberOfLines={1}
      adjustsFontSizeToFit={picture.includes(JOINER)}
      minimumFontScale={0.2}
      maxFontSizeMultiplier={MAX_FONT_SCALE}
      // A picture is large already and is not read: the text size setting (#255) leaves it as it is.
      maxTextScale={1}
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
