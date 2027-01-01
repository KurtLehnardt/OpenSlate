/**
 * Config plugin for the Share extension (issue #152, docs/specs/share-extension.md). app.config.ts passes `{ enabled }`
 * from the build flag OPENSLATE_SHARE.
 *
 * Without the flag it changes nothing and registers no step, so the generated project is the one without the extension.
 *
 * With the flag it adds the target OpenSlateShare, a Share extension with the Swift files of target/ and the one file that
 * it has in common with the app (ios/SharedItems.swift). It may read and write the App Group, and nothing else.
 * ../extension-target.js says what that changes, and stops the prebuild when a part is missing.
 */
const { readdirSync } = require('node:fs')
const { join } = require('node:path')
const { checkTarget, withAppExtension } = require('../extension-target')

const SOURCE_DIR = join(__dirname, 'target')
/** The target, its product and its folder in ios/. The pod of this module has another name: two products with one name would be ambiguous. */
const TARGET = 'OpenSlateShare'
/** Not the key of the widgets. Each of the two asks for its own, and so knows whether this build has it. */
const GROUP_INFO_KEY = 'OpenSlateShareGroup'

/**
 * When iOS offers OpenSlate in the share sheet: for a web address, for text and for pictures. Never TRUEPREDICATE, which
 * App Review rejects.
 *
 * Version 2: at least one of the things that are shared has to be of these kinds (version 1: all of them). Pinterest and
 * others add things that OpenSlate passes over.
 * The number of pictures is higher than what OpenSlate takes at a time (ShareInput.maxPictures). So somebody who chose ten
 * is told that, instead of looking for an OpenSlate that is not there.
 */
const ACTIVATION_RULE = {
  NSExtensionActivationDictionaryVersion: 2,
  NSExtensionActivationSupportsWebURLWithMaxCount: 1,
  NSExtensionActivationSupportsText: true,
  NSExtensionActivationSupportsImageWithMaxCount: 20,
}

const extension = () => ({
  label: 'share extension',
  spec: 'docs/specs/share-extension.md, section 5',
  target: TARGET,
  suffix: 'share',
  sources: [
    ...readdirSync(SOURCE_DIR)
      .filter((file) => file.endsWith('.swift'))
      .sort()
      .map((file) => join(SOURCE_DIR, file)),
    join(__dirname, 'ios', 'SharedItems.swift'),
  ],
  groupKey: GROUP_INFO_KEY,
  extensionPoint: {
    NSExtensionPointIdentifier: 'com.apple.share-services',
    NSExtensionPrincipalClass: '$(PRODUCT_MODULE_NAME).ShareViewController',
    NSExtensionAttributes: { NSExtensionActivationRule: ACTIVATION_RULE },
  },
})

const withShare = (config, { enabled = false } = {}) => (enabled ? withAppExtension(config, extension()) : config)

module.exports = withShare
module.exports.checkShareTarget = (project, projectName) => checkTarget(project, projectName, extension())
