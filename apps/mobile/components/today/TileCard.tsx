/**
 * The frame that every tile of the Today screen stands in: the card, its heading, the part that is tapped, a button,
 * and what it says while it reads or when it could not (docs/specs/today-screen.md 3.3, 3.5, 11).
 */
import React, { useCallback, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { StyleSheet, TouchableOpacity, View, type StyleProp, type ViewStyle } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { useExternalRefresh } from '../../hooks/useExternalRefresh'
import { useImpatient } from '../../hooks/useTodayAgenda'
import { lineHeight, TILE_EDGE, type TodayMetrics } from '../../lib/today/layout'
import { MIN_TAP_TARGET, useAppTheme } from '../../theme'
import { RetryingText } from './RetryingText'
import { TodayText } from './TodayText'

type IconName = ComponentProps<typeof MaterialCommunityIcons>['name']

const BUTTON_PADDING_Y = 6

export const tileText = (fontSize: number) => ({ fontSize, lineHeight: lineHeight(fontSize) })

/** `tint` fills the card; without one it is a card on the page, with an edge. */
export function TileCard({ metrics: { tile }, tint, children }: { metrics: TodayMetrics; tint?: string; children: ReactNode }) {
  const { colors } = useAppTheme()
  return (
    <View
      style={{
        backgroundColor: tint ?? colors.surface,
        borderColor: tint ?? colors.border,
        borderWidth: TILE_EDGE.border,
        borderRadius: 20,
        paddingVertical: tile.paddingVertical,
        paddingHorizontal: tile.paddingHorizontal,
      }}
    >
      {children}
    </View>
  )
}

export function TileHeading({ metrics, icon, label, tone = 'textSecondary', lines = 1 }: { metrics: TodayMetrics; icon: IconName; label: string; tone?: 'textPrimary' | 'textSecondary'; lines?: number }) {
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
        numberOfLines={metrics.uncut ? undefined : lines}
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

interface TileButtonProps {
  metrics: TodayMetrics
  text: string
  /** What VoiceOver says, when the word alone does not tell. */
  label: string
  hint?: string
  onPress: () => void
  disabled?: boolean
  busy?: boolean
  icon?: IconName
  /** Filled with the accent colour; otherwise a light fill. */
  strong?: boolean
}

export function TileButton({ metrics, text, label, hint, onPress, disabled, busy, icon, strong }: TileButtonProps) {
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
      accessibilityHint={hint}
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
  const again = useCallback(() => Promise.all(latest.current.map((q) => q.refetch())), [])
  const retry = useCallback(() => {
    setRetrying(true)
    void again().finally(() => setRetrying(false))
  }, [again])
  // Nobody may be there to press the button: as an external calendar that could not be read, it is read again as often
  // as a poll and when the app comes back. Nothing is polled while nothing has failed.
  useExternalRefresh(again, failed.current)
  return { answered, failed: failed.current, retry, retrying }
}

/** `what` could not be read ("dinner", "the list"), with the way to read it again. */
export function TileUnread({ metrics, what, read: { retry, retrying } }: { metrics: TodayMetrics; what: string; read: TileRead }) {
  return (
    <View style={[styles.unread, { gap: metrics.tileGap }]}>
      {/* As wide as the card, so that the words that stand over these have their line. */}
      <View style={styles.unreadWords}>
        <RetryingText style={[tileText(metrics.size.message), styles.message]} words={`Could not load ${what}`} again={`Loading ${what}`} retrying={retrying} />
      </View>
      <TileButton metrics={metrics} text="Try again" label={`Try loading ${what} again`} onPress={retry} disabled={retrying} busy={retrying} />
    </View>
  )
}

/** In the place of a tile that failed (components/PartBoundary.tsx). */
export function TileFailed({ metrics, what }: { metrics: TodayMetrics; what: string }) {
  return (
    <TileCard metrics={metrics}>
      <TodayText style={[tileText(metrics.size.message), styles.message]}>{`${what} could not be shown.`}</TodayText>
    </TileCard>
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
  heading: { flexDirection: 'row', alignItems: 'center', gap: TILE_EDGE.iconGap },
  headingText: { flex: 1, fontWeight: '600' },
  open: { minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: TILE_EDGE.iconGap,
    minWidth: MIN_TAP_TARGET,
    paddingHorizontal: TILE_EDGE.buttonPadding,
    paddingVertical: BUTTON_PADDING_Y,
  },
  buttonText: { fontWeight: '600' },
  unread: { alignItems: 'flex-start' },
  unreadWords: { alignSelf: 'stretch' },
  message: { fontWeight: '600' },
})
