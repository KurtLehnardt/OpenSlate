import React, { useMemo } from 'react'
import { ScrollView, StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native'
import { Text } from '../ui/Text'
import { useCountdowns, useCountdownsAlways } from '../../hooks/useCountdowns'
import { countdownSlots, countdownWords } from '../../lib/countdowns'
import type { EventView } from '../../lib/db/repos/types'
import { resolveEventColor } from '../../lib/event-colors'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { useTextSize } from '../ui/Text'

interface Props {
  /** Opens the event: its id as the calendar has it (an occurrence id for a series). */
  onOpen: (id: string) => void
  /** What the screen's own filter shows; keep it stable. */
  visible?: (event: EventView) => boolean
}

/**
 * The next one to three countdowns (#248) side by side, as many as fit, each
 * opening its event. The days are the largest text, to be read from across the
 * room. Nothing at all is drawn while there is nothing to count.
 */
export function CountdownBand({ onOpen, visible }: Props) {
  const { accent, colors } = useAppTheme()
  const { factor, roomy } = useTextSize()
  const styles = useMemo(() => roomy(makeStyles(colors), ['band', 'item', 'text']), [colors, roomy])
  const { width, fontScale } = useWindowDimensions()
  // Larger text, fewer side by side: the setting counts like Dynamic Type.
  const slots = countdownSlots(width, fontScale * factor)
  const countdowns = useCountdowns({ visible, limit: slots })
  if (countdowns.length === 0) return null
  return (
    <View style={styles.band} testID="countdown-band">
      {countdowns.map((c) => {
        const words = countdownWords(c)
        return (
          <TouchableOpacity
            key={c.id}
            style={styles.item}
            onPress={() => onOpen(c.id)}
            accessibilityRole="button"
            accessibilityLabel={`Countdown: ${c.title}, ${words}`}
            accessibilityHint="Opens the event"
          >
            <View style={[styles.bar, { backgroundColor: resolveEventColor({ color_override: c.event.color_override, members: c.event.member }, accent) }]} />
            {/* One on a phone reads as a line; several have the days below the title, so that they line up. */}
            <View style={[styles.text, slots === 1 && styles.line]}>
              <Text style={styles.title} numberOfLines={slots === 1 ? 2 : 1}>
                {c.title}
              </Text>
              <Text style={styles.days}>{words}</Text>
            </View>
          </TouchableOpacity>
        )
      })}
    </View>
  )
}

/** The most of the window's height the band takes on the chore wall; past it, it scrolls. */
const WALL_MAX_HEIGHT = 0.35

/**
 * The band of a screen that shows countdowns only with "Always show countdowns" on (the chore wall display).
 * Its height is limited: with very large text on a phone held sideways it would push the wall, and the
 * wall's Exit button, off the screen (#487).
 */
export function AlwaysCountdownBand(props: Props) {
  const { always } = useCountdownsAlways()
  const { height } = useWindowDimensions()
  if (!always) return null
  return (
    <ScrollView style={{ flexGrow: 0, maxHeight: height * WALL_MAX_HEIGHT }} alwaysBounceVertical={false}>
      <CountdownBand {...props} />
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    band: {
      flexDirection: 'row',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    item: {
      flex: 1,
      flexDirection: 'row',
      minHeight: MIN_TAP_TARGET,
      borderRadius: 12,
      overflow: 'hidden',
      backgroundColor: colors.surfaceSecondary,
    },
    // The event's own colour, as on the calendar below.
    bar: { width: 6 },
    text: {
      flex: 1,
      justifyContent: 'center',
      paddingHorizontal: spacing.md,
      paddingVertical: 6,
    },
    line: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'baseline',
      justifyContent: 'flex-start',
      columnGap: spacing.sm,
    },
    title: { fontSize: 17, fontWeight: '500', color: colors.textPrimary, flexShrink: 1 },
    days: { fontSize: 24, fontWeight: '700', color: colors.textPrimary },
  })
