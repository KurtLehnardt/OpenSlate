// App entry. Starts the startup trace and watchdog before anything else loads,
// then hands over to expo-router.
//
// Everything imported here is plain JS or React Native core: no Expo native
// module. If one of those fails to load (a Release build turns a native
// module error into "Cannot find native module ..." while the bundle is
// evaluated), the app shows the startup error screen instead of staying on
// the splash screen forever. See lib/startup/.
import { createElement } from 'react'
import { AppRegistry } from 'react-native'
import { StartupErrorScreen } from './components/StartupErrorScreen'
import { traceGlobalErrors } from './lib/startup/global-errors'
import { lastMark, mark, markError } from './lib/startup/trace'
import { installTraceFileWriter } from './lib/startup/trace-file'
import { hideSplashSafely, startupWatchdog } from './lib/startup/watchdog'

installTraceFileWriter()
mark('bundle-start')
traceGlobalErrors()
startupWatchdog.start()

try {
  // A require, not an import: imports are hoisted above the setup above, and
  // an import cannot be caught.
  require('expo-router/entry')
  mark('router-entry-loaded')
} catch (err) {
  markError('router-entry', err)
  const stuckAt = lastMark()
  hideSplashSafely()
  // expo-router registers the root component as 'main'; it never got that far.
  AppRegistry.registerComponent('main', () => function StartupFailed() {
    return createElement(StartupErrorScreen, { stuckAt })
  })
}
