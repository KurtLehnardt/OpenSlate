import React, { useEffect } from 'react'
import { StyleSheet, View, type TextStyle } from 'react-native'
import { Text } from '../ui/Text'
import { useCountdowns, useCountdownsAlways } from '../../hooks/useCountdowns'
import { countdownWords } from '../../lib/countdowns'
import { useAppTheme } from '../../theme'

interface Props {
  /** The look of the date line above it (size, opacity, halo). */
  style: TextStyle
  /** Where the clock's lines are: centred alone on black, at the left over a photo. */
  align: 'center' | 'flex-start'
  /** What it says, for the overlay's VoiceOver label; null while it shows nothing. */
  onText: (text: string | null) => void
}

/**
 * The next countdown (#248) below the screensaver's date, while "Always show
 * countdowns" is on. It is part of the clock's measured box, so it moves with
 * the clock (burn-in) and has the same panel behind it over a photo. The box
 * is as wide as the time and the date make it: this line takes that width and
 * never adds to it, so a long title is cut and the clock is not shrunk to fit.
 */
export function ScreensaverCountdown(props: Props) {
  const { always } = useCountdownsAlways()
  return always ? <NextCountdown {...props} /> : null
}

function NextCountdown({ style, align, onText }: Props) {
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
    <View style={styles.line}>
      {/* An empty line keeps the height; the words lie over it, where they cannot widen the box. */}
      <Text style={[style, { color }]}> </Text>
      <View style={[styles.words, { justifyContent: align }]} testID="screensaver-countdown">
        {/* A long title is cut, never the days. */}
        <Text style={[style, styles.title, { color }]} numberOfLines={1} ellipsizeMode="tail">
          {next.title}
        </Text>
        <Text style={[style, { color }]} numberOfLines={1}>{` ${words}`}</Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  line: { alignSelf: 'stretch' },
  words: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row' },
  title: { flexShrink: 1 },
})
