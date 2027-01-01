/**
 * What the config plugins of the two app extensions have in common: the Home Screen widgets (openslate-widgets, issue
 * #253) and the Share extension (openslate-share, issue #152). docs/specs/widgets.md, section 3, has the reasons.
 *
 * withAppExtension adds
 *   - a target with the given Swift files, its Info.plist and its entitlements;
 *   - the App Group to the app, once, and one key of the extension's own with its name to both Info.plist files. The key
 *     is how each side finds the shared folder, and how the app knows that this build has this extension;
 *   - the extension to extra.eas.build, so that EAS makes a profile for it.
 * An extension has no pods, so the Podfile stays as it is. Each one works alone and beside the other.
 *
 * The `xcode` package leaves out some parts of a target without an error. addTarget adds them, and checkTarget stops the
 * prebuild when one is missing.
 *
 * @typedef {object} Extension
 * @property {string} label In error messages.
 * @property {string} spec Where the extension is described, in error messages.
 * @property {string} target The target, its product and its folder in ios/.
 * @property {string} suffix Its bundle identifier is that of the app, a dot and this.
 * @property {string[]} sources The Swift files, by their full paths.
 * @property {string[]} [frameworks] Linked by name. Only for what Swift does not link by itself from an import. Two
 *   extensions cannot name the same one: `xcode` adds a framework to the first target only and says nothing.
 * @property {string} [iosVersion] The first iOS it runs on. Default: that of the app.
 * @property {string} groupKey The key in both Info.plist files.
 * @property {Record<string, string>} [entitlements] Beside the App Group.
 * @property {object} extensionPoint NSExtension of its Info.plist.
 */
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { basename, join } = require('node:path')
const { IOSConfig, withDangerousMod, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require('expo/config-plugins')

const ENTITLEMENT_GROUPS = 'com.apple.security.application-groups'

const unquoted = (value) => String(value).replace(/^"(.*)"$/, '$1')

/** The identifiers that follow from the one of the app. A fork gets its own without a setting. */
function identifiers(config, { label, suffix }) {
  const app = config.ios && config.ios.bundleIdentifier
  if (!app) throw new Error(`${label}: ios.bundleIdentifier is missing in app.config.ts.`)
  return { app, extension: `${app}.${suffix}`, group: `group.${app}` }
}

const entitlementsOf = (ext, group) => ({ [ENTITLEMENT_GROUPS]: [group], ...ext.entitlements })

/** Version and build number are plain values, equal to those of the app: App Store Connect wants them equal. */
function infoPlistOf(config, ext, group) {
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
    NSExtension: ext.extensionPoint,
    [ext.groupKey]: group,
  }
}

/** A property list of texts, whole numbers, booleans, lists and dictionaries, which is all that the two files above need. */
function plist(value) {
  const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const write = (v, indent) => {
    const inner = `${indent}  `
    if (Array.isArray(v)) return `${indent}<array>\n${v.map((item) => write(item, inner)).join('')}${indent}</array>\n`
    if (typeof v === 'object') {
      const rows = Object.entries(v).map(([key, item]) => `${inner}<key>${escape(key)}</key>\n${write(item, inner)}`)
      return `${indent}<dict>\n${rows.join('')}${indent}</dict>\n`
    }
    if (typeof v === 'boolean') return `${indent}<${v}/>\n`
    if (Number.isInteger(v)) return `${indent}<integer>${v}</integer>\n`
    return `${indent}<string>${escape(v)}</string>\n`
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
${write(value, '  ')}</plist>
`
}

/** Writes the folder of the extension. Its Info.plist is not named Info.plist: Expo takes ios/<folder>/Info.plist for the app's. */
function writeFiles(iosRoot, config, ext) {
  const { group } = identifiers(config, ext)
  const folder = join(iosRoot, ext.target)
  mkdirSync(folder, { recursive: true })
  for (const file of ext.sources) writeFileSync(join(folder, basename(file)), readFileSync(file, 'utf8'))
  writeFileSync(join(folder, `${ext.target}-Info.plist`), plist(infoPlistOf(config, ext, group)))
  writeFileSync(join(folder, `${ext.target}.entitlements`), plist(entitlementsOf(ext, group)))
}

/** The entries of a section of the project, without the comments that `xcode` keeps between them. */
const entries = (project, section) =>
  Object.entries(project.hash.project.objects[section] || {}).filter(([key]) => !key.endsWith('_comment'))

/** The identifier of the extension's target, or undefined. */
function findTarget(project, name) {
  const found = entries(project, 'PBXNativeTarget').find(([, target]) => unquoted(target.name) === name)
  return found && found[0]
}

const buildConfigurations = (project, targetId) => {
  const list = project.pbxXCConfigurationList()[project.pbxNativeTargetSection()[targetId].buildConfigurationList]
  return list.buildConfigurations.map(({ value }) => project.pbxXCBuildConfigurationSection()[value])
}

/** `xcode` makes a copy phase for each extension, and puts the product of every one into the first. The others stay empty. */
function removeEmptyCopyPhases(project, appId) {
  const phases = project.hash.project.objects.PBXCopyFilesBuildPhase || {}
  const empty = new Set(entries(project, 'PBXCopyFilesBuildPhase').filter(([, phase]) => phase.files.length === 0).map(([id]) => id))
  const app = project.pbxNativeTargetSection()[appId]
  app.buildPhases = app.buildPhases.filter(({ value }) => !empty.has(value))
  for (const id of empty) {
    delete phases[id]
    delete phases[`${id}_comment`]
  }
}

/** The Xcode project with the extension, once, however often this runs. */
function addTarget(project, projectName, bundleIdentifier, ext) {
  const app = IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName }).uuid
  let target = findTarget(project, ext.target)
  if (!target) {
    // Without these two sections addTargetDependency does nothing, and Xcode would not build the extension before the app.
    for (const section of ['PBXTargetDependency', 'PBXContainerItemProxy']) project.hash.project.objects[section] ??= {}
    target = project.addTarget(ext.target, 'app_extension', ext.target, bundleIdentifier).uuid
    removeEmptyCopyPhases(project, app)
    project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', target)
    project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target)
    for (const framework of ext.frameworks ?? []) project.addFramework(framework, { target })
  }

  IOSConfig.XcodeUtils.ensureGroupRecursively(project, ext.target)
  for (const file of ext.sources) {
    const filepath = `${ext.target}/${basename(file)}`
    if (!project.hasFile(filepath)) IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath, groupName: ext.target, project, targetUuid: target })
  }

  const ofApp = buildConfigurations(project, app)[0].buildSettings
  for (const { buildSettings } of buildConfigurations(project, target)) {
    Object.assign(buildSettings, {
      APPLICATION_EXTENSION_API_ONLY: 'YES',
      CODE_SIGN_ENTITLEMENTS: `${ext.target}/${ext.target}.entitlements`,
      INFOPLIST_FILE: `"${ext.target}/${ext.target}-Info.plist"`,
      IPHONEOS_DEPLOYMENT_TARGET: ext.iosVersion ?? ofApp.IPHONEOS_DEPLOYMENT_TARGET,
      PRODUCT_BUNDLE_IDENTIFIER: `"${bundleIdentifier}"`,
      SWIFT_VERSION: ofApp.SWIFT_VERSION || '5.0',
      TARGETED_DEVICE_FAMILY: '"1,2"',
    })
  }
  checkTarget(project, projectName, ext)
  return project
}

/** Throws when the app would be built without its extension, which Xcode does not report. */
function checkTarget(project, projectName, ext) {
  const fail = (what) => {
    throw new Error(`${ext.label}: ${what} in the generated Xcode project (${ext.spec}).`)
  }
  const objects = project.hash.project.objects
  const targets = entries(project, 'PBXNativeTarget').filter(([, target]) => unquoted(target.name) === ext.target)
  if (targets.length !== 1) fail(`there are ${targets.length} targets ${ext.target}`)
  const [id, target] = targets[0]
  const app = IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName }).target

  const dependencies = app.dependencies.filter(({ value }) => objects.PBXTargetDependency?.[value]?.target === id)
  if (dependencies.length !== 1) fail('the app does not depend on the extension')

  // 13 is the folder PlugIns of the app.
  const embeds = app.buildPhases.filter(({ value }) => {
    const phase = objects.PBXCopyFilesBuildPhase?.[value]
    return phase && Number(phase.dstSubfolderSpec) === 13 && phase.files.some((file) => objects.PBXBuildFile[file.value]?.fileRef === target.productReference)
  })
  if (embeds.length !== 1) fail('the app does not copy the extension into PlugIns')

  const compiled = target.buildPhases.flatMap(({ value }) => objects.PBXSourcesBuildPhase[value]?.files ?? [])
  if (compiled.length !== ext.sources.length) fail(`${compiled.length} of ${ext.sources.length} Swift files are compiled into the extension`)
}

/** The extension for EAS, which must know it before there is an ios/ folder (docs/specs/widgets.md, section 3.1, item 5). */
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

/**
 * The config with the extension.
 * @param {any} config
 * @param {Extension} ext
 */
function withAppExtension(config, ext) {
  const { extension, group } = identifiers(config, ext)

  config = addEasExtension(config, { targetName: ext.target, bundleIdentifier: extension, entitlements: entitlementsOf(ext, group) })
  config = withEntitlementsPlist(config, (c) => {
    // The same group for every extension, so the second one finds it there.
    c.modResults[ENTITLEMENT_GROUPS] = [...new Set([...(c.modResults[ENTITLEMENT_GROUPS] ?? []), group])]
    return c
  })
  config = withInfoPlist(config, (c) => {
    c.modResults[ext.groupKey] = group
    return c
  })
  config = withDangerousMod(config, [
    'ios',
    (c) => {
      writeFiles(c.modRequest.platformProjectRoot, c, ext)
      return c
    },
  ])
  return withXcodeProject(config, (c) => {
    c.modResults = addTarget(c.modResults, c.modRequest.projectName, extension, ext)
    return c
  })
}

module.exports = { withAppExtension, checkTarget }
