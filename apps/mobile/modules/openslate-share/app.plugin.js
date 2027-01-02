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
 * When iOS offers OpenSlate in the share sheet: for a web address, for text (also a text file), for pictures, for a PDF and
 * for a calendar file. Never the rule that is always true, which App Review rejects.
 *
 * It is a predicate, because the dictionary of iOS has no key for PDFs, only one for files of every kind: OpenSlate would
 * stand in the list for each Word file and each archive, and then refuse it. The first four kinds and the form are what iOS
 * makes of the dictionary in version 2 for a web address, text and pictures. In that version at least one of the things
 * that are shared has to be of these kinds, and not all of them: Pinterest and others add things that OpenSlate passes over.
 * checks/Main.swift tries the rule on a Mac.
 *
 * The number of pictures is higher than what OpenSlate takes at a time (ShareInput.maxPictures). So somebody who chose ten
 * is told that, instead of looking for an OpenSlate that is not there. The same holds for several files.
 */
const KINDS = ['public.plain-text', 'public.rtf', 'public.image', 'public.url', 'com.adobe.pdf', 'com.apple.ical.ics']
const isA = (type) => `ANY $attachment.registeredTypeIdentifiers UTI-CONFORMS-TO "${type}"`
/** One thing was shared (it can have several attachments), and the number of its attachments with `what` fits. */
const attachments = (what, number) => `SUBQUERY(extensionItems, $item, SUBQUERY($item.attachments, $attachment, ${what}).@count ${number}).@count == 1`
const ACTIVATION_RULE = [
  attachments(isA('public.image'), '<= 20'),
  attachments(`${isA('public.url')} AND NOT ${isA('com.apple.active-webpage')} AND NOT ${isA('public.file-url')}`, '<= 1'),
  // The address of a file is an address too, but it says nothing about the kind of the file.
  attachments(
    `SUBQUERY($attachment.registeredTypeIdentifiers, $type, SUBQUERY({${KINDS.map((kind) => `"${kind}"`).join(', ')}}, $kind, $type UTI-CONFORMS-TO $kind).@count > 0 AND NOT $type UTI-CONFORMS-TO "public.file-url").@count > 0`,
    '> 0'
  ),
].join(' AND ')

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
module.exports.ACTIVATION_RULE = ACTIVATION_RULE
module.exports.checkShareTarget = (project, projectName) => checkTarget(project, projectName, extension())
