import React, { useMemo } from 'react'
import { StyleSheet, TouchableOpacity, useWindowDimensions, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { useLayoutWidth } from '../../hooks/useLayoutWidth'
import { leftoverLabel, type Leftover } from '../../lib/recipe-ideas/leftover-food'
import { LINE, lineLayout } from '../../lib/recipe-ideas/line'
import type { Idea, IdeaDay } from '../../lib/recipe-ideas/suggestions'
import { CHECK_SETTINGS, ideaLabel, ideaReason, ideasHeading, notKnownText, notNowLabel, whenWord } from '../../lib/recipe-ideas/words'
import { MAX_TOTAL_TEXT_SCALE } from '../../lib/text-size'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { Text, useTextSize } from '../ui/Text'

/** A recipe to cook, or what is left of a meal. */
export type LineOffer = { idea: Idea; leftover?: undefined; onNotNow: () => void } | { leftover: Leftover; idea?: undefined; onUsedUp: () => void }

interface Props {
  offer: LineOffer
  when: IdeaDay['when']
  /** Food settings that nobody enforces: said in place of the reason. */
  warning: boolean
  foodRules: boolean
  busy: boolean
  onOpen: () => void
  onPlan: () => void
  onMore: () => void
}

/**
 * One slim line above the week (docs/specs/recipe-ideas.md 5.1): the best idea for the dinner that is missing, "Plan it"
 * and "More ideas". It takes one row, because the wall iPad shows the whole week below it. Leftovers come before any
 * idea (3.3), with "Used up" beside "Plan it" where the line is wide enough for it.
 */
export function SuggestedLine({ offer, when, warning, foodRules, busy, onOpen, onPlan, onMore }: Props) {
  const { idea, leftover } = offer
  const { accent, colors } = useAppTheme()
  const { factorFor } = useTextSize()
  const { breakpoint } = useBreakpoint()
  const { fontScale } = useWindowDimensions()
  const [width, onLayout] = useLayoutWidth()
  const roomy = breakpoint !== 'compact'
  const styles = useMemo(() => makeStyles(colors), [colors])
  const limit = { maxFontSizeMultiplier: MAX_TOTAL_TEXT_SCALE }
  const scale = factorFor(limit) * Math.min(fontScale, MAX_TOTAL_TEXT_SCALE)
  // "Used up" stands here only where the words of "More ideas" stay beside it. The sheet and VoiceOver have it always.
  const three = lineLayout(width, scale, true)
  const showUsedUp = leftover !== undefined && three.more === 'words' && !three.stacked
  const { more, reason, stacked } = showUsedUp ? three : lineLayout(width, scale)
  const button = [styles.button, roomy && styles.buttonRoomy]
  // What the family must know before it plans the dish. It takes the place of the reason, and of the heading where there
  // is no room for both.
  const check = warning ? CHECK_SETTINGS : null
  const notKnown = leftover ? null : notKnownText(offer.idea, foodRules)
  const note = leftover ? (leftover.problem ?? check) : (check ?? notKnown)
  const why = note ?? (leftover ? leftover.useBy : ideaReason(offer.idea))
  // Without room for a reason, the use-by date is worth more than the heading.
  const dated = leftover && !reason ? (when === 'tomorrow' ? `Tomorrow · ${leftover.useBy}` : leftover.useBy) : null
  const title = leftover ? leftover.title : idea!.title
  const dish = leftover ? leftover.dish : title
  const words = leftover ? leftoverLabel(leftover, check) : ideaLabel(offer.idea, notKnown, check)
  // The other thing to do than to plan it.
  const other = leftover ? { name: 'usedUp', label: 'Used up', run: offer.onUsedUp } : { name: 'notNow', label: notNowLabel(when), run: offer.onNotNow }

  return (
    <View style={[styles.line, stacked && styles.stacked]} onLayout={onLayout} testID="suggested-line">
      <TouchableOpacity
        style={[styles.dish, stacked && styles.dishStacked]}
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`${ideasHeading(when)}. ${words}`}
        accessibilityHint={leftover ? 'Opens it in the pantry' : 'Opens the recipe'}
        accessibilityActions={[
          { name: 'plan', label: 'Plan it' },
          { name: other.name, label: other.label },
        ]}
        onAccessibilityAction={({ nativeEvent }) => (nativeEvent.actionName === 'plan' ? onPlan() : other.run())}
      >
        <Text {...limit} style={[styles.heading, roomy && styles.headingRoomy]} numberOfLines={note ? 2 : 1}>
          {reason || !note ? (dated ?? ideasHeading(when)) : note}
          {reason && why ? <Text style={styles.reason}>{` · ${why}`}</Text> : null}
        </Text>
        <Text {...limit} style={[styles.title, roomy && styles.titleRoomy]} numberOfLines={stacked ? 2 : 1}>
          {title}
        </Text>
      </TouchableOpacity>
      <View style={styles.buttons}>
        <TouchableOpacity
          style={[button, { backgroundColor: accent, borderColor: accent }, busy && styles.busy]}
          onPress={onPlan}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Plan it"
          accessibilityHint={`Plans ${dish} for ${whenWord(when)}`}
          accessibilityState={{ disabled: busy, busy }}
        >
          <Text {...limit} style={[styles.buttonText, styles.planText]} numberOfLines={1}>
            Plan it
          </Text>
        </TouchableOpacity>
        {leftover && showUsedUp ? (
          <TouchableOpacity
            style={[button, busy && styles.busy]}
            onPress={offer.onUsedUp}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Used up"
            accessibilityHint={`Removes ${dish} from the leftovers`}
            accessibilityState={{ disabled: busy, busy }}
          >
            <Text {...limit} style={styles.buttonText} numberOfLines={1}>
              Used up
            </Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity style={[button, more === 'icon' && styles.icon]} onPress={onMore} accessibilityRole="button" accessibilityLabel="More ideas">
          {more === 'icon' ? (
            <Ionicons name="ellipsis-horizontal" size={22} color={colors.textPrimary} />
          ) : (
            <Text {...limit} style={styles.buttonText} numberOfLines={1}>
              More ideas
            </Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    line: {
      // The column around it may centre its children; the line takes the full width.
      alignSelf: 'stretch',
      flexDirection: 'row',
      alignItems: 'center',
      gap: LINE.gap,
      paddingHorizontal: LINE.side,
      paddingVertical: 2,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 4, paddingVertical: 4 },
    dish: { flex: 1, minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    // In a column the height comes from the words.
    dishStacked: { flex: 0 },
    heading: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
    headingRoomy: { fontSize: 13 },
    reason: { fontWeight: '400' },
    title: { fontSize: 15, fontWeight: '700', color: colors.textPrimary },
    titleRoomy: { fontSize: 19 },
    buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: LINE.gap },
    button: {
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      paddingHorizontal: 11,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    buttonRoomy: { minHeight: 48 },
    icon: { width: MIN_TAP_TARGET, paddingHorizontal: 0 },
    buttonText: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
    planText: { color: colors.textOnAccent },
    busy: { opacity: 0.5 },
  })
