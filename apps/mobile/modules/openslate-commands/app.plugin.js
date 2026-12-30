/**
 * Config plugin for the App Intents (issue #556, docs/specs/smart-home.md, 4.3). It compiles the Swift files of
 * app-target/ into the MAIN app target of the generated project: iOS finds intents there without an extension, an
 * App Group or a new capability, and an intent there can call the AppDelegate. The module's own pod (ios/) holds
 * what the intents and JavaScript share.
 *
 * INTENTS lists the files that every build gets. There is none yet: the first ones come with issue #560. Besides them there
 * is the test intent: app.config.ts passes `{ testIntent }` from OPENSLATE_TEST_INTENT. Without it this plugin takes the
 * file out of an ios folder that an earlier prebuild left with it.
 *
 * AppIntents.framework exists from iOS 16 on and the app starts on 15.1, so it is linked weakly.
 */
const { copyFileSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { IOSConfig, withDangerousMod, withXcodeProject } = require('expo/config-plugins')

const SOURCE_DIR = join(__dirname, 'app-target')
const TEST_INTENT = 'OpenSlateTestIntent.swift'
/** The files of app-target/ that every build gets. */
const INTENTS = []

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

/**
 * The Xcode project without the test intent of an earlier prebuild. The framework goes with it only when no other intent
 * needs it.
 */
function removeTestIntent(project, projectName, intents = INTENTS) {
  const filepath = `${projectName}/${TEST_INTENT}`
  if (!project.hasFile(filepath)) return project
  const target = IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName }).uuid
  project.removeSourceFile(filepath, { target }, project.findPBXGroupKey({ name: projectName }))
  if (intents.length === 0) project.removeFramework('AppIntents.framework', { target })
  return project
}

function withCommands(config, { testIntent = false } = {}) {
  const files = testIntent ? [...INTENTS, TEST_INTENT] : INTENTS
  config = withDangerousMod(config, [
    'ios',
    (c) => {
      const target = (file) => join(c.modRequest.platformProjectRoot, c.modRequest.projectName, file)
      for (const file of files) copyFileSync(join(SOURCE_DIR, file), target(file))
      if (!testIntent) rmSync(target(TEST_INTENT), { force: true })
      return c
    },
  ])
  return withXcodeProject(config, (c) => {
    if (!testIntent) c.modResults = removeTestIntent(c.modResults, c.modRequest.projectName)
    if (files.length > 0) c.modResults = addToAppTarget(c.modResults, c.modRequest.projectName, files)
    return c
  })
}

module.exports = withCommands
module.exports.addToAppTarget = addToAppTarget
module.exports.removeTestIntent = removeTestIntent
