import React, { useEffect } from 'react'
import { StyleSheet, Text, View, type TextStyle } from 'react-native'
import { useCountdowns, useCountdownsAlways } from '../../hooks/useCountdowns'
import { countdownWords } from '../../lib/countdowns'
import { useAppTheme } from '../../theme'

interface Props {
  /** The look of the date line above it (size, opacity, halo). */
  style: TextStyle
  /** The widest it may be, so that a long title never widens (and so shrinks) the clock. */
  maxWidth: number
  /** What it says, for the overlay's VoiceOver label; null while it shows nothing. */
  onText: (text: string | null) => void
}

/**
 * The next countdown (#248) below the screensaver's date, while "Always show
 * countdowns" is on. It is part of the clock's measured box, so it moves with
 * the clock (burn-in) and has the same panel behind it over a photo.
 */
export function ScreensaverCountdown(props: Props) {
  const { always } = useCountdownsAlways()
  return always ? <NextCountdown {...props} /> : null
}

function NextCountdown({ style, maxWidth, onText }: Props) {
  const { colors } = useAppTheme()
  // White over black or a photo, as the clock and the date.
  const color = colors.white
  const [next] = useCountdowns({ limit: 1 })
  const words = next ? countdownWords(next) : ''
  const text = next ? `${next.title} ${words}` : null
  useEffect(() => {
    onText(text)
    return () => onText(null)
  }, [text, onText])
  if (!next) return null
  return (
    <View style={[styles.row, { maxWidth }]} testID="screensaver-countdown">
      {/* A long title is cut, never the days. */}
      <Text style={[style, styles.title, { color }]} numberOfLines={1}>
        {next.title}
      </Text>
      <Text style={[style, { color }]} numberOfLines={1}>{` ${words}`}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  title: { flexShrink: 1 },
})
