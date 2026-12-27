/**
 * The frame that every tile of the Today screen stands in: the card, its heading, the part that is tapped, a button,
 * and what it says while it reads or when it could not (docs/specs/today-screen.md 3.3, 3.5, 11).
 */
import React, { useCallback, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { StyleSheet, TouchableOpacity, View, type StyleProp, type ViewStyle } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { useImpatient } from '../../hooks/useTodayAgenda'
import { lineHeight, type TodayMetrics } from '../../lib/today/layout'
import { textWidth } from '../../lib/today/text-width'
import { MIN_TAP_TARGET, useAppTheme } from '../../theme'
import { TodayText } from './TodayText'

type IconName = ComponentProps<typeof MaterialCommunityIcons>['name']

const BUTTON_PADDING_X = 20
const BUTTON_PADDING_Y = 6
const ICON_GAP = 6
const BORDER = 1

export const tileText = (fontSize: number) => ({ fontSize, lineHeight: lineHeight(fontSize) })

/** `tint` fills the card; without one it is a card on the page, with an edge. */
export function TileCard({ metrics: { tile }, tint, children }: { metrics: TodayMetrics; tint?: string; children: ReactNode }) {
  const { colors } = useAppTheme()
  return (
    <View
      style={{
        backgroundColor: tint ?? colors.surface,
        borderColor: tint ?? colors.border,
        borderWidth: BORDER,
        borderRadius: 20,
        paddingVertical: tile.paddingVertical,
        paddingHorizontal: tile.paddingHorizontal,
      }}
    >
      {children}
    </View>
  )
}

export function TileHeading({ metrics, icon, label, tone = 'textSecondary' }: { metrics: TodayMetrics; icon: IconName; label: string; tone?: 'textPrimary' | 'textSecondary' }) {
  const { colors } = useAppTheme()
  return (
    <View style={[styles.heading, { marginBottom: metrics.tile.gap }]}>
      <MaterialCommunityIcons
        name={icon}
        size={Math.round(metrics.size.tileLabel * metrics.factor)}
        color={colors[tone]}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <TodayText
        tone={tone}
        style={[tileText(metrics.size.tileLabel), styles.headingText]}
        accessibilityRole="header"
        numberOfLines={metrics.uncut ? undefined : 1}
      >
        {label}
      </TodayText>
    </View>
  )
}

/** The words of a tile, which open its screen. A finger anywhere on the card above them counts too. */
export function TileOpen({
  metrics,
  label,
  hint,
  onPress,
  style,
  children,
}: {
  metrics: TodayMetrics
  label: string
  hint: string
  onPress: () => void
  style?: StyleProp<ViewStyle>
  children: ReactNode
}) {
  const { tile, size, factor } = metrics
  const above = lineHeight(size.tileLabel) * factor + tile.gap + tile.paddingVertical
  return (
    <TouchableOpacity
      style={[styles.open, style]}
      onPress={onPress}
      hitSlop={{ top: above, bottom: tile.paddingVertical, left: tile.paddingHorizontal, right: tile.paddingHorizontal }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
    >
      {children}
    </TouchableOpacity>
  )
}

/** Whether a button cannot stand beside `words` in a tile of this width, and goes below them. */
export function buttonBelow(metrics: TodayMetrics, width: number, words: { text: string; size: number }, button: { text: string; icon?: boolean }): boolean {
  const { factor, size, tile, tileGap } = metrics
  const inner = width - 2 * (tile.paddingHorizontal + BORDER)
  const icon = button.icon ? size.action * factor + ICON_GAP : 0
  const buttonWidth = Math.max(MIN_TAP_TARGET, textWidth(button.text, size.action) * factor + icon + 2 * BUTTON_PADDING_X)
  return textWidth(words.text, words.size) * factor + tileGap + buttonWidth > inner
}

interface TileButtonProps {
  metrics: TodayMetrics
  text: string
  /** What VoiceOver says, when the word alone does not tell. */
  label: string
  onPress: () => void
  disabled?: boolean
  busy?: boolean
  icon?: IconName
  /** Filled with the accent colour; otherwise a light fill. */
  strong?: boolean
}

export function TileButton({ metrics, text, label, onPress, disabled, busy, icon, strong }: TileButtonProps) {
  const { colors } = useAppTheme()
  const tone = strong ? 'textOnAccent' : 'primaryDark'
  const height = metrics.tile.button
  return (
    <TouchableOpacity
      style={[styles.button, { minHeight: height, borderRadius: height / 2, backgroundColor: strong ? colors.primary : colors.primaryLight }]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
    >
      {icon ? (
        <MaterialCommunityIcons
          name={icon}
          size={Math.round(metrics.size.action * metrics.factor)}
          color={colors[tone]}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
      ) : null}
      <TodayText tone={tone} style={[tileText(metrics.size.action), styles.buttonText]}>
        {text}
      </TodayText>
    </TouchableOpacity>
  )
}

export interface TileRead {
  /** Every read of the tile has answered. */
  answered: boolean
  /** One could not be read, and has not answered since: what the tile would call empty must not be said. */
  failed: boolean
  retry: () => void
  /** Being read again because somebody asked. */
  retrying: boolean
}

interface Read {
  data: unknown
  isError: boolean
  refetch: () => Promise<unknown>
}

export function useTileRead(queries: readonly Read[]): TileRead {
  const answered = queries.every((q) => q.data !== undefined)
  // Until an answer: a query that is read again after a failure says nothing about it meanwhile.
  const failed = useRef(false)
  if (queries.some((q) => q.isError)) failed.current = true
  else if (answered) failed.current = false
  const [retrying, setRetrying] = useState(false)
  const latest = useRef(queries)
  latest.current = queries
  const retry = useCallback(() => {
    setRetrying(true)
    void Promise.all(latest.current.map((q) => q.refetch())).finally(() => setRetrying(false))
  }, [])
  return { answered, failed: failed.current, retry, retrying }
}

/** `what` could not be read ("dinner", "the list"), with the way to read it again. */
export function TileUnread({ metrics, what, read: { retry, retrying } }: { metrics: TodayMetrics; what: string; read: TileRead }) {
  return (
    <View style={[styles.unread, { gap: metrics.tileGap }]}>
      <TodayText style={[tileText(metrics.size.message), styles.message]}>{retrying ? `Loading ${what}` : `Could not load ${what}`}</TodayText>
      <TileButton metrics={metrics} text="Try again" label={`Try loading ${what} again`} onPress={retry} disabled={retrying} busy={retrying} />
    </View>
  )
}

/** Room for the words while they are read: empty for a moment, then a quiet shape. */
export function TileWaiting({ metrics, what }: { metrics: TodayMetrics; what: string }) {
  const { colors } = useAppTheme()
  const impatient = useImpatient(true)
  const height = Math.max(MIN_TAP_TARGET, lineHeight(metrics.size.message) * metrics.factor)
  return impatient ? (
    <View accessible accessibilityLabel={`Loading ${what}`} style={{ height, borderRadius: 12, backgroundColor: colors.surfaceSecondary }} />
  ) : (
    <View style={{ height }} />
  )
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', gap: ICON_GAP },
  headingText: { flex: 1, fontWeight: '600' },
  open: { minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: ICON_GAP,
    minWidth: MIN_TAP_TARGET,
    paddingHorizontal: BUTTON_PADDING_X,
    paddingVertical: BUTTON_PADDING_Y,
  },
  buttonText: { fontWeight: '600' },
  unread: { alignItems: 'flex-start' },
  message: { fontWeight: '600' },
})
