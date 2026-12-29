import { useEffect, useMemo, useRef, useState } from 'react'
import { AccessibilityInfo, Animated, Modal, Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native'
import { Text } from '../ui/Text'
import { setStatusBarHidden } from 'expo-status-bar'
import { useAppTheme, type Palette } from '../../theme'
import { useReduceMotion } from '../../hooks/useReduceMotion'
import { DEFAULT_TIME_FORMAT, formatHHmm, formatTime, type TimeFormatPreference } from '../../lib/dates'
import { BURN_IN_MARGIN, burnInPosition, burnInStep, placeBox, shouldGlide } from '../../lib/screensaver/burnin'
import { msToNextMinute } from '../../lib/screensaver/clock'
import { clockGlideMs } from '../../lib/screensaver/motion'
import { SCREENSAVER_MODAL_PROPS } from '../../lib/screensaver/overlay'
import {
  SLEEP_CLOCK_FADE_MS,
  SLEEP_CLOCK_OPACITY,
  SLEEP_HINT,
  sleepClockMotion,
  sleepLabel,
} from '../../lib/screensaver/sleep-state'
import type { SleepSettings } from '../../lib/screensaver/sleep-window'

interface SleepOverlayProps {
  /**
   * The overlay is on screen. Pass usePresented(asleep): while it is true the screensaver is blocked (no idle,
   * no keep-awake), and a sheet or the screensaver overlay in the way is taken down first.
   */
  visible: boolean
  /** The household timezone: the dim clock is shown in it. */
  tz: string
  timeFormat?: TimeFormatPreference
  settings: SleepSettings
  /** A tap (or VoiceOver's activate): wake the screen for a minute. */
  onWake: () => void
  /** The Modal finished dismissing (iOS onDismiss): anything waiting to be presented may go. */
  onDismissed: () => void
}

/**
 * The dark screen of sleep mode (#174): a black Modal over everything, with
 * an optional small dim clock. It stands in for the app between bedtime and
 * wake time; the real darkness comes from iOS Auto-Lock, which can only run
 * because keep-awake is released while this is up (lib/screensaver/sleep-state.ts).
 * No photos and no video play: nothing but this view is mounted.
 *
 * Like the screensaver it is a Modal (a separate native window) that
 * dismisses itself from its own touch handlers (and, like it, is rendered
 * beside the root touch listener, not under it), and VoiceOver is held inside
 * it (accessibilityViewIsModal). VoiceOver reads one button: the dark screen
 * and when it wakes, with "double tap to wake" as its hint.
 *
 * Burn-in: the clock is dim (SLEEP_CLOCK_OPACITY) and moves to another place
 * every few minutes. With Reduce Motion it never slides: it fades out, jumps
 * and fades back in, so only opacity changes.
 */
export function SleepOverlay({ visible, tz, timeFormat = DEFAULT_TIME_FORMAT, settings, onWake, onDismissed }: SleepOverlayProps) {
  return (
    <Modal
      {...SCREENSAVER_MODAL_PROPS}
      supportedOrientations={[...SCREENSAVER_MODAL_PROPS.supportedOrientations]}
      visible={visible}
      onRequestClose={onWake}
      onDismiss={onDismissed}
    >
      {visible && <SleepContent tz={tz} timeFormat={timeFormat} settings={settings} onWake={onWake} />}
    </Modal>
  )
}

function SleepContent({ tz, timeFormat, settings, onWake }: Pick<SleepOverlayProps, 'tz' | 'timeFormat' | 'settings' | 'onWake'>) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const reduceMotion = useReduceMotion()
  const pref = timeFormat ?? DEFAULT_TIME_FORMAT
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = setTimeout(() => setNow(Date.now()), msToNextMinute(now))
    return () => clearTimeout(id)
  }, [now])

  useEffect(() => {
    setStatusBarHidden(true, 'fade')
    return () => setStatusBarHidden(false, 'fade')
  }, [])

  const label = sleepLabel(formatHHmm(settings.wakeTime, pref))
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(`${label} ${SLEEP_HINT}`)
    // Once, when it appears.
  }, [])

  const time = formatTime(new Date(now), pref, { timeZone: tz })

  // Burn-in protection: the dim clock moves to its next place every few minutes.
  const [area, setArea] = useState({ width: 0, height: 0 })
  const [box, setBox] = useState({ width: 0, height: 0 })
  const target = useMemo(
    () => placeBox(burnInPosition(now), area, box, BURN_IN_MARGIN),
    [now, area.width, area.height, box.width, box.height]
  )
  const glide = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current
  const fade = useRef(new Animated.Value(SLEEP_CLOCK_OPACITY)).current
  const lastStep = useRef<number | null>(null)
  const [placed, setPlaced] = useState(false)
  const step = burnInStep(now)
  const motion = sleepClockMotion(reduceMotion)
  useEffect(() => {
    if (area.width === 0 || box.width === 0) return
    const stepped = shouldGlide({ placed, lastStep: lastStep.current, step, glideMs: 1 })
    lastStep.current = step
    if (!stepped) {
      // The first placement or a new screen size (rotation): jump.
      glide.setValue({ x: target.left, y: target.top })
      if (!placed) setPlaced(true)
      return
    }
    if (motion === 'glide') {
      const anim = Animated.timing(glide, { toValue: { x: target.left, y: target.top }, duration: clockGlideMs(false), useNativeDriver: true })
      anim.start()
      return () => anim.stop()
    }
    // Reduce Motion: opacity only. Fade out, jump while invisible, fade back in.
    const anim = Animated.sequence([
      Animated.timing(fade, { toValue: 0, duration: SLEEP_CLOCK_FADE_MS, useNativeDriver: true }),
      Animated.timing(glide, { toValue: { x: target.left, y: target.top }, duration: 0, useNativeDriver: true }),
      Animated.timing(fade, { toValue: SLEEP_CLOCK_OPACITY, duration: SLEEP_CLOCK_FADE_MS, useNativeDriver: true }),
    ])
    anim.start()
    return () => anim.stop()
  }, [target.left, target.top, step, area.width, box.width, motion, glide, fade, placed])

  const onAreaLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    setArea((a) => (a.width === width && a.height === height ? a : { width, height }))
  }
  const onBoxLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    setBox((b) => (b.width === width && b.height === height ? b : { width, height }))
  }

  return (
    <View style={styles.overlay} onLayout={onAreaLayout} accessibilityViewIsModal>
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onWake}
        onTouchEnd={onWake}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={SLEEP_HINT}
        testID="sleep-overlay"
      />
      {settings.showClock && (
        <Animated.View
          style={[styles.clock, { opacity: placed ? fade : 0, transform: glide.getTranslateTransform() }]}
          onLayout={onBoxLayout}
          pointerEvents="none"
          // The dismiss button's label says what it is; the clock adds nothing for VoiceOver.
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Text style={styles.time} numberOfLines={1}>
            {time}
          </Text>
        </Animated.View>
      )}
    </View>
  )
}

// Dark in every theme (it is a dim display for a dark room), so the fixed black and white tokens, not page colors.
const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    overlay: { flex: 1, backgroundColor: colors.black },
    clock: { position: 'absolute', left: 0, top: 0 },
    time: { color: colors.white, fontSize: 56, fontWeight: '200', fontVariant: ['tabular-nums'] },
  })
