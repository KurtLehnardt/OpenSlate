import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AppState, Dimensions, Keyboard, type AppStateStatus } from 'react-native'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { logError } from '../lib/logger'
import { createIdleStore, type IdleSnapshot, type IdleStore } from '../lib/screensaver/idle'
import { isWithinAllowedHours } from '../lib/screensaver/hours'
import { keyboardFrameVisible } from '../lib/screensaver/keyboard'
import { presentation } from '../lib/screensaver/presented'
import { keepAwakeDecision } from '../lib/screensaver/sleep-state'
import { idleTimeoutMs, type ScreensaverSettings } from '../lib/screensaver/settings'

/** The expo-keep-awake tag: ours only, so other users of the module are not switched off by us. Only this hook uses it. */
const KEEP_AWAKE_TAG = 'openslate-screensaver'

export interface UseIdle extends IdleSnapshot {
  /** Any touch on the app: attach to the root view's onTouchStartCapture. Never above the overlay: a touch dismisses it. */
  onTouch: () => void
  /** Take the overlay down (the same as a touch: the countdown restarts). */
  dismiss: () => void
  /** Show the overlay now, whether or not the screensaver is on (the settings Preview). */
  preview: () => void
}

/**
 * React binding for the idle store (lib/screensaver/idle.ts): the app lifecycle
 * (AppState background / active) and the coarse tick come in here, and the
 * store decides. Touches only update a timestamp in the store, so a touch
 * never re-renders anything unless the overlay appears or goes.
 *
 * The store is created once; the current settings and zone are read through a
 * ref on every event, so a settings change applies on the next tick with no
 * restart and without losing the countdown.
 *
 * `sleeping` is display sleep mode (#174): while its dark overlay is up the
 * screen is NOT held on, so iOS Auto-Lock can turn it off. `keepScreenOn` is
 * the device's "Keep the screen on" switch (#180).
 */
export function useIdle(settings: ScreensaverSettings, tz: string, sleeping = false, keepScreenOn = false): UseIdle {
  const configRef = useRef({ settings, tz })
  configRef.current = { settings, tz }

  const [store] = useState<IdleStore>(() =>
    createIdleStore({
      now: Date.now,
      getConfig: (at) => ({
        timeoutMs: idleTimeoutMs(configRef.current.settings),
        allowed: isWithinAllowedHours(configRef.current.settings, at, configRef.current.tz),
        // A sheet, a Modal or a modal route is up: no idle, no keep-awake (lib/screensaver/presented.ts).
        blocked: presentation.isBlocked(),
      }),
    })
  )

  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)

  // The tick runs only while the screensaver is on: with it off nothing can go idle.
  const timeoutMs = idleTimeoutMs(settings)
  const running = timeoutMs !== null
  useEffect(() => {
    if (running) store.start()
    else store.stop()
    // Apply a changed setting now (off: take a showing overlay down; new timeout: re-evaluate).
    store.dispatch('tick')
    return () => store.stop()
  }, [store, running, timeoutMs, settings.hoursMode, settings.fromHour, settings.toHour, tz])

  const [inBackground, setInBackground] = useState(() => AppState.currentState === 'background')
  useEffect(() => {
    const apply = (state: AppStateStatus) => {
      if (state === 'active') store.dispatch('foreground')
      else if (state === 'background') store.dispatch('background')
      // 'inactive' (Control Center, app switcher, an incoming call) is neither.
      else return
      setInBackground(state === 'background')
    }
    const sub = AppState.addEventListener('change', apply)
    // The app can have come to the foreground between the first render and this effect.
    apply(AppState.currentState)
    return () => sub.remove()
  }, [store])

  // A presentation coming or going changes the answer now, not at the next tick.
  useEffect(() => presentation.subscribe(() => store.dispatch('tick')), [store])

  // Typing is activity, and nothing goes idle while the keyboard is up.
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => store.dispatch('keyboardShow'))
    const hide = Keyboard.addListener('keyboardDidHide', () => store.dispatch('keyboardHide'))
    // A floating or split keyboard moves and resizes without Did Show / Did Hide, but it sends this.
    // (A hardware keyboard sends nothing: see lib/screensaver/keyboard.ts.)
    const frame = Keyboard.addListener('keyboardWillChangeFrame', (e) =>
      store.dispatch(keyboardFrameVisible(e.endCoordinates, Dimensions.get('screen').height) ? 'keyboardShow' : 'keyboardHide')
    )
    return () => {
      show.remove()
      hide.remove()
      frame.remove()
    }
  }, [store])

  // The screensaver holds the screen while the store says so: enabled, app in the foreground and nothing presented
  // (a presented sheet means normal Auto-Lock; the allowed hours decide only the overlay). "Keep the screen on"
  // holds it under a sheet too. One decision and one effect for both (lib/screensaver/sleep-state.ts).
  const keepAwake = keepAwakeDecision({ idleKeepAwake: snapshot.keepAwake, keepScreenOn, inBackground, asleep: sleeping })
  useEffect(() => {
    if (!keepAwake) return
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch((err) => logError('screensaver', err, { op: 'keep-awake-on' }))
    return () => {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch((err) => logError('screensaver', err, { op: 'keep-awake-off' }))
    }
  }, [keepAwake])

  const onTouch = useCallback(() => store.dispatch('touch'), [store])
  const dismiss = useCallback(() => store.dispatch('dismiss'), [store])
  const preview = useCallback(() => store.dispatch('preview'), [store])

  return useMemo(() => ({ ...snapshot, onTouch, dismiss, preview }), [snapshot, onTouch, dismiss, preview])
}
