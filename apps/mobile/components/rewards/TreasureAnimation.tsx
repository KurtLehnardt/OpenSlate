import React, { useEffect, useMemo, useRef } from 'react'
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { usePresented } from '../../hooks/usePresented'
import { useAppTheme, type Palette } from '../../theme'
import { PENDING_APPROVAL_LINE, burstOffsets, celebrationAnnouncement, celebrationPlan } from '../../lib/reward-celebration'

const STAR_COUNT = 8
const BURST_RADIUS = 150
const offsets = burstOffsets(STAR_COUNT, BURST_RADIUS)
/** The announcement carries the message; the decoration is hidden so VoiceOver does not read it twice or focus it. */
const HIDDEN_FROM_A11Y = {
  importantForAccessibility: 'no-hide-descendants',
  accessibilityElementsHidden: true,
} as const

interface TreasureAnimationProps {
  rewardTitle: string
  /**
   * The Reduce Motion setting, read by the always-mounted parent so it is
   * already settled on the first frame (no flash of the animated branch).
   */
  reduceMotion: boolean
  /** Called once, when the celebration is over. */
  onComplete: () => void
}

/**
 * Short celebration for a redeemed reward (issue #169), a light version of the
 * web treasure animation: a gift pops in and stars burst out of it.
 *
 * - One Animated value on the native driver (opacity and transform only), under
 *   2.5 s, light enough for the iPad 6th gen.
 * - A plain View with pointerEvents="none", not a Modal: it never blocks the
 *   next tap and never competes with the PIN modal.
 * - It still goes through usePresented, so the screensaver does not start under
 *   it, and it waits while the screensaver overlay is dismissed.
 * - Reduce Motion: a still confirmation, no movement.
 */
export function TreasureAnimation({ rewardTitle, reduceMotion, onComplete }: TreasureAnimationProps) {
  const presented = usePresented(true)
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const progress = useRef(new Animated.Value(0)).current
  const onCompleteRef = useRef(onComplete)
  onCompleteRef.current = onComplete
  const plan = celebrationPlan(reduceMotion)

  useEffect(() => {
    if (!presented) return
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
    // queue: true so it does not cut off a VoiceOver announcement already speaking.
    AccessibilityInfo.announceForAccessibilityWithOptions(celebrationAnnouncement(rewardTitle), { queue: true })
  }, [presented, rewardTitle])

  useEffect(() => {
    if (!presented) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let anim: Animated.CompositeAnimation | null = null
    if (plan.animated) {
      progress.setValue(0)
      anim = Animated.timing(progress, {
        toValue: 1,
        duration: plan.durationMs,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      })
      anim.start(({ finished }) => {
        if (finished) onCompleteRef.current()
      })
    } else {
      timer = setTimeout(() => onCompleteRef.current(), plan.durationMs)
    }
    return () => {
      anim?.stop()
      if (timer) clearTimeout(timer)
    }
  }, [presented, plan.animated, plan.durationMs, progress])

  if (!presented) return null

  if (!plan.animated) {
    return (
      <View style={styles.scrim} pointerEvents="none" {...HIDDEN_FROM_A11Y}>
        <View style={styles.center}>
          <Ionicons name="gift" size={72} color={colors.gold} />
          <Text style={styles.heading}>Reward redeemed</Text>
          <Text style={styles.title} numberOfLines={2}>{rewardTitle}</Text>
          <Text style={styles.pending}>{PENDING_APPROVAL_LINE}</Text>
        </View>
      </View>
    )
  }

  const fade = progress.interpolate({ inputRange: [0, 0.08, 0.8, 1], outputRange: [0, 1, 1, 0] })
  const giftScale = progress.interpolate({ inputRange: [0, 0.2, 0.3, 1], outputRange: [0.3, 1.15, 1, 1] })
  const textOpacity = progress.interpolate({ inputRange: [0, 0.2, 0.35, 1], outputRange: [0, 0, 1, 1] })

  return (
    <Animated.View
      style={[styles.scrim, { opacity: fade }]}
      pointerEvents="none"
      {...HIDDEN_FROM_A11Y}
    >
      <View style={styles.center}>
        {offsets.map((o, i) => (
          <Animated.View
            key={i}
            style={[
              styles.star,
              {
                opacity: progress.interpolate({ inputRange: [0, 0.2, 0.3, 0.8, 1], outputRange: [0, 0, 1, 1, 0] }),
                transform: [
                  { translateX: progress.interpolate({ inputRange: [0, 0.2, 0.8], outputRange: [0, 0, o.x], extrapolate: 'clamp' }) },
                  { translateY: progress.interpolate({ inputRange: [0, 0.2, 0.8], outputRange: [0, 0, o.y], extrapolate: 'clamp' }) },
                ],
              },
            ]}
          >
            <Ionicons name="star" size={28} color={colors.gold} />
          </Animated.View>
        ))}
        <Animated.View style={{ transform: [{ scale: giftScale }] }}>
          <Ionicons name="gift" size={96} color={colors.gold} />
        </Animated.View>
        <Animated.View style={[styles.textBlock, { opacity: textOpacity }]}>
          <Text style={styles.heading}>Reward redeemed</Text>
          <Text style={styles.title} numberOfLines={2}>{rewardTitle}</Text>
          <Text style={styles.pending}>{PENDING_APPROVAL_LINE}</Text>
        </Animated.View>
      </View>
    </Animated.View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    scrim: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: colors.overlayDark,
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 10,
    },
    center: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
    star: { position: 'absolute' },
    textBlock: { alignItems: 'center', marginTop: 12 },
    heading: { fontSize: 28, fontWeight: '800', color: colors.white, marginTop: 8, textAlign: 'center' },
    pending: { fontSize: 16, fontWeight: '600', color: colors.white, marginTop: 10, textAlign: 'center' },
    title: { fontSize: 20, fontWeight: '700', color: colors.gold, marginTop: 6, textAlign: 'center' },
  })
