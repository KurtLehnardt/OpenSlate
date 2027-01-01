/**
 * Config plugin for the Home Screen widgets (issue #253, docs/specs/widgets.md, section 3). app.config.ts passes
 * `{ enabled }` from the build flag OPENSLATE_WIDGETS.
 *
 * Without the flag it changes nothing and registers no step, so the generated project is the one without widgets.
 *
 * With the flag it adds the target OpenSlateWidgets, a WidgetKit extension with the Swift files of target/, which may
 * read the App Group and is under Data Protection, and nothing else. ../extension-target.js says what that changes, and
 * stops the prebuild when a part is missing.
 */
const { readdirSync } = require('node:fs')
const { join } = require('node:path')
const { checkTarget, withAppExtension } = require('../extension-target')

const SOURCE_DIR = join(__dirname, 'target')
/** The target, its product and its folder in ios/. The pod of this module has another name: two products with one name would be ambiguous. */
const TARGET = 'OpenSlateWidgets'
const GROUP_INFO_KEY = 'OpenSlateAppGroup'

const extension = () => ({
  label: 'widgets',
  spec: 'docs/specs/widgets.md, section 3.1',
  target: TARGET,
  suffix: 'widgets',
  sources: readdirSync(SOURCE_DIR)
    .filter((file) => file.endsWith('.swift'))
    .sort()
    .map((file) => join(SOURCE_DIR, file)),
  frameworks: ['WidgetKit.framework', 'SwiftUI.framework'],
  // The first iOS with what the widgets need. The app itself starts on an older one.
  iosVersion: '17.0',
  groupKey: GROUP_INFO_KEY,
  // Shows nothing while the device is locked (section 6.1).
  entitlements: { 'com.apple.developer.default-data-protection': 'NSFileProtectionComplete' },
  extensionPoint: { NSExtensionPointIdentifier: 'com.apple.widgetkit-extension' },
})

const withWidgets = (config, { enabled = false } = {}) => (enabled ? withAppExtension(config, extension()) : config)

module.exports = withWidgets
module.exports.checkWidgetTarget = (project, projectName) => checkTarget(project, projectName, extension())
