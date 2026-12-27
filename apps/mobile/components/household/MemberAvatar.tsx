/**
 * The circle that stands for a member (#257): their emoji when they chose one,
 * their initial otherwise, on their colour either way, so whoever knows the
 * colours still finds them. Every place that shows a member this way uses this.
 *
 * The emoji is a picture sized to its circle: neither Dynamic Type nor the text
 * size setting grows it out of it. VoiceOver never reads it; the name is in the
 * label of the row or button around it.
 */
import React from 'react'
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native'
import { Text } from '../ui/Text'
import { avatarEmoji } from '../../lib/member-avatar'
import { useAppTheme } from '../../theme'

/** The emoji's size as a share of the circle, and of what is left inside a border. */
const OF_CIRCLE = 0.66
const OF_INSIDE = 0.75
const LINE_HEIGHT = 1.2
/** A joined emoji this iPadOS has no single picture for is drawn as its parts side by side: shrink to fit. */
const JOINER = '\u200D'

interface FaceProps {
  /** members.avatar_url as stored. */
  avatar: string | null | undefined
  /** The letter shown without a picture (lib/member-avatar.ts memberInitial). */
  initial: string
  /** Diameter of the circle, in points. */
  size: number
  textColor: string
  /** Size and weight of the initial. */
  textStyle?: StyleProp<TextStyle>
  /** Width of the circle's border. */
  border?: number
  /** Fainter, for a past event. */
  faded?: boolean
}

/** What goes inside a member's circle. For a circle that is a button itself; otherwise use MemberAvatar. */
export function AvatarFace({ avatar, initial, size, textColor, textStyle, border = 0, faded = false }: FaceProps) {
  const emoji = avatarEmoji(avatar)
  if (!emoji) return <Text style={[textStyle, { color: textColor }]}>{initial}</Text>
  const inside = size - 2 * border
  const fontSize = Math.round(Math.min(size * OF_CIRCLE, inside * OF_INSIDE))
  return (
    <Text
      style={[styles.emoji, { color: textColor, fontSize, lineHeight: Math.round(fontSize * LINE_HEIGHT), maxWidth: inside }, faded && styles.faded]}
      numberOfLines={1}
      adjustsFontSizeToFit={emoji.includes(JOINER)}
      minimumFontScale={0.2}
      allowFontScaling={false}
      maxTextScale={1}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {emoji}
    </Text>
  )
}

interface MemberAvatarProps extends Omit<FaceProps, 'border'> {
  /** The circle's colour: the member's. */
  fill: string
  /** Border and margins of the circle. */
  style?: StyleProp<ViewStyle>
  children?: React.ReactNode
}

export function MemberAvatar({ fill, style, children, ...face }: MemberAvatarProps) {
  const { size } = face
  const border = Number(StyleSheet.flatten(style)?.borderWidth ?? 0)
  return (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }, style, { backgroundColor: fill }]}>
      <AvatarFace {...face} border={border} />
      {children}
    </View>
  )
}

interface MemberMarkProps {
  avatar: string | null | undefined
  color: string
  /** Diameter of the circle that holds a picture. */
  size: number
  /** The colour dot shown without one, as it always was. */
  dotStyle: StyleProp<ViewStyle>
}

/**
 * Where a member is marked by a dot of their colour beside their name (wall
 * columns, filter and star chips, progress cards): the dot, or their picture in
 * a circle of that colour in its place.
 */
export function MemberMark({ avatar, color, size, dotStyle }: MemberMarkProps) {
  const { colors } = useAppTheme()
  if (!avatarEmoji(avatar)) return <View style={[dotStyle, { backgroundColor: color }]} />
  return <MemberAvatar avatar={avatar} initial="" size={size} fill={color} textColor={colors.textPrimary} />
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center' },
  emoji: { textAlign: 'center' },
  faded: { opacity: 0.6 },
})
