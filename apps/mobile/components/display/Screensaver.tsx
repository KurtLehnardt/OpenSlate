import { useEffect, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { useAppTheme, type Palette } from '../../theme'
import { formatClock, msToNextMinute } from '../../lib/screensaver/clock'

interface ScreensaverProps {
  /** The household timezone: the clock and date are shown in it. */
  tz: string
  /** Called by the tap that dismisses the overlay (and by VoiceOver's activate). */
  onDismiss: () => void
}

/**
 * The full-screen screensaver overlay. It is the one place the screensaver's
 * look lives: the photo slideshow (#178) extends THIS component (it adds the
 * photo layer behind the clock) instead of replacing it. For now it is a
 * large clock and the date on a black screen.
 *
 * Mounted by ScreensaverProvider only while the idle store says "shown". The
 * idle store handles the touch itself (it listens at the root and hides the
 * overlay on the first touch), so the tap never reaches the screen below:
 * nothing underneath saw the touch start. onPress is for accessibility
 * activation, which produces no touch events.
 */
export function Screensaver({ tz, onDismiss }: ScreensaverProps) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [now, setNow] = useState(() => Date.now())

  // Redraw on the minute, not every second.
  useEffect(() => {
    const id = setTimeout(() => setNow(Date.now()), msToNextMinute(now))
    return () => clearTimeout(id)
  }, [now])

  const { time, date } = formatClock(now, tz)

  return (
    <Pressable
      style={styles.overlay}
      onPress={onDismiss}
      accessibilityRole="button"
      accessibilityLabel={`Screensaver. ${time}, ${date}`}
      accessibilityHint="Double tap to dismiss"
      testID="screensaver-overlay"
    >
      <Text style={styles.time} adjustsFontSizeToFit numberOfLines={1}>
        {time}
      </Text>
      <Text style={styles.date} numberOfLines={1}>
        {date}
      </Text>
    </Pressable>
  )
}

// The screensaver is dark in every theme (it is a dim display for a dark room), so it uses the fixed
// black and white tokens rather than the page and surface colors.
const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    overlay: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 1000,
      elevation: 1000,
      backgroundColor: colors.black,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 32,
    },
    time: {
      color: colors.white,
      fontSize: 144,
      fontWeight: '200',
      fontVariant: ['tabular-nums'],
    },
    date: {
      color: colors.white,
      opacity: 0.8,
      fontSize: 32,
      fontWeight: '300',
      marginTop: 8,
    },
  })
