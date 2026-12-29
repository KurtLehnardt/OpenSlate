/**
 * Config plugin for the App Intents (issue #556, docs/specs/smart-home.md, 4.3). It compiles the Swift files of
 * app-target/ into the MAIN app target of the generated project: iOS finds intents there without an extension, an
 * App Group or a new capability, and an intent there can call the AppDelegate. The module's own pod (ios/) holds
 * what the intents and JavaScript share.
 *
 * Today there is one such file, the test intent. app.config.ts passes `{ testIntent }` from OPENSLATE_TEST_INTENT.
 * Without it this plugin changes nothing.
 *
 * AppIntents.framework exists from iOS 16 on and the app starts on 15.1, so it is linked weakly.
 */
const { copyFileSync } = require('node:fs')
const { join } = require('node:path')
const { IOSConfig, withDangerousMod, withXcodeProject } = require('expo/config-plugins')

const SOURCE_DIR = join(__dirname, 'app-target')
const TEST_INTENT = 'OpenSlateTestIntent.swift'

/** The Xcode project with `files` compiled into the app target and AppIntents linked weakly. */
function addToAppTarget(project, projectName, files) {
  for (const file of files) {
    const filepath = `${projectName}/${file}`
    if (project.hasFile(filepath)) continue
    IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath, groupName: projectName, project })
  }
  const target = IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName })
  project.addFramework('AppIntents.framework', { target: target.uuid, weak: true })
  return project
}

function withCommands(config, { testIntent = false } = {}) {
  const files = testIntent ? [TEST_INTENT] : []
  if (files.length === 0) return config
  config = withDangerousMod(config, [
    'ios',
    (c) => {
      for (const file of files) copyFileSync(join(SOURCE_DIR, file), join(c.modRequest.platformProjectRoot, c.modRequest.projectName, file))
      return c
    },
  ])
  return withXcodeProject(config, (c) => {
    c.modResults = addToAppTarget(c.modResults, c.modRequest.projectName, files)
    return c
  })
}

module.exports = withCommands
module.exports.addToAppTarget = addToAppTarget
