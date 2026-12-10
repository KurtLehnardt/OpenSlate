import { useEffect, useMemo, useState } from 'react'
import { AccessibilityInfo, Modal, Pressable, StyleSheet, Text } from 'react-native'
import { setStatusBarHidden } from 'expo-status-bar'
import { useAppTheme, type Palette } from '../../theme'
import { formatClock, msToNextMinute } from '../../lib/screensaver/clock'
import { SCREENSAVER_MODAL_PROPS, overlayAnnouncement } from '../../lib/screensaver/overlay'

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
 * Mounted by ScreensaverProvider only while the idle store says "shown". It is
 * a transparent over-full-screen Modal so it sits above sheets and the PIN
 * prompt (lib/screensaver/overlay.ts). A Modal is a separate native window:
 * the root touch listener never sees touches in it, so the overlay dismisses
 * itself. The tap that dismisses it begins in this window, so nothing below
 * sees it. While it shows the status bar is hidden, VoiceOver is told once,
 * and accessibilityViewIsModal keeps VoiceOver inside it.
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

  // Hide the status bar for as long as the overlay is mounted.
  useEffect(() => {
    setStatusBarHidden(true, 'fade')
    return () => setStatusBarHidden(false, 'fade')
  }, [])

  // Announce once, when it appears (the text is read from the first render, not each minute).
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(overlayAnnouncement(time, date))
  }, [])

  return (
    <Modal
      {...SCREENSAVER_MODAL_PROPS}
      supportedOrientations={[...SCREENSAVER_MODAL_PROPS.supportedOrientations]}
      visible
      onRequestClose={onDismiss}
    >
      <Pressable
        style={styles.overlay}
        onPress={onDismiss}
        onTouchEnd={onDismiss}
        accessibilityViewIsModal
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
    </Modal>
  )
}

// The screensaver is dark in every theme (it is a dim display for a dark room), so it uses the fixed
// black and white tokens rather than the page and surface colors.
const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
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
