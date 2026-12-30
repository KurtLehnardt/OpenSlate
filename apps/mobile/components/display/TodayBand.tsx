import { Component, memo, useContext, useLayoutEffect, useMemo, type ReactNode } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'
import { useTodayBand } from '../../hooks/useTodayBand'
import { isPadDevice } from '../../lib/is-pad'
import { logError } from '../../lib/logger'
import { NO_INSETS, pinnedDrift } from '../../lib/screensaver/clock-look'
import { BAND_LABEL_OPACITY, CLOCK_SCRIM_OPACITY, CLOCK_SCRIM_PADDING, CLOCK_SCRIM_RADIUS } from '../../lib/screensaver/legibility'
import type { TodayBand as TodayBandMode } from '../../lib/screensaver/settings'
import { bandPlace, bandSides, partWidths, type BandInput } from '../../lib/screensaver/today-band'
import { MAX_TOTAL_TEXT_SCALE } from '../../lib/text-size'
import { totalTextFactor } from '../../lib/today/layout'
import { useAppTheme, type Palette } from '../../theme'
import { Text, useTextSize } from '../ui/Text'

/** What the rest of the screensaver has to know of the band. */
export interface BandState {
  /** By how much the clock's area, the caption and the mute button move up. */
  lift: number
  /** Its words, for the one label that VoiceOver reads. */
  spoken: string | null
}

export const NO_BAND: BandState = { lift: 0, spoken: null }

interface Props {
  mode: Exclude<TodayBandMode, 'off'>
  /** The overlay's measured size; 0 before that, and then the window's is taken. */
  width: number
  height: number
  /** The height kept clear for a photo's caption; 0 without one. */
  captionReserve: number
  /** The corner where the mute button can stand, and how far from that edge the band has to stay; null where it never shows. */
  muteSide: 'left' | 'right' | null
  muteRoom: number
  /** The burn-in step: with each one the band hops, as a pinned clock does. */
  step: number
  /** Keep it stable. */
  onChange: (band: BandState) => void
}

/** Text of an exact size: bandPlace has counted the text size setting and Dynamic Type already. */
const EXACT = { allowFontScaling: false, maxTextScale: 1, numberOfLines: 1 } as const

/**
 * What goes wrong in the band (a row that cannot be read as an event or a meal) takes the band away and nothing else:
 * the photos and the clock stay. It is tried again when the screensaver comes up the next time.
 */
class BandBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    logError('screensaver-today', error)
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}

export const TodayBand = memo(function TodayBand(props: Props) {
  return (
    <BandBoundary>
      <Band {...props} />
    </BandBoundary>
  )
})

/**
 * The next event and dinner in one line at the bottom of the screensaver (docs/specs/today-screen.md 8). It takes no
 * touches and reads its own data, so what changes in it draws nothing but itself, and the clock when its height changes.
 */
function Band({ mode, width, height, captionReserve, muteSide, muteRoom, step, onChange }: Props) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const parts = useTodayBand(mode)
  const window = useWindowDimensions()
  const insets = useContext(SafeAreaInsetsContext) ?? NO_INSETS
  const { factorFor } = useTextSize()
  const area = width > 0 ? { width, height } : window
  const corner: BandInput['corner'] = muteSide && { side: muteSide, room: muteRoom }
  const place = bandPlace({
    area,
    insets,
    isPad: isPadDevice(),
    factor: totalTextFactor(factorFor({ maxFontSizeMultiplier: MAX_TOTAL_TEXT_SCALE }), window.fontScale),
    captionReserve,
    corner,
    // Until they are read there is room for both, so that the clock need not move when they come.
    parts: parts?.length ?? 2,
  })

  const lift = place?.lift ?? 0
  const spoken = (place && parts?.map((part) => part.spoken).join('. ')) || null
  // Before the screen is drawn: the clock is never seen where the band will be.
  useLayoutEffect(() => {
    onChange({ lift, spoken })
  }, [lift, spoken, onChange])
  useLayoutEffect(() => () => onChange(NO_BAND), [onChange])

  if (!place || !parts?.length) return null
  const widths = partWidths(parts, place)
  const hop = pinnedDrift(step)
  return (
    <View
      style={[styles.line, { bottom: place.bottom, ...bandSides(parts, place), transform: [{ translateX: hop.x }, { translateY: hop.y }] }]}
      pointerEvents="none"
      // Read once through the dismiss button's label.
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="screensaver-today"
    >
      <View style={[styles.panel, { maxWidth: place.maxWidth, flexDirection: place.stacked ? 'column' : 'row', gap: place.gap }]}>
        <View style={styles.scrim} />
        {parts.map((part, i) => (
          <View key={i} style={[styles.part, { maxWidth: widths[i] }]}>
            <Text {...EXACT} style={[styles.label, place.label]}>
              {part.label}
            </Text>
            <Text {...EXACT} style={[styles.title, place.title]}>
              {part.title}
            </Text>
          </View>
        ))}
      </View>
    </View>
  )
}

// Dark in every theme, like the rest of the screensaver: the fixed black and white tokens.
const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    line: { position: 'absolute', alignItems: 'center' },
    panel: { paddingHorizontal: CLOCK_SCRIM_PADDING.horizontal, paddingVertical: CLOCK_SCRIM_PADDING.vertical },
    // The clock's panel, but not its transparency setting: nobody can make the band unreadable by changing the clock.
    scrim: {
      position: 'absolute',
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      borderRadius: CLOCK_SCRIM_RADIUS,
      backgroundColor: colors.black,
      opacity: CLOCK_SCRIM_OPACITY,
    },
    part: { flexShrink: 1 },
    label: { color: colors.white, fontWeight: '500', opacity: BAND_LABEL_OPACITY },
    title: { color: colors.white, fontWeight: '600' },
  })
