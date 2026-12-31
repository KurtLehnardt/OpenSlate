// App entry. Starts the startup trace and watchdog and installs the startup
// guard before anything else loads, then hands over to expo-router.
//
// Everything imported here is plain JS or React Native core: no Expo native
// module (lib/startup/native-startup.test.ts checks this). So when an Expo
// native module failed to register (a Release build turns that into "Cannot
// find native module ..."), this file still runs and the app shows the startup
// error screen instead of staying on the splash screen forever:
// - a failure while expo-router's own modules load is caught below;
// - a failure in a route module (app/_layout.tsx and everything it imports),
//   which expo-router loads while it renders, is caught by StartupGuard;
// - a stall with no error is caught by the watchdog, which StartupGuard shows.
// See lib/startup/.
import { AppRegistry } from 'react-native'
import { createGuardProvider } from './components/StartupGuard'
import { traceGlobalErrors } from './lib/startup/global-errors'
import { mark, markError } from './lib/startup/trace'
import { installTraceFileWriter } from './lib/startup/trace-file'
import { startupWatchdog } from './lib/startup/watchdog'
import { startCommands } from './modules/openslate-commands'
import { writeWidgetTestFile } from './modules/openslate-widgets'

installTraceFileWriter()
mark('bundle-start')
traceGlobalErrors()
startupWatchdog.start()
// Commands from Siri and Shortcuts, outside of React: iOS can start the app in the background for one, without a screen.
startCommands()

// Wraps whatever root component is registered (expo-router's, or the one below), so StartupGuard is an error
// boundary above expo-router and every route (the main surface only, not LogBox's).
AppRegistry.setWrapperComponentProvider(createGuardProvider())

try {
  // A require, not an import: imports are hoisted above the setup above, and
  // an import cannot be caught.
  require('expo-router/entry')
  mark('router-entry-loaded')
} catch (err) {
  markError('router-entry', err)
  // expo-router registers the root component as 'main'; it never got that far. This root throws the error again
  // while rendering, so StartupGuard shows the startup error screen and hides the splash, as for any other failure.
  AppRegistry.registerComponent('main', () => function StartupFailed(): never {
    throw err
  })
}

try {
  // What runs those commands. It needs the database, an Expo native module, so it is required here, inside a try: a
  // failure leaves the commands in their queue and the app as it is. Commands arrive only after this file has run.
  const { startCommandRuntime } = require('./components/commands/commandRuntime') as typeof import('./components/commands/commandRuntime')
  startCommandRuntime()
} catch (err) {
  markError('commands', err)
}

// Tells the test widget that the app was started. Only a build with widgets does anything here, and it never throws or rejects.
void writeWidgetTestFile()
