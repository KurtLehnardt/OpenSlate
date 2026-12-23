import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  AccessibilityInfo,
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { setStatusBarHidden } from 'expo-status-bar'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { useReduceMotion } from '../../hooks/useReduceMotion'
import { useScreensaverPlaylist } from '../../hooks/useScreensaverPlaylist'
import { useSlideshow } from '../../hooks/useSlideshow'
import { DEFAULT_TIME_FORMAT, type TimeFormatPreference } from '../../lib/dates'
import { formatClock, msToNextMinute } from '../../lib/screensaver/clock'
import { BURN_IN_MARGIN, burnInPosition, burnInStep, shouldGlide } from '../../lib/screensaver/burnin'
import {
  NO_INSETS,
  clockLook,
  pinnedDrift,
  pinnedMargins,
  pinnedPlace,
  placeClock,
  withPanelPadding,
  type Insets,
} from '../../lib/screensaver/clock-look'
import { PHOTO_SCRIM_OPACITY } from '../../lib/screensaver/legibility'
import { clockGlideMs, effectiveIntervalMs } from '../../lib/screensaver/motion'
import { actionMeaning, classifyTouch, screensaverActions, type TouchMeaning } from '../../lib/screensaver/gesture'
import { effectivePhotoMotion, motionDurationMs, transitionMs } from '../../lib/screensaver/photo-motion'
import { slideshowResume } from '../../lib/screensaver/resume'
import { SCREENSAVER_MODAL_PROPS, overlayAnnouncement } from '../../lib/screensaver/overlay'
import type { ScreensaverSettings } from '../../lib/screensaver/settings'
import { MUTE_TOGGLE_HINT, muteTogglePlace, muteToggleLabel, showMuteToggle } from '../../lib/screensaver/video-playback'
import { SlideshowLayers } from './SlideshowLayers'

interface ScreensaverProps {
  /** The overlay is on screen (the idle store says "shown"). The Modal stays mounted so its onDismiss can fire. */
  visible: boolean
  /** The household timezone: the clock and date are shown in it. */
  tz: string
  /** How the clock is written (12-hour, 24-hour or the device locale). Defaults to Automatic. */
  timeFormat?: TimeFormatPreference
  /** What to show and how (source, albums, interval, shuffle, caption). */
  settings: ScreensaverSettings
  /** Called by the tap that dismisses the overlay (and by VoiceOver's activate). */
  onDismiss: () => void
  /** The Modal finished dismissing (iOS onDismiss): anything waiting to be presented may go. */
  onDismissed: () => void
}

/** Space kept clear at the bottom for a caption, so the clock never lands on it. */
const CAPTION_RESERVE = 96

/** Width of the box the clock is measured in: more than the widest clock at 200 percent. */
const NATURAL_WIDTH = 4096

/** The mute toggle's distance from the screen edge (more inside a safe area). */
const MUTE_EDGE = 32

/** The moving clock's margin on every side: the burn-in margin, as it always was. */
const AUTO_MARGINS: Insets = { left: BURN_IN_MARGIN, top: BURN_IN_MARGIN, right: BURN_IN_MARGIN, bottom: BURN_IN_MARGIN }

/**
 * The full-screen screensaver overlay. It is the one place the screensaver's
 * look lives. With the clock source it is a large clock and the date on a
 * black screen. With the photos source (#178) a photo slideshow fills the
 * screen behind the same clock, under a subtle scrim so the digits read on
 * any photo; with no photo that can play (none chosen, every file missing)
 * it is the clock alone, as before.
 *
 * It is a transparent over-full-screen Modal, so it covers the navigation
 * content and the tab bar. It is NOT presented over other modals: iOS refuses
 * to present a second modal view controller, so while a sheet, an RN Modal or
 * a modal route is up the idle machine is blocked and this never shows
 * (lib/screensaver/presented.ts). The Modal stays mounted (hidden it renders
 * nothing) so onDismiss can tell the presentation gate when it is gone.
 *
 * A Modal is a separate native window: the root touch listener never sees
 * touches in it, so the overlay dismisses itself. The tap that dismisses it
 * begins in this window, so nothing below sees it. While it shows the status
 * bar is hidden, VoiceOver is told once, and accessibilityViewIsModal keeps
 * VoiceOver inside it.
 *
 * Everything that costs memory or timers (the playlist queries, the
 * slideshow store, the photo layers) mounts only while the overlay is up and
 * is released when it goes (see SlideshowLayers and lib/screensaver/slideshow).
 */
export function Screensaver({ visible, tz, timeFormat = DEFAULT_TIME_FORMAT, settings, onDismiss, onDismissed }: ScreensaverProps) {
  return (
    <Modal
      {...SCREENSAVER_MODAL_PROPS}
      supportedOrientations={[...SCREENSAVER_MODAL_PROPS.supportedOrientations]}
      visible={visible}
      onRequestClose={onDismiss}
      onDismiss={onDismissed}
    >
      {visible && <ScreensaverContent tz={tz} timeFormat={timeFormat} settings={settings} onDismiss={onDismiss} />}
    </Modal>
  )
}

function ScreensaverContent({ tz, timeFormat, settings, onDismiss }: Pick<ScreensaverProps, 'tz' | 'timeFormat' | 'settings' | 'onDismiss'>) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const reduceMotion = useReduceMotion()
  const [now, setNow] = useState(() => Date.now())
  const [hasPhoto, setHasPhoto] = useState(false)
  const [caption, setCaption] = useState<string | null>(null)
  const [hasVideo, setHasVideo] = useState(false)
  // Videos start as the setting says (muted unless turned off) every time the overlay appears; the toggle is for this showing only.
  const [muted, setMuted] = useState(settings.videosMuted)
  // What the photo layers can do for a swipe; set by the backdrop while it has something to show.
  const browse = useRef<SlideshowBrowse | null>(null)
  const [canBrowse, setCanBrowse] = useState(false)
  const photos = settings.source === 'photos'

  // Redraw on the minute, not every second.
  useEffect(() => {
    const id = setTimeout(() => setNow(Date.now()), msToNextMinute(now))
    return () => clearTimeout(id)
  }, [now])

  const { time, date } = formatClock(now, tz, timeFormat ?? DEFAULT_TIME_FORMAT)

  // Hide the status bar for as long as the overlay is mounted.
  useEffect(() => {
    setStatusBarHidden(true, 'fade')
    return () => setStatusBarHidden(false, 'fade')
  }, [])

  // Announce once, when it appears (the text is read from the first render, not each minute).
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(overlayAnnouncement(time, date))
  }, [])

  const big = !(photos && hasPhoto)
  const { clockScalePercent, clockShadow, clockBackgroundTransparency, clockTextTransparency } = settings
  const look = useMemo(
    () => clockLook({ clockPosition: 'auto', clockScalePercent, clockShadow, clockBackgroundTransparency, clockTextTransparency }, !big),
    [clockScalePercent, clockShadow, clockBackgroundTransparency, clockTextTransparency, big]
  )

  // Burn-in protection: the clock moves to its next place every few minutes.
  const [area, setArea] = useState({ width: 0, height: 0 })
  // The clock at its requested size, measured before it is scaled (a transform does not change layout).
  const [box, setBox] = useState({ width: 0, height: 0 })
  const reserve = photos && settings.showCaption ? CAPTION_RESERVE : 0
  // A pinned clock (#333) stays in one place, inside the safe area, and hops a few points every few minutes; the automatic one moves far.
  const pinned = pinnedPlace(settings.clockPosition)
  const isPinned = pinned !== null
  const insets = useContext(SafeAreaInsetsContext) ?? NO_INSETS
  const margins = useMemo(() => {
    // Over a photo the panel reaches past the digits, and must stay on screen (and outside the inset) too: a no-op at the default size on an iPad.
    const padH = big ? 0 : look.scrimPaddingHorizontal
    const padV = big ? 0 : look.scrimPaddingVertical
    return isPinned ? pinnedMargins(insets, { horizontal: padH, vertical: padV }) : withPanelPadding(AUTO_MARGINS, padH, padV)
  }, [isPinned, insets.left, insets.top, insets.right, insets.bottom, big, look.scrimPaddingHorizontal, look.scrimPaddingVertical])
  const step = isPinned ? 0 : burnInStep(now)
  const target = useMemo(() => {
    const spot = placeClock(pinned ?? burnInPosition(now), { width: area.width, height: Math.max(0, area.height - reserve) }, box, margins)
    // Pinned: a hop every burn-in step (a jump, not a glide: its step above is constant).
    const hop = isPinned ? pinnedDrift(burnInStep(now)) : { x: 0, y: 0 }
    return { left: spot.left + hop.x, top: spot.top + hop.y, fit: spot.fit }
  }, [settings.clockPosition, now, area.width, area.height, reserve, box.width, box.height, margins])
  const glide = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current
  const lastStep = useRef<number | null>(null)
  // Hidden until it has a place, so it never flashes at the corner before the first layout.
  const [placed, setPlaced] = useState(false)
  useEffect(() => {
    if (area.width === 0 || box.width === 0) return
    const ms = clockGlideMs(reduceMotion)
    const glideNow = shouldGlide({ placed, lastStep: lastStep.current, step, glideMs: ms })
    lastStep.current = step
    if (!glideNow) {
      // The first placement, Reduce Motion, or a new screen size (rotation): jump.
      glide.setValue({ x: target.left, y: target.top })
      if (!placed) setPlaced(true)
      return
    }
    // Only a burn-in step glides.
    const anim = Animated.timing(glide, { toValue: { x: target.left, y: target.top }, duration: ms, useNativeDriver: true })
    anim.start()
    return () => anim.stop()
  }, [target.left, target.top, step, area.width, box.width, reduceMotion, glide, placed])

  const onAreaLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    setArea((a) => (a.width === width && a.height === height ? a : { width, height }))
  }
  const onBoxLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    setBox((b) => (b.width === width && b.height === height ? b : { width, height }))
  }

  // A touch on the screen: a tap closes the screensaver, a sideways swipe shows the next or previous slide and does not (lib/screensaver/gesture.ts).
  // Plain touch events, not a responder: nothing claims the touch, and no state changes while a finger moves.
  const touch = useRef<{ x: number; y: number } | 'ignore' | null>(null)
  const act = (meaning: TouchMeaning) => {
    if (meaning === 'tap') onDismiss()
    else if (meaning === 'next') browse.current?.next()
    else if (meaning === 'previous') browse.current?.previous()
  }
  const onTouchStart = (e: GestureResponderEvent) => {
    const n = e.nativeEvent
    // A second finger makes it no tap and no swipe, until every finger is up.
    touch.current = n.touches && n.touches.length > 1 ? 'ignore' : { x: n.pageX, y: n.pageY }
  }
  const onTouchEnd = (e: GestureResponderEvent) => {
    const start = touch.current
    if (start === 'ignore') {
      if (!e.nativeEvent.touches?.length) touch.current = null
      return
    }
    touch.current = null
    // No start seen: treat it as a tap, as the overlay always did.
    act(start ? classifyTouch(e.nativeEvent.pageX - start.x, e.nativeEvent.pageY - start.y) : 'tap')
  }
  const onTouchCancel = () => {
    touch.current = null
  }
  const onAccessibilityAction = (e: AccessibilityActionEvent) => act(actionMeaning(e.nativeEvent.actionName))
  const actions = useMemo(() => screensaverActions(photos && canBrowse), [photos, canBrowse])

  const haloStyle = look.shadow &&
    !big && {
      textShadowColor: colors.black,
      textShadowOffset: { width: 0, height: look.shadow.offsetY },
      textShadowRadius: look.shadow.radius,
    }

  // The overlay is a plain view with the dismiss Pressable BEHIND the mute toggle (not around it):
  // a Pressable groups its children for VoiceOver, which would hide the toggle, and a tap on the
  // toggle must not dismiss.
  return (
    <View style={styles.overlay} onLayout={onAreaLayout} accessibilityViewIsModal testID="screensaver-area">
      {photos && (
        <PhotoBackdrop
          settings={settings}
          reduceMotion={reduceMotion}
          muted={muted}
          browse={browse}
          onBrowsable={setCanBrowse}
          onState={(has, text, video) => {
            setHasPhoto(has)
            setCaption(text)
            setHasVideo(video)
          }}
        />
      )}
      {/*
        The tap and swipe surface. It is a sibling of (and below) the mute toggle, so a touch on the toggle never reaches it.
        A VoiceOver double tap closes it (onAccessibilityTap); the custom actions are VoiceOver's way to browse or close.
      */}
      <View
        style={StyleSheet.absoluteFill}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchCancel}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`Screensaver. ${time}, ${date}`}
        accessibilityHint="Double tap to dismiss"
        accessibilityActions={actions}
        onAccessibilityAction={onAccessibilityAction}
        onAccessibilityTap={onDismiss}
        testID="screensaver-overlay"
      />
      {/*
        The Animated.View carries ONLY the glide's translate. Never put the scale in this transform: the glide runs on the
        native driver, which keeps the plain values it saw when the animated props were first built (a scale of 1) and writes
        them on every frame, and once a transform is animated Fabric ignores the transform React sends (RN 0.81
        RCTViewComponentView.mm:301-303). The scale lives on the plain View inside, which Animated never touches.
      */}
      <Animated.View
        style={[styles.clock, { opacity: placed ? 1 : 0, transform: glide.getTranslateTransform() }]}
        testID="screensaver-clock"
        pointerEvents="none"
        // Read once through the dismiss button's label.
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {/* Scale about the top left (placeClock placed the box at its scaled size). Wide, so the clock is measured at its natural size. */}
        <View style={[styles.clockFit, { transform: [{ scale: target.fit }], transformOrigin: 'top left' }]} testID="screensaver-clock-fit">
          {/* The measured box: it shrink-wraps the digits at their natural size (the wide parent never truncates them). */}
          <View style={[styles.clockBox, big ? styles.clockBig : styles.clockOnPhoto]} onLayout={onBoxLayout} testID="screensaver-clock-box">
            {!big && (
              <View
                style={[
                  styles.clockScrim,
                  {
                    top: -look.scrimPaddingVertical,
                    bottom: -look.scrimPaddingVertical,
                    left: -look.scrimPaddingHorizontal,
                    right: -look.scrimPaddingHorizontal,
                    borderRadius: look.scrimRadius,
                    opacity: look.scrimOpacity,
                  },
                ]}
                pointerEvents="none"
                testID="screensaver-clock-scrim"
              />
            )}
            <Text
              style={[styles.time, big ? styles.timeBig : styles.timeOnPhoto, { fontSize: look.timeFontSize, opacity: look.timeOpacity }, haloStyle]}
              numberOfLines={1}
              testID="screensaver-clock-time"
            >
              {time}
            </Text>
            <Text
              style={[
                styles.date,
                { fontSize: look.dateFontSize, marginTop: look.dateMarginTop, opacity: look.dateOpacity },
                haloStyle,
              ]}
              numberOfLines={1}
              testID="screensaver-clock-date"
            >
              {date}
            </Text>
          </View>
        </View>
      </Animated.View>
      {photos && settings.showCaption && caption ? (
        <View style={styles.captionWrap} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={[styles.caption, styles.shadow]} numberOfLines={2}>
            {caption}
          </Text>
        </View>
      ) : null}
      {photos && showMuteToggle({ isVideo: hasVideo, reduceMotion }) ? (
        <Pressable
          style={[
            styles.muteButton,
            // A corner inside the safe area, away from a clock pinned to the bottom right.
            { bottom: Math.max(MUTE_EDGE, insets.bottom + MUTE_EDGE / 2) },
            muteTogglePlace(settings.clockPosition) === 'left'
              ? { left: Math.max(MUTE_EDGE, insets.left + MUTE_EDGE / 2) }
              : { right: Math.max(MUTE_EDGE, insets.right + MUTE_EDGE / 2) },
          ]}
          onPress={() => setMuted((m) => !m)}
          // A sibling above the dismiss Pressable: a touch on it is the toggle's alone and never dismisses.
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={muteToggleLabel(muted)}
          accessibilityHint={MUTE_TOGGLE_HINT}
          // Selected: the sound is on.
          accessibilityState={{ selected: !muted }}
          testID="screensaver-mute-toggle"
        >
          <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={26} color={colors.white} />
        </Pressable>
      ) : null}
    </View>
  )
}

/** What a swipe does to the slideshow. */
interface SlideshowBrowse {
  next: () => void
  previous: () => void
}

interface PhotoBackdropProps {
  settings: ScreensaverSettings
  reduceMotion: boolean
  /** Videos: sound off. */
  muted: boolean
  /** The overlay reads the swipe actions from here. */
  browse: { current: SlideshowBrowse | null }
  /** There is more than one slide to browse (tells VoiceOver whether to offer Next and Previous). */
  onBrowsable: (browsable: boolean) => void
  /** Whether a photo or video is showing, its caption, and whether it is a video. */
  onState: (hasPhoto: boolean, caption: string | null, isVideo: boolean) => void
}

/** The photo layers and the scrim. Renders nothing while no photo can play (the clock then shows alone on black). */
function PhotoBackdrop({ settings, reduceMotion, muted, browse, onBrowsable, onState }: PhotoBackdropProps) {
  const { colors } = useAppTheme()
  const { entries, arrange } = useScreensaverPlaylist(settings)
  // Read once, when the overlay appears: with shuffle off it resumes where it stopped last time.
  const [startId] = useState(() => slideshowResume.startId(settings.shuffle))
  // With Reduce Motion a video does not move: its first frame stays for the interval like a photo.
  const intervalMs = effectiveIntervalMs(settings.intervalSeconds, reduceMotion)
  const { current, next, reportFailed, reportVideoEnded, showNext, showPrevious } = useSlideshow(
    entries,
    arrange,
    intervalMs,
    startId,
    !reduceMotion
  )
  const caption = current?.caption ?? null
  const has = current !== null
  const isVideo = current?.kind === 'video'
  const currentId = current?.id ?? null
  useEffect(() => {
    slideshowResume.shown(currentId, settings.shuffle)
  }, [currentId, settings.shuffle])
  useEffect(() => {
    onState(has, caption, isVideo)
    // onState is recreated each render; only the values matter.
  }, [has, caption, isVideo])
  const browsable = current !== null && next !== null
  useEffect(() => {
    browse.current = browsable ? { next: showNext, previous: showPrevious } : null
    onBrowsable(browsable)
    return () => {
      browse.current = null
    }
  }, [browsable, showNext, showPrevious])
  if (!current) return null
  const fadeMs = transitionMs(settings.photoTransition, reduceMotion)
  return (
    <>
      <SlideshowLayers
        current={current}
        next={next}
        fadeMs={fadeMs}
        motion={effectivePhotoMotion(settings.photoMotion, reduceMotion)}
        motionMs={motionDurationMs(intervalMs, fadeMs)}
        onFailed={reportFailed}
        muted={muted}
        playVideos={!reduceMotion}
        onVideoEnded={reportVideoEnded}
      />
      {/* A light scrim over the whole photo; the clock has its own, stronger one (legibility.ts). black is a fixed token. */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.black, opacity: PHOTO_SCRIM_OPACITY }]} pointerEvents="none" />
    </>
  )
}

// The screensaver is dark in every theme (it is a dim display for a dark room), so it uses the fixed
// black and white tokens rather than the page and surface colors.
const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: colors.black,
    },
    clock: {
      position: 'absolute',
      left: 0,
      top: 0,
      width: NATURAL_WIDTH,
    },
    // Wider than any screen, so the clock is measured at its natural size; the fit scale (clock-look.ts clockFit) brings it in.
    clockFit: { width: NATURAL_WIDTH },
    clockBox: { alignSelf: 'flex-start' },
    clockBig: { alignItems: 'center' },
    clockOnPhoto: { alignItems: 'flex-start' },
    time: {
      color: colors.white,
      fontWeight: '200',
      fontVariant: ['tabular-nums'],
    },
    // Sizes, opacities and the halo come from lib/screensaver/clock-look.ts (the settings), inline.
    timeBig: {},
    timeOnPhoto: { fontWeight: '300' },
    date: {
      color: colors.white,
      fontWeight: '300',
    },
    // Behind the digits only, so the rest of the photo keeps its brightness: 4.5:1 for white text on a white photo.
    // Its reach and opacity are inline (clock-look.ts); at the default settings they are the legibility.ts numbers.
    clockScrim: {
      position: 'absolute',
      backgroundColor: colors.black,
    },
    // A soft dark halo for the caption, a second guarantee of legibility beside the scrim.
    shadow: {
      textShadowColor: colors.black,
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 8,
    },
    // 44pt (MIN_TAP_TARGET) circle at the bottom right, on a dark scrim so the icon reads on any video.
    muteButton: {
      position: 'absolute',
      width: MIN_TAP_TARGET + 8,
      height: MIN_TAP_TARGET + 8,
      borderRadius: (MIN_TAP_TARGET + 8) / 2,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.overlayDark,
    },
    captionWrap: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 32,
      paddingHorizontal: 48,
      alignItems: 'center',
    },
    caption: {
      color: colors.white,
      fontSize: 24,
      fontWeight: '400',
      textAlign: 'center',
    },
  })
