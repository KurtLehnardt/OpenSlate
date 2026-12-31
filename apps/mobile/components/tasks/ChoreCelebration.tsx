/**
 * Draws one celebration for a finished chore (issue #525): the person's picture with a few stars near the top, or a
 * larger banner at the top with "All done!". Rules: lib/chore-celebration.ts.
 *
 * - pointerEvents="none" and no Modal: it never takes a touch, so the next chore can be ticked at once.
 * - Because taps go through it, it must not hide what they reach: the banner lies over the title area, above the chore
 *   rows (and above the Undo toast, also on a phone held sideways), and what is under it shows through.
 * - One Animated value on the native driver (opacity and transform only), for the iPad 6th generation.
 * - With `still` (Reduce Motion) the same picture stands without moving.
 * - One VoiceOver announcement; the drawing itself is hidden from VoiceOver, so focus stays where it is.
 * - A timer ends it, also when still, and goes with the component.
 */
import React, { useEffect, useMemo, useRef } from 'react'
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { MemberAvatar } from '../household/MemberAvatar'
import { Text } from '../ui/Text'
import {
  CELEBRATION_DURATION_MS,
  choreCelebrationAnnouncement,
  starOffsets,
  type CelebrationKind,
} from '../../lib/chore-celebration'
import { memberInitial } from '../../lib/member-avatar'
import { readableOnLoose, useAppTheme, withAlpha, type Palette } from '../../theme'

const SIZES = {
  small: { avatar: 72, star: 22, stars: starOffsets(5, 66) },
  large: { avatar: 80, star: 24, stars: starOffsets(8, 52) },
} as const

/** As the title of the chore wall: the words cannot grow over the rows below. */
const TEXT_MAX_FONT = 1.5

/** The drawing is decoration: the announcement says it. */
const HIDDEN_FROM_A11Y = {
  importantForAccessibility: 'no-hide-descendants',
  accessibilityElementsHidden: true,
} as const

interface ChoreCelebrationProps {
  kind: CelebrationKind
  /** The person, as the household stores them. */
  name: string
  color: string | null | undefined
  avatar: string | null | undefined
  /** Reduce Motion: a still picture. */
  still: boolean
  /** Called once, when its time is up. */
  onDone: () => void
}

export function ChoreCelebration({ kind, name, color, avatar, still, onDone }: ChoreCelebrationProps) {
  const { colors } = useAppTheme()
  const insets = useSafeAreaInsets()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const progress = useRef(new Animated.Value(0)).current
  const done = useRef(onDone)
  done.current = onDone
  const duration = CELEBRATION_DURATION_MS[kind]
  const { avatar: avatarSize, star: starSize, stars } = SIZES[kind]

  // Once: its name may be read again from the household while it shows.
  const spoken = useRef(choreCelebrationAnnouncement(kind, name))
  useEffect(() => {
    // queue: true so it does not cut off what VoiceOver is saying.
    AccessibilityInfo.announceForAccessibilityWithOptions(spoken.current, { queue: true })
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => done.current(), duration)
    return () => clearTimeout(timer)
  }, [duration])

  useEffect(() => {
    if (still) return
    const animation = Animated.timing(progress, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: true })
    animation.start()
    return () => animation.stop()
  }, [still, duration, progress])

  const to = (inputRange: number[], outputRange: number[]) => progress.interpolate({ inputRange, outputRange })
  const card = still ? null : { opacity: to([0, 0.1, 0.85, 1], [0, 1, 1, 0]), transform: [{ scale: to([0, 0.15, 0.25, 1], [0.5, 1.08, 1, 1]) }] }
  const fly = (end: number) => to([0, 0.1, 0.55, 1], [0, 0, end, end])

  return (
    <View
      style={[styles.fill, kind === 'small' ? styles.smallTop : { paddingTop: insets.top + 8 }]}
      pointerEvents="none"
      {...HIDDEN_FROM_A11Y}
      testID={`celebration-${kind}`}
    >
      <Animated.View style={[styles.card, kind === 'large' && styles.largeCard, card]}>
        <View style={styles.picture}>
          {stars.map((offset, i) => (
            <Animated.View
              key={i}
              style={[
                styles.star,
                { transform: still ? [{ translateX: offset.x }, { translateY: offset.y }] : [{ translateX: fly(offset.x) }, { translateY: fly(offset.y) }] },
              ]}
            >
              <Ionicons name="star" size={starSize} color={colors.gold} />
            </Animated.View>
          ))}
          <MemberAvatar
            avatar={avatar}
            initial={memberInitial(name)}
            size={avatarSize}
            fill={color ?? colors.textTertiary}
            textColor={readableOnLoose(color ?? colors.textTertiary, colors.textOnAccent)}
            textStyle={{ fontSize: Math.round(avatarSize * 0.45), fontWeight: '700' }}
            fixed
          />
        </View>
        {kind === 'large' ? (
          <View style={styles.words}>
            <Text style={styles.heading} maxFontSizeMultiplier={TEXT_MAX_FONT}>
              All done!
            </Text>
            <Text style={styles.name} maxFontSizeMultiplier={TEXT_MAX_FONT} numberOfLines={1}>
              {name}
            </Text>
          </View>
        ) : null}
      </Animated.View>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    fill: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'flex-start', zIndex: 10 },
    smallTop: { paddingTop: 96 },
    card: { alignItems: 'center', justifyContent: 'center', padding: 12 },
    // One low row, and translucent: the title and buttons under it stay readable, and can be tapped.
    largeCard: {
      flexDirection: 'row',
      maxWidth: '90%',
      paddingVertical: 8,
      paddingHorizontal: 24,
      borderRadius: 28,
      borderWidth: 2,
      borderColor: colors.gold,
      backgroundColor: withAlpha(colors.surface, 0.6),
    },
    picture: { alignItems: 'center', justifyContent: 'center' },
    star: { position: 'absolute' },
    words: { flexShrink: 1, marginLeft: 24 },
    heading: { fontSize: 32, fontWeight: '800', color: colors.textPrimary },
    name: { fontSize: 22, fontWeight: '600', color: colors.textPrimary },
  })
