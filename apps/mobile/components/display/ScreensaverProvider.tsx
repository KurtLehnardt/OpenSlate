import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useIdle } from '../../hooks/useIdle'
import { useScreensaverSettings } from '../../hooks/useScreensaverSettings'
import { overlayWiring } from '../../lib/screensaver/overlay'
import { deviceTimeZone } from '../../lib/wallclock'
import { Screensaver } from './Screensaver'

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
 * Limit: a React Native Modal is its own native window, so touches inside one
 * (the PIN prompt, a bottom sheet) may not reach this view. A PIN prompt is
 * short (it times out after a minute) and shorter than any idle timeout the
 * settings offer, so it cannot start the screensaver in practice. The
 * screensaver overlay is itself such a Modal and dismisses itself.
 */
export function ScreensaverProvider({ children }: { children: ReactNode }) {
  const { household } = useHousehold()
  const { settings } = useScreensaverSettings()
  const tz = household?.timezone ?? deviceTimeZone()
  const idle = useIdle(settings, tz)
  const controls = useMemo(() => ({ preview: idle.preview }), [idle.preview])

  return (
    <ScreensaverContext.Provider value={controls}>
      <View style={styles.root} {...touchCapture(idle.onTouch)}>
        {children}
        {overlayWiring(idle).mounted && <Screensaver tz={tz} onDismiss={idle.dismiss} />}
      </View>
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
