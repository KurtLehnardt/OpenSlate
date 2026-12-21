import { Component, type ComponentType, type ErrorInfo, type ReactNode, useSyncExternalStore } from 'react'
import { lastMark, markError } from '../lib/startup/trace'
import { hideSplashSafely, startupWatchdog, type StartupWatchdog } from '../lib/startup/watchdog'
import { StartupErrorScreen } from './StartupErrorScreen'

/**
 * Wraps the whole app (index.ts installs it with AppRegistry.setWrapperComponentProvider, before expo-router loads),
 * so it sits above expo-router's root and every route module.
 *
 * - Error boundary for startup: expo-router loads app/_layout.tsx and the other route modules while it renders, so a
 *   module that fails then (a Release build turns a missing native module into "Cannot find native module ...")
 *   throws inside React, not inside index.ts's try. Before the first screen this shows the startup error screen
 *   instead of an empty root under the splash. After the first screen an error is not a startup failure: it is
 *   rethrown, so it behaves as it did without this guard (the app's own ErrorBoundary in app/_layout.tsx catches
 *   the screens).
 * - Shows the watchdog's screens (lib/startup/watchdog.ts) over the app: the startup error screen when startup
 *   stalled, "Updating your data…" during a long migration.
 *
 * Like index.ts it imports no Expo native module, so it works when one failed to register.
 */
export class StartupGuard extends Component<
  { children?: ReactNode; watchdog?: StartupWatchdog; hideSplash?: () => void },
  { failed: boolean; error: unknown; failedAt: string }
> {
  state = { failed: false, error: undefined as unknown, failedAt: '' }

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error, failedAt: lastMark() }
  }

  private watchdog(): StartupWatchdog {
    return this.props.watchdog ?? startupWatchdog
  }

  componentDidCatch(error: unknown, _info: ErrorInfo) {
    if (this.watchdog().state() === 'ready') return
    // Startup failed: the error screen replaces the app, so a later stall must not turn it into the timeout screen.
    this.watchdog().stop()
    markError('render', error)
    ;(this.props.hideSplash ?? hideSplashSafely)()
  }

  render() {
    const watchdog = this.watchdog()
    if (this.state.failed) {
      if (watchdog.state() === 'ready') throw this.state.error
      return <StartupErrorScreen stuckAt={this.state.failedAt} />
    }
    return (
      <>
        {this.props.children}
        <StartupWatchdogOverlay watchdog={watchdog} />
      </>
    )
  }
}

/** Its own component, so a watchdog change re-renders only this and not the app. */
function StartupWatchdogOverlay({ watchdog }: { watchdog: StartupWatchdog }) {
  const state = useSyncExternalStore(watchdog.subscribe, watchdog.state)
  if (state === 'timed-out') return <StartupErrorScreen stuckAt={watchdog.stuckAt()} overlay />
  if (state === 'updating') return <StartupErrorScreen stuckAt={watchdog.stuckAt()} overlay updating />
  return null
}

function PassThrough({ children }: { children?: ReactNode }) {
  return <>{children}</>
}

/**
 * The provider for AppRegistry.setWrapperComponentProvider: StartupGuard for the main surface only. React Native
 * calls it once per surface (LogBox renders its own root in development), and a second guard would draw the
 * watchdog's overlay and an error boundary over that surface too. The first rootTag is the main surface; any other
 * gets its children unwrapped. Without a rootTag, the guard is skipped in __DEV__ and kept in a release build.
 */
export function createGuardProvider(isDev = typeof __DEV__ !== 'undefined' && __DEV__) {
  let mainTag: unknown
  return (params?: { rootTag?: unknown }): ComponentType<{ children?: ReactNode }> => {
    const tag = params?.rootTag
    if (tag == null) return isDev ? PassThrough : StartupGuard
    if (mainTag == null) mainTag = tag
    return tag === mainTag ? StartupGuard : PassThrough
  }
}
