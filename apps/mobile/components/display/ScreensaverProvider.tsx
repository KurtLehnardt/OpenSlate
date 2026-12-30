import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSegments } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useIdle } from '../../hooks/useIdle'
import { useKeepScreenOn } from '../../hooks/useKeepScreenOn'
import { useReturnHome } from '../../hooks/useReturnHome'
import { useScreensaverSettings } from '../../hooks/useScreensaverSettings'
import { useSleepMode } from '../../hooks/useSleepMode'
import { useSleepOverlay } from '../../hooks/useSleepOverlay'
import { useTodaySettings } from '../../hooks/useTodaySettings'
import { overlayWiring } from '../../lib/screensaver/overlay'
import { isModalRoute, presentation } from '../../lib/screensaver/presented'
import { sleepControl } from '../../lib/screensaver/sleep-control'
import { bandChoice } from '../../lib/screensaver/today-band'
import { deviceTimeZone } from '../../lib/wallclock'
import { Screensaver } from './Screensaver'
import { SleepOverlay } from './SleepOverlay'
import { useTimeFormat } from '../../hooks/useTimeFormat'

interface ScreensaverControls {
  /** Show the overlay now, even when the screensaver is off (the settings Preview). */
  preview: () => void
}

const ScreensaverContext = createContext<ScreensaverControls>({ preview: () => {} })

export function useScreensaver(): ScreensaverControls {
  return useContext(ScreensaverContext)
}

/**
 * Wraps the whole app (app/_layout.tsx). The root view listens for touches in
 * the CAPTURE phase (onTouchStartCapture), so every touch on every screen
 * restarts the idle countdown without any screen knowing about it, and the
 * overlay is drawn over everything below.
 *
 * The two overlays are SIBLINGS of that view, never children of it. An RN
 * Modal is its own native window, but React Native dispatches a touch along
 * the component parents, so a listener above a Modal in the tree does hear the
 * touches inside it, and a capture listener hears them first. A touch counts
 * as dismissing the screensaver, so with the overlay inside the view it was
 * gone as soon as a finger went down: no swipe and no mute tap (#541). Keep
 * every touch listener that ends an overlay out of the overlays' ancestors.
 * The app's other Modals (sheets) are under the view and it hears their
 * touches too, which is right: they are activity.
 *
 * The overlay cannot be presented over another Modal. So while anything is
 * presented (every Modal calls usePresented, and a modal route is detected
 * from the route segments) the idle machine is blocked: no idle, no
 * keep-awake from the screensaver (lib/screensaver/presented.ts; "Keep the
 * screen on", #180, holds it regardless). Each overlay dismisses itself from
 * its own touch handlers.
 */
export function ScreensaverProvider({ children }: { children: ReactNode }) {
  const { household } = useHousehold()
  const { settings } = useScreensaverSettings()
  const { preference: timeFormat } = useTimeFormat()
  const { band } = useTodaySettings(household !== null)
  const tz = household?.timezone ?? deviceTimeZone()
  const sleep = useSleepMode(tz)
  const { on: keepScreenOn } = useKeepScreenOn()
  // Keep-awake follows the schedule alone; the overlay is presented only when nothing else is (useSleepOverlay).
  const idle = useIdle(settings, tz, sleep.scheduleAsleep, keepScreenOn)
  const sleepOverlay = useSleepOverlay(sleep.wantsOverlay)
  const sleepPresented = sleepOverlay.visible
  // The gate's dismiss handler reads this: something else asking to present while the dark screen is up makes it
  // step aside without a wake.
  const sleepPresentedRef = useRef(false)
  sleepPresentedRef.current = sleepPresented
  const { wake } = sleep
  const { yieldToOthers } = sleepOverlay
  // Notification taps (app/_layout.tsx) start a temporary wake, so opening the app at night does not go dark again at once.
  useEffect(() => {
    sleepControl.setWakeHandler(wake)
    return () => sleepControl.setWakeHandler(null)
  }, [wake])
  const controls = useMemo(() => ({ preview: idle.preview }), [idle.preview])
  const wiring = overlayWiring(idle)

  // A modal route (event, task, new recipe) on top blocks the screensaver like any Modal does.
  const segments = useSegments() as string[]
  const onModalRoute = isModalRoute(segments)
  useEffect(() => {
    presentation.setRouteModal(onModalRoute)
  }, [onModalRoute])

  // Tell the presentation gate where the overlay is, and how to take it down when something needs the screen.
  useEffect(() => {
    presentation.setDismissHandler(() => (sleepPresentedRef.current ? yieldToOthers() : idle.dismiss()))
    return () => presentation.setDismissHandler(null)
  }, [idle.dismiss, yieldToOthers])
  const overlayUp = wiring.mounted || sleepPresented
  useEffect(() => {
    if (overlayUp) presentation.overlayShown()
    else presentation.overlayHidden()
  }, [overlayUp])

  // After five minutes under either overlay the app goes back to Today, where that is on.
  const touchedApp = useReturnHome({ covered: wiring.mounted || sleepOverlay.covering, sleeping: sleepOverlay.covering, ready: household !== null })

  return (
    <ScreensaverContext.Provider value={controls}>
      <View
        style={styles.root}
        {...touchCapture(() => {
          idle.onTouch()
          sleep.onTouch()
          touchedApp()
        })}
      >
        {children}
      </View>
      {/* Outside the listening view (see above). A Modal takes no room in the layout, and a hidden one renders nothing. */}
      <Screensaver visible={wiring.mounted} tz={tz} timeFormat={timeFormat} settings={settings} today={bandChoice(settings.today, band)} onDismiss={idle.dismiss} onDismissed={presentation.overlayDismissed} />
      <SleepOverlay visible={sleepPresented} tz={tz} timeFormat={timeFormat} settings={sleep.settings} onWake={wake} onDismissed={presentation.overlayDismissed} />
    </ScreensaverContext.Provider>
  )
}

/**
 * React Native supports onTouchStartCapture on every View (BaseViewConfig, and
 * ViewPropTypes.js types it), but @types/react-native leaves it out. Spread as
 * props so the typecheck does not need a cast on the View itself.
 */
function touchCapture(onTouch: () => void): object {
  return { onTouchStartCapture: onTouch }
}

const styles = StyleSheet.create({
  root: { flex: 1 },
})
