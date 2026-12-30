/**
 * Draws one celebration for a finished chore (issue #525): the person's picture with a few stars, small near the top or
 * large in the middle with "All done!". Rules: lib/chore-celebration.ts.
 *
 * - pointerEvents="none" and no Modal: it never takes a touch, so the next chore can be ticked at once.
 * - One Animated value on the native driver (opacity and transform only), for the iPad 6th generation.
 * - With `still` (Reduce Motion) the same picture stands without moving.
 * - One VoiceOver announcement; the drawing itself is hidden from VoiceOver, so focus stays where it is.
 * - A timer ends it, also when still, and goes with the component.
 */
import React, { useEffect, useMemo, useRef } from 'react'
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { MemberAvatar } from '../household/MemberAvatar'
import { Text } from '../ui/Text'
import {
  CELEBRATION_DURATION_MS,
  choreCelebrationAnnouncement,
  starOffsets,
  type CelebrationKind,
} from '../../lib/chore-celebration'
import { memberInitial } from '../../lib/member-avatar'
import { readableOnLoose, useAppTheme, type Palette } from '../../theme'

const SIZES = {
  small: { avatar: 72, star: 22, stars: starOffsets(5, 66) },
  large: { avatar: 128, star: 34, stars: starOffsets(8, 150) },
} as const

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
    <View style={[styles.fill, kind === 'small' ? styles.top : styles.middle]} pointerEvents="none" {...HIDDEN_FROM_A11Y} testID={`celebration-${kind}`}>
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
          <>
            <Text style={styles.heading}>All done!</Text>
            <Text style={styles.name} numberOfLines={1}>
              {name}
            </Text>
          </>
        ) : null}
      </Animated.View>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    fill: { ...StyleSheet.absoluteFillObject, alignItems: 'center', zIndex: 10 },
    top: { justifyContent: 'flex-start', paddingTop: 96 },
    middle: { justifyContent: 'center' },
    card: { alignItems: 'center', justifyContent: 'center', padding: 12 },
    // No scrim: the chores around it stay readable, and can be ticked.
    largeCard: {
      minWidth: 260,
      maxWidth: '80%',
      paddingVertical: 28,
      paddingHorizontal: 32,
      borderRadius: 28,
      borderWidth: 2,
      borderColor: colors.gold,
      backgroundColor: colors.surface,
    },
    picture: { alignItems: 'center', justifyContent: 'center' },
    star: { position: 'absolute' },
    heading: { fontSize: 32, fontWeight: '800', color: colors.textPrimary, marginTop: 16, textAlign: 'center' },
    name: { fontSize: 22, fontWeight: '600', color: colors.textSecondary, marginTop: 4, textAlign: 'center' },
  })
