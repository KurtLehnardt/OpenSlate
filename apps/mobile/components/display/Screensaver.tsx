import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  AccessibilityInfo,
  Animated,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native'
import { Text, useTextSize } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { setStatusBarHidden } from 'expo-status-bar'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { useReduceMotionState } from '../../hooks/useReduceMotion'
import { useScreensaverPlaylist } from '../../hooks/useScreensaverPlaylist'
import { useSlideshow } from '../../hooks/useSlideshow'
import { DEFAULT_TIME_FORMAT, type TimeFormatPreference } from '../../lib/dates'
import { formatClock, msToNextMinute } from '../../lib/screensaver/clock'
import { BURN_IN_MARGIN, burnInPosition, burnInStep, shouldGlide } from '../../lib/screensaver/burnin'
import {
  PIN_DRIFT,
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
import {
  ANNOUNCE_WINDOW_MS,
  actionMeaning,
  classifyTouch,
  screensaverActions,
  slideAnnouncement,
  type TouchMeaning,
} from '../../lib/screensaver/gesture'
import { effectivePhotoMotion, motionDurationMs, transitionMs } from '../../lib/screensaver/photo-motion'
import { slideshowResume } from '../../lib/screensaver/resume'
import { SCREENSAVER_MODAL_PROPS, overlayAnnouncement } from '../../lib/screensaver/overlay'
import type { ScreensaverSettings, TodayBand as TodayBandMode } from '../../lib/screensaver/settings'
import { MUTE_TOGGLE_HINT, muteTogglePlace, muteToggleLabel, showMuteToggle } from '../../lib/screensaver/video-playback'
import { ScreensaverCountdown } from './ScreensaverCountdown'
import { SlideshowLayers } from './SlideshowLayers'
import { NO_BAND, TodayBand } from './TodayBand'

interface ScreensaverProps {
  /** The overlay is on screen (the idle store says "shown"). The Modal stays mounted so its onDismiss can fire. */
  visible: boolean
  /** The household timezone: the clock and date are shown in it. */
  tz: string
  /** How the clock is written (12-hour, 24-hour or the device locale). Defaults to Automatic. */
  timeFormat?: TimeFormatPreference
  /** What to show and how (source, albums, interval, shuffle, caption). */
  settings: ScreensaverSettings
  /** The band with the next event and dinner (docs/specs/today-screen.md 8). Off: nothing of it is mounted, read or measured. */
  today?: TodayBandMode
  /** Called by the tap that dismisses the overlay (and by VoiceOver's activate). */
  onDismiss: () => void
  /** The Modal finished dismissing (iOS onDismiss): anything waiting to be presented may go. */
  onDismissed: () => void
}

/** Space kept clear at the bottom for a caption, so the clock never lands on it. */
const CAPTION_RESERVE = 96
/** The caption's distance from the bottom edge. */
const CAPTION_BOTTOM = 32

/** Width of the box the clock is measured in: more than the widest clock at 200 percent. */
const NATURAL_WIDTH = 4096

/** The mute toggle's distance from the screen edge (more inside a safe area). */
const MUTE_EDGE = 32
/** The mute toggle's width and height. */
const MUTE_SIZE = MIN_TAP_TARGET + 8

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
 * The overlay dismisses itself. It must not have the root touch listener
 * above it in the component tree: a Modal is a separate native window, but
 * React Native dispatches touches along component parents, so that listener
 * would take the overlay down at finger-down (ScreensaverProvider renders the
 * overlay beside it). A tap dismisses when the finger comes up and the whole
 * touch is in this window, so nothing below is pressed. While it shows the status
 * bar is hidden, VoiceOver is told once, and accessibilityViewIsModal keeps
 * VoiceOver inside it.
 *
 * Everything that costs memory or timers (the playlist queries, the
 * slideshow store, the photo layers) mounts only while the overlay is up and
 * is released when it goes (see SlideshowLayers and lib/screensaver/slideshow).
 */
export function Screensaver({ visible, tz, timeFormat = DEFAULT_TIME_FORMAT, settings, today = 'off', onDismiss, onDismissed }: ScreensaverProps) {
  return (
    <Modal
      {...SCREENSAVER_MODAL_PROPS}
      supportedOrientations={[...SCREENSAVER_MODAL_PROPS.supportedOrientations]}
      visible={visible}
      onRequestClose={onDismiss}
      onDismiss={onDismissed}
    >
      {visible && <ScreensaverContent tz={tz} timeFormat={timeFormat} settings={settings} today={today} onDismiss={onDismiss} />}
    </Modal>
  )
}

type ContentProps = Pick<ScreensaverProps, 'tz' | 'timeFormat' | 'settings' | 'onDismiss'> & { today: TodayBandMode }

function ScreensaverContent({ tz, timeFormat, settings, today, onDismiss }: ContentProps) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { reduceMotion, ready: reduceMotionRead } = useReduceMotionState()
  const [now, setNow] = useState(() => Date.now())
  const [hasPhoto, setHasPhoto] = useState(false)
  const [caption, setCaption] = useState<string | null>(null)
  const [hasVideo, setHasVideo] = useState(false)
  // The next countdown's words, for VoiceOver (ScreensaverCountdown draws it).
  const [countdown, setCountdown] = useState<string | null>(null)
  // The Today band: how far the clock's area and the caption move up for it, and its words for VoiceOver.
  const [band, setBand] = useState(NO_BAND)
  // Videos start as the setting says (muted unless turned off) every time the overlay appears; the toggle is for this showing only.
  const [muted, setMuted] = useState(settings.videosMuted)
  // What the photo layers can do for a swipe; set by the backdrop while it has something to show.
  const browse = useRef<SlideshowBrowse | null>(null)
  // Until when a change of slide is announced (set by a VoiceOver Next or Previous action).
  const announceUntil = useRef(0)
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

  const { box: textBox } = useTextSize()

  // Burn-in protection: the clock moves to its next place every few minutes.
  const [area, setArea] = useState({ width: 0, height: 0 })
  // The clock at its requested size, measured before it is scaled (a transform does not change layout).
  const [box, setBox] = useState({ width: 0, height: 0 })
  // The caption is taller with larger text, and the clock keeps clear of all of it.
  const reserve = photos && settings.showCaption ? textBox(CAPTION_RESERVE) : 0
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
    const spot = placeClock(pinned ?? burnInPosition(now), { width: area.width, height: Math.max(0, area.height - reserve - band.lift) }, box, margins)
    // Pinned: a hop every burn-in step (a jump, not a glide: its step above is constant).
    const hop = isPinned ? pinnedDrift(burnInStep(now)) : { x: 0, y: 0 }
    return { left: spot.left + hop.x, top: spot.top + hop.y, fit: spot.fit }
  }, [settings.clockPosition, now, area.width, area.height, reserve, band.lift, box.width, box.height, margins])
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
  const touch = useRef<{ x: number; y: number; travel: number } | 'ignore' | null>(null)
  const act = (meaning: TouchMeaning, byVoiceOver = false) => {
    if (meaning === 'tap') onDismiss()
    else if (meaning === 'next' || meaning === 'previous') {
      if (byVoiceOver) announceUntil.current = Date.now() + ANNOUNCE_WINDOW_MS
      browse.current?.[meaning]()
    }
  }
  const onTouchStart = (e: GestureResponderEvent) => {
    const n = e.nativeEvent
    browse.current?.touchStart()
    // A second finger makes it no tap and no swipe, until every finger is up.
    touch.current = n.touches && n.touches.length > 1 ? 'ignore' : { x: n.pageX, y: n.pageY, travel: 0 }
  }
  // The farthest the finger got from where it began: a drag that comes back is not a tap. A ref, no state.
  const onTouchMove = (e: GestureResponderEvent) => {
    const start = touch.current
    if (!start || start === 'ignore') return
    const d = Math.hypot(e.nativeEvent.pageX - start.x, e.nativeEvent.pageY - start.y)
    if (d > start.travel) start.travel = d
  }
  const onTouchEnd = (e: GestureResponderEvent) => {
    if (!e.nativeEvent.touches?.length) browse.current?.touchEnd()
    const start = touch.current
    if (start === 'ignore') {
      if (!e.nativeEvent.touches?.length) touch.current = null
      return
    }
    touch.current = null
    // No start seen: treat it as a tap, as the overlay always did.
    act(start ? classifyTouch(e.nativeEvent.pageX - start.x, e.nativeEvent.pageY - start.y, start.travel) : 'tap')
  }
  const onTouchCancel = () => {
    browse.current?.touchEnd()
    touch.current = null
  }
  const onAccessibilityAction = (e: AccessibilityActionEvent) => act(actionMeaning(e.nativeEvent.actionName), true)
  const actions = useMemo(() => screensaverActions(photos && canBrowse, Platform.OS), [photos, canBrowse])

  // The mute toggle's corner, and the caption's extra padding on that side so a long caption never runs under it.
  const muteShown = photos && showMuteToggle({ isVideo: hasVideo, reduceMotion })
  const muteSide = muteTogglePlace(settings.clockPosition, settings.clockScalePercent)
  const muteInset = Math.max(MUTE_EDGE, insets[muteSide] + MUTE_EDGE / 2)
  // Beside the band, which keeps clear of the corner from the start, so that it stays where it is when a video comes.
  const muteCanShow = photos && showMuteToggle({ isVideo: true, reduceMotion })
  // Above the band the caption has the whole width.
  const captionPad = muteShown && band.lift === 0 ? { [muteSide === 'left' ? 'paddingLeft' : 'paddingRight']: muteInset + MIN_TAP_TARGET + 8 + MUTE_EDGE / 2 } : null

  const haloStyle = look.shadow &&
    !big && {
      textShadowColor: colors.black,
      textShadowOffset: { width: 0, height: look.shadow.offsetY },
      textShadowRadius: look.shadow.radius,
    }

  // Stable, so that PhotoBackdrop is not drawn again with the minute, the band or the clock.
  const onBackdropState = useCallback((has: boolean, text: string | null, video: boolean) => {
    setHasPhoto(has)
    setCaption(text)
    setHasVideo(video)
  }, [])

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
          announceUntil={announceUntil}
          motionReady={reduceMotionRead}
          onBrowsable={setCanBrowse}
          onState={onBackdropState}
        />
      )}
      {/*
        The tap and swipe surface. It is a sibling of (and below) the mute toggle, so a touch on the toggle never reaches it.
        A VoiceOver double tap closes it (onAccessibilityTap); the custom actions are VoiceOver's way to browse or close.
      */}
      <View
        style={StyleSheet.absoluteFill}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchCancel}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`Screensaver. ${time}, ${date}${countdown ? `. ${countdown}` : ''}${band.spoken ? `. ${band.spoken}` : ''}`}
        accessibilityHint="Double tap to dismiss"
        accessibilityActions={actions}
        onAccessibilityAction={onAccessibilityAction}
        onAccessibilityTap={onDismiss}
        // VoiceOver's two-finger Z: the standard way to close a modal.
        onAccessibilityEscape={onDismiss}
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
            <ScreensaverCountdown
              style={StyleSheet.flatten([styles.date, { fontSize: look.dateFontSize, marginTop: look.dateMarginTop, opacity: look.dateOpacity }, haloStyle])}
              align={big ? 'center' : 'flex-start'}
              onText={setCountdown}
            />
          </View>
        </View>
      </Animated.View>
      {today !== 'off' && (
        <TodayBand
          mode={today}
          width={area.width}
          height={area.height}
          captionReserve={reserve}
          muteSide={muteCanShow ? muteSide : null}
          muteRoom={muteInset + MUTE_SIZE + PIN_DRIFT + 8}
          step={burnInStep(now)}
          onChange={setBand}
        />
      )}
      {photos && settings.showCaption && caption ? (
        <View style={[styles.captionWrap, { bottom: CAPTION_BOTTOM + band.lift }, captionPad]} testID="screensaver-caption" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={[styles.caption, styles.shadow]} numberOfLines={2}>
            {caption}
          </Text>
        </View>
      ) : null}
      {muteShown ? (
        <Pressable
          style={[
            styles.muteButton,
            // A corner inside the safe area, away from a clock pinned to the bottom right.
            { bottom: Math.max(MUTE_EDGE, insets.bottom + MUTE_EDGE / 2) },
            muteSide === 'left' ? { left: muteInset } : { right: muteInset },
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

/** What a touch does to the slideshow. */
interface SlideshowBrowse {
  next: () => void
  previous: () => void
  /** A finger is down: the slide does not change by itself until it is up. */
  touchStart: () => void
  touchEnd: () => void
}

interface PhotoBackdropProps {
  settings: ScreensaverSettings
  reduceMotion: boolean
  /** Videos: sound off. */
  muted: boolean
  /** Until when (ms since the epoch) a change of slide is announced to VoiceOver: set by its Next and Previous actions. */
  announceUntil: { current: number }
  /** Reduce Motion has been read, so motion may start (until then it could be on and not known). */
  motionReady: boolean
  /** The overlay reads the swipe actions from here. */
  browse: { current: SlideshowBrowse | null }
  /** There is more than one slide to browse (tells VoiceOver whether to offer Next and Previous). */
  onBrowsable: (browsable: boolean) => void
  /** Whether a photo or video is showing, its caption, and whether it is a video. */
  onState: (hasPhoto: boolean, caption: string | null, isVideo: boolean) => void
}

/**
 * The photo layers and the scrim. Renders nothing while no photo can play (the clock then shows alone on black). Drawn
 * again only for the slideshow itself: not each minute, nor when the Today band changes.
 */
const PhotoBackdrop = memo(function PhotoBackdrop({ settings, reduceMotion, muted, browse, announceUntil, motionReady, onBrowsable, onState }: PhotoBackdropProps) {
  const { colors } = useAppTheme()
  const { entries, arrange } = useScreensaverPlaylist(settings)
  // Read once, when the overlay appears: with shuffle off it resumes where it stopped last time.
  const [startId] = useState(() => slideshowResume.startId(settings.shuffle))
  // With Reduce Motion a video does not move: its first frame stays for the interval like a photo.
  const intervalMs = effectiveIntervalMs(settings.intervalSeconds, reduceMotion)
  const { current, next, reportFailed, reportVideoEnded, showNext, showPrevious, touchStart, touchEnd } = useSlideshow(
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
  }, [has, caption, isVideo, onState])
  // After a VoiceOver Next or Previous: say what is showing now (a video says "Video").
  const currentKind = current?.kind ?? null
  useEffect(() => {
    if (currentId === null || currentKind === null || Date.now() >= announceUntil.current) return
    announceUntil.current = 0
    AccessibilityInfo.announceForAccessibility(slideAnnouncement(currentKind, settings.showCaption ? caption : null))
  }, [currentId])
  const browsable = current !== null && next !== null
  useEffect(() => {
    browse.current = browsable ? { next: showNext, previous: showPrevious, touchStart, touchEnd } : null
    onBrowsable(browsable)
    return () => {
      browse.current = null
    }
  }, [browsable, showNext, showPrevious, touchStart, touchEnd])
  if (!current) return null
  const fadeMs = transitionMs(settings.photoTransition, reduceMotion)
  return (
    <>
      <SlideshowLayers
        current={current}
        next={next}
        fadeMs={fadeMs}
        // No motion until Reduce Motion has been read: it may be on, and a photo must not start moving and then freeze.
        motion={motionReady ? effectivePhotoMotion(settings.photoMotion, reduceMotion) : 'none'}
        motionMs={motionDurationMs(intervalMs, fadeMs)}
        intervalMs={intervalMs}
        onFailed={reportFailed}
        muted={muted}
        playVideos={!reduceMotion}
        onVideoEnded={reportVideoEnded}
      />
      {/* A light scrim over the whole photo; the clock has its own, stronger one (legibility.ts). black is a fixed token. */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.black, opacity: PHOTO_SCRIM_OPACITY }]} pointerEvents="none" />
    </>
  )
})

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
      width: MUTE_SIZE,
      height: MUTE_SIZE,
      borderRadius: MUTE_SIZE / 2,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.overlayDark,
    },
    captionWrap: {
      position: 'absolute',
      left: 0,
      right: 0,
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
