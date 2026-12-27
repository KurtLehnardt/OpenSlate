import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../ui/Text';
import { useAppTheme, type Palette } from '../../theme';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import type { MemberProgress as MemberProgressData } from '../../lib/task-progress';
import { MemberMark } from '../household/MemberAvatar';

/** How long a bar takes to grow or shrink to its new value. */
const BAR_MS = 500;

interface BarProps {
  progress: MemberProgressData;
  /** Bar height; the wall display draws a thicker one. */
  height?: number;
}

/**
 * One member's bar: today's chores done out of assigned. The fill grows with an
 * animation unless Reduce Motion is on, then it jumps. VoiceOver reads the
 * whole bar as one element: "Ann: 3 of 5 chores done".
 */
export function ProgressBar({ progress, height = 8 }: BarProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const reduceMotion = useReduceMotion();
  const fill = useRef(new Animated.Value(progress.percent)).current;
  useEffect(() => {
    if (reduceMotion) {
      fill.setValue(progress.percent);
      return;
    }
    const anim = Animated.timing(fill, { toValue: progress.percent, duration: BAR_MS, useNativeDriver: false });
    anim.start();
    return () => anim.stop();
  }, [fill, progress.percent, reduceMotion]);
  const width = fill.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'], extrapolate: 'clamp' });
  return (
    <View
      style={[styles.track, { height, borderRadius: height / 2 }]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={progress.a11yLabel}
      accessibilityValue={{ min: 0, max: Math.max(progress.total, 1), now: progress.done }}
    >
      <Animated.View
        style={[styles.fill, { width, backgroundColor: progress.color ?? colors.textTertiary, borderRadius: height / 2 }]}
      />
    </View>
  );
}

interface MemberProgressProps {
  progress: readonly MemberProgressData[];
  /** Horizontal inset, matching the rest of the Tasks screen. */
  paddingHorizontal?: number;
}

/** The strip above the task list: one card per active member with a bar. Scrolls sideways when members outgrow the width. */
export function MemberProgress({ progress, paddingHorizontal = 16 }: MemberProgressProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (progress.length === 0) return null;
  return (
    <View style={styles.strip}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.stripContent, { paddingHorizontal }]}
      >
        {progress.map((p) => (
          <View key={p.memberId} style={styles.card}>
            <View style={styles.cardHeader} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <MemberMark avatar={p.avatar_url} color={p.color ?? colors.textTertiary} size={20} dotStyle={styles.dot} />
              <Text style={styles.name} numberOfLines={1}>{p.name}</Text>
              <Text style={styles.count}>{p.done}/{p.total}</Text>
            </View>
            <ProgressBar progress={p} />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  strip: {
    backgroundColor: colors.surface,
  },
  stripContent: {
    flexDirection: 'row',
    paddingVertical: 8,
    gap: 8,
  },
  card: {
    minWidth: 170,
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  name: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  count: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  track: {
    width: '100%',
    overflow: 'hidden',
    backgroundColor: colors.surfaceSecondary,
  },
  fill: {
    height: '100%',
  },
});
