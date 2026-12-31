/**
 * Config plugin for the Home Screen widgets (issue #253, docs/specs/widgets.md, section 3). app.config.ts passes
 * `{ enabled }` from the build flag OPENSLATE_WIDGETS.
 *
 * Without the flag it changes nothing and registers no step, so the generated project is the one without widgets.
 *
 * With the flag it adds
 *   - the target OpenSlateWidgets, a WidgetKit extension with the Swift files of target/, its Info.plist and its
 *     entitlements (the App Group and Data Protection, nothing else);
 *   - the App Group and the key OpenSlateAppGroup to the app, so that both sides find the shared folder;
 *   - the extension to extra.eas.build, so that EAS makes a profile for it.
 * It has no pods, so the Podfile stays as it is.
 *
 * The `xcode` package leaves out some parts of a target without an error (section 3.1). addWidgetTarget adds them, and
 * checkWidgetTarget stops the prebuild when one is missing.
 */
const { mkdirSync, readFileSync, readdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { IOSConfig, withDangerousMod, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require('expo/config-plugins')

const SOURCE_DIR = join(__dirname, 'target')
/** The target, its product and its folder in ios/. The pod of this module has another name: two products with one name would be ambiguous. */
const TARGET = 'OpenSlateWidgets'
/** The first iOS with what the widgets need. The app itself starts on an older one. */
const IOS_VERSION = '17.0'
const GROUP_INFO_KEY = 'OpenSlateAppGroup'
const ENTITLEMENT_GROUPS = 'com.apple.security.application-groups'
const ENTITLEMENT_PROTECTION = 'com.apple.developer.default-data-protection'
const FRAMEWORKS = ['WidgetKit.framework', 'SwiftUI.framework']

const sources = () =>
  readdirSync(SOURCE_DIR)
    .filter((file) => file.endsWith('.swift'))
    .sort()
const unquoted = (value) => String(value).replace(/^"(.*)"$/, '$1')

/** The identifiers that follow from the one of the app. A fork gets its own without a setting. */
function identifiers(config) {
  const app = config.ios && config.ios.bundleIdentifier
  if (!app) throw new Error('widgets: ios.bundleIdentifier is missing in app.config.ts.')
  return { app, extension: `${app}.widgets`, group: `group.${app}` }
}

/** What the extension may do: read the App Group, and show nothing while the device is locked (section 6.1). */
function widgetEntitlements(group) {
  return { [ENTITLEMENT_GROUPS]: [group], [ENTITLEMENT_PROTECTION]: 'NSFileProtectionComplete' }
}

/** Version and build number are plain values, equal to those of the app: App Store Connect wants them equal. */
function widgetInfoPlist(config, group) {
  return {
    CFBundleDevelopmentRegion: '$(DEVELOPMENT_LANGUAGE)',
    CFBundleDisplayName: config.name,
    CFBundleExecutable: '$(EXECUTABLE_NAME)',
    CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)',
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleName: '$(PRODUCT_NAME)',
    CFBundlePackageType: '$(PRODUCT_BUNDLE_PACKAGE_TYPE)',
    CFBundleShortVersionString: IOSConfig.Version.getVersion(config),
    CFBundleVersion: IOSConfig.Version.getBuildNumber(config),
    NSExtension: { NSExtensionPointIdentifier: 'com.apple.widgetkit-extension' },
    [GROUP_INFO_KEY]: group,
  }
}

/** A property list of texts, lists and dictionaries, which is all that the two files above need. */
function plist(value) {
  const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const write = (v, indent) => {
    const inner = `${indent}  `
    if (Array.isArray(v)) return `${indent}<array>\n${v.map((item) => write(item, inner)).join('')}${indent}</array>\n`
    if (typeof v === 'object') {
      const rows = Object.entries(v).map(([key, item]) => `${inner}<key>${escape(key)}</key>\n${write(item, inner)}`)
      return `${indent}<dict>\n${rows.join('')}${indent}</dict>\n`
    }
    return `${indent}<string>${escape(v)}</string>\n`
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
${write(value, '  ')}</plist>
`
}

/** Writes the folder of the extension. Its Info.plist is not named Info.plist: Expo takes ios/<folder>/Info.plist for the app's. */
function writeWidgetFiles(iosRoot, config) {
  const { group } = identifiers(config)
  const folder = join(iosRoot, TARGET)
  mkdirSync(folder, { recursive: true })
  for (const file of sources()) writeFileSync(join(folder, file), readFileSync(join(SOURCE_DIR, file), 'utf8'))
  writeFileSync(join(folder, `${TARGET}-Info.plist`), plist(widgetInfoPlist(config, group)))
  writeFileSync(join(folder, `${TARGET}.entitlements`), plist(widgetEntitlements(group)))
}

/** The entries of a section of the project, without the comments that `xcode` keeps between them. */
const entries = (project, section) =>
  Object.entries(project.hash.project.objects[section] || {}).filter(([key]) => !key.endsWith('_comment'))

/** The identifier of the extension's target, or undefined. */
function findWidgetTarget(project) {
  const found = entries(project, 'PBXNativeTarget').find(([, target]) => unquoted(target.name) === TARGET)
  return found && found[0]
}

const buildConfigurations = (project, targetId) => {
  const list = project.pbxXCConfigurationList()[project.pbxNativeTargetSection()[targetId].buildConfigurationList]
  return list.buildConfigurations.map(({ value }) => project.pbxXCBuildConfigurationSection()[value])
}

/** The Xcode project with the extension, once, however often this runs. */
function addWidgetTarget(project, projectName, bundleIdentifier) {
  const app = IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName }).uuid
  let widget = findWidgetTarget(project)
  if (!widget) {
    // Without these two sections addTargetDependency does nothing, and Xcode would not build the extension before the app.
    for (const section of ['PBXTargetDependency', 'PBXContainerItemProxy']) project.hash.project.objects[section] ??= {}
    widget = project.addTarget(TARGET, 'app_extension', TARGET, bundleIdentifier).uuid
    project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', widget)
    project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', widget)
    for (const framework of FRAMEWORKS) project.addFramework(framework, { target: widget })
  }

  IOSConfig.XcodeUtils.ensureGroupRecursively(project, TARGET)
  for (const file of sources()) {
    const filepath = `${TARGET}/${file}`
    if (!project.hasFile(filepath)) IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath, groupName: TARGET, project, targetUuid: widget })
  }

  const swiftVersion = buildConfigurations(project, app)[0].buildSettings.SWIFT_VERSION || '5.0'
  for (const { buildSettings } of buildConfigurations(project, widget)) {
    Object.assign(buildSettings, {
      APPLICATION_EXTENSION_API_ONLY: 'YES',
      CODE_SIGN_ENTITLEMENTS: `${TARGET}/${TARGET}.entitlements`,
      INFOPLIST_FILE: `"${TARGET}/${TARGET}-Info.plist"`,
      IPHONEOS_DEPLOYMENT_TARGET: IOS_VERSION,
      PRODUCT_BUNDLE_IDENTIFIER: `"${bundleIdentifier}"`,
      SWIFT_VERSION: swiftVersion,
      TARGETED_DEVICE_FAMILY: '"1,2"',
    })
  }
  checkWidgetTarget(project, projectName)
  return project
}

/** Throws when the app would be built without its widgets, which Xcode does not report. */
function checkWidgetTarget(project, projectName) {
  const fail = (what) => {
    throw new Error(`widgets: ${what} in the generated Xcode project (docs/specs/widgets.md, section 3.1).`)
  }
  const objects = project.hash.project.objects
  const targets = entries(project, 'PBXNativeTarget').filter(([, target]) => unquoted(target.name) === TARGET)
  if (targets.length !== 1) fail(`there are ${targets.length} targets ${TARGET}`)
  const [widget, target] = targets[0]
  const app = IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName }).target

  const dependencies = app.dependencies.filter(({ value }) => objects.PBXTargetDependency?.[value]?.target === widget)
  if (dependencies.length !== 1) fail('the app does not depend on the extension')

  // 13 is the folder PlugIns of the app.
  const embeds = app.buildPhases.filter(({ value }) => {
    const phase = objects.PBXCopyFilesBuildPhase?.[value]
    return phase && Number(phase.dstSubfolderSpec) === 13 && phase.files.some((file) => objects.PBXBuildFile[file.value]?.fileRef === target.productReference)
  })
  if (embeds.length !== 1) fail('the app does not copy the extension into PlugIns')

  const compiled = target.buildPhases.flatMap(({ value }) => objects.PBXSourcesBuildPhase[value]?.files ?? [])
  if (compiled.length !== sources().length) fail(`${compiled.length} of ${sources().length} Swift files are compiled into the extension`)
}

/** The extension for EAS, which must know it before there is an ios/ folder (section 3.1, item 5). */
function addEasExtension(config, extension) {
  const extra = config.extra ?? {}
  const eas = extra.eas ?? {}
  const build = eas.build ?? {}
  const experimental = build.experimental ?? {}
  const ios = experimental.ios ?? {}
  const others = (ios.appExtensions ?? []).filter((item) => item.targetName !== extension.targetName)
  return {
    ...config,
    extra: { ...extra, eas: { ...eas, build: { ...build, experimental: { ...experimental, ios: { ...ios, appExtensions: [...others, extension] } } } } },
  }
}

function withWidgets(config, { enabled = false } = {}) {
  if (!enabled) return config
  const { extension, group } = identifiers(config)

  config = addEasExtension(config, { targetName: TARGET, bundleIdentifier: extension, entitlements: widgetEntitlements(group) })
  config = withEntitlementsPlist(config, (c) => {
    c.modResults[ENTITLEMENT_GROUPS] = [group]
    return c
  })
  config = withInfoPlist(config, (c) => {
    c.modResults[GROUP_INFO_KEY] = group
    return c
  })
  config = withDangerousMod(config, [
    'ios',
    (c) => {
      writeWidgetFiles(c.modRequest.platformProjectRoot, c)
      return c
    },
  ])
  return withXcodeProject(config, (c) => {
    c.modResults = addWidgetTarget(c.modResults, c.modRequest.projectName, extension)
    return c
  })
}

module.exports = withWidgets
module.exports.TARGET = TARGET
module.exports.GROUP_INFO_KEY = GROUP_INFO_KEY
module.exports.addWidgetTarget = addWidgetTarget
module.exports.checkWidgetTarget = checkWidgetTarget
module.exports.writeWidgetFiles = writeWidgetFiles
