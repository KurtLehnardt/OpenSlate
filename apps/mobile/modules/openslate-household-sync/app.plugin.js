/**
 * Config plugin for household sync (docs/specs/household-sync.md, sections 5,
 * 6 and 6.1). Referenced from app.config.ts, which passes
 * `{ enabled, container }` from the build flags OPENSLATE_ICLOUD_SYNC and
 * OPENSLATE_ICLOUD_CONTAINER.
 *
 * Without the flag it changes nothing: the generated project claims no iCloud
 * entitlement, and the module answers `notConfigured` to every call.
 *
 * With the flag it adds exactly:
 *   - entitlements: the one container, CloudKit as the only iCloud service, and
 *     the container environment pinned to Production (so development-signed and
 *     TestFlight builds share one household);
 *   - Info.plist: CKSharingSupported, and OpenSlateICloudContainer, which tells
 *     the module which container to use;
 *   - AppDelegate.swift: application(_:userDidAcceptCloudKitShareWith:), which
 *     only hands a tapped invitation to the module's pending slot.
 * Nothing else: no CloudDocuments, no key-value store, no background mode, no
 * change to aps-environment.
 *
 * The entitlements are written only here, in a withEntitlementsPlist step,
 * never through a static `ios.entitlements` in app.config.ts. Prebuild applies
 * the expo-document-picker plugin automatically, and its entitlements step
 * always deletes com.apple.developer.icloud-container-environment. Plugins that
 * prebuild adds by itself are applied after the app's own, so their mods run
 * first, and this step runs after the picker's and the key survives. The
 * introspected config test (lib/no-cloud-code.test.ts, rule 6) checks the
 * final entitlements, so a change of order cannot drop the key silently.
 *
 * The hook works only while the app has no scene life cycle: with a scene
 * manifest, iOS calls windowScene(_:userDidAcceptCloudKitShareWith:) on a scene
 * delegate instead and a tapped invitation would be dropped without a sound
 * (Apple TN3187; spec section 5). So the plugin fails the prebuild when the
 * real Info.plist has UIApplicationSceneManifest or the AppDelegate configures
 * scenes, and the scene path has to be added before that build can ship.
 *
 * This file names the native module's Swift module only in the Swift source it
 * writes into AppDelegate.swift; it never loads the native module.
 */
const { withAppDelegate, withEntitlementsPlist, withInfoPlist } = require('expo/config-plugins')

const DEFAULT_CONTAINER = 'iCloud.com.openslate.app'
const DEFAULT_BUNDLE_ID = 'com.openslate.app'
const CONTAINER_INFO_KEY = 'OpenSlateICloudContainer'

const ENTITLEMENT_CONTAINERS = 'com.apple.developer.icloud-container-identifiers'
const ENTITLEMENT_SERVICES = 'com.apple.developer.icloud-services'
const ENTITLEMENT_ENVIRONMENT = 'com.apple.developer.icloud-container-environment'

const HOOK_BEGIN = '// @generated begin openslate-household-sync'
const HOOK_END = '// @generated end openslate-household-sync'
const HOOK_METHOD = 'userDidAcceptCloudKitShareWith'

const HOOK = `
  ${HOOK_BEGIN} (modules/openslate-household-sync/app.plugin.js)
  // A tapped household invitation (a CloudKit share link). iOS calls this when
  // the link opens the app, also on a cold start before JavaScript runs. The
  // invitation is only held for the module: nothing accepts it until the person
  // confirms in the app (docs/specs/household-sync.md, section 5).
  @objc(application:userDidAcceptCloudKitShareWithMetadata:)
  public func application(
    _ application: UIApplication,
    ${HOOK_METHOD} cloudKitShareMetadata: CKShare.Metadata
  ) {
    HouseholdSyncInvitations.hold(cloudKitShareMetadata)
  }
  ${HOOK_END}
`

/** The container for this build: the fork's own, or the default one, which only the default bundle id may use. */
function resolveContainer(config, props) {
  const container = props.container || DEFAULT_CONTAINER
  if (!/^iCloud\.[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(container)) {
    throw new Error(`household sync: OPENSLATE_ICLOUD_CONTAINER must look like iCloud.com.example.app, got "${container}".`)
  }
  const bundleId = config.ios && config.ios.bundleIdentifier
  if (container === DEFAULT_CONTAINER && bundleId !== DEFAULT_BUNDLE_ID) {
    throw new Error(
      `household sync: the container ${DEFAULT_CONTAINER} belongs to ${DEFAULT_BUNDLE_ID}. ` +
        `A build with bundle id ${bundleId} needs its own container in OPENSLATE_ICLOUD_CONTAINER.`
    )
  }
  return container
}

/** The entitlements with exactly the household sync keys set (pure, for tests). */
function setHouseholdSyncEntitlements(entitlements, container) {
  return {
    ...entitlements,
    [ENTITLEMENT_CONTAINERS]: [container],
    [ENTITLEMENT_SERVICES]: ['CloudKit'],
    [ENTITLEMENT_ENVIRONMENT]: 'Production',
  }
}

const SCENE_ERROR =
  'household sync: the app now uses the scene life cycle, so iOS would send CloudKit invitations to ' +
  'windowScene(_:userDidAcceptCloudKitShareWith:) and the AppDelegate hook would never run. ' +
  'Add the scene delegate path to app.plugin.js first (docs/specs/household-sync.md, section 5).'

/** Info.plist with sharing support and the container the module uses (pure, for tests). Refuses a scene manifest. */
function setHouseholdSyncInfoPlist(infoPlist, container) {
  if (infoPlist && infoPlist.UIApplicationSceneManifest !== undefined) throw new Error(SCENE_ERROR)
  return { ...infoPlist, CKSharingSupported: true, [CONTAINER_INFO_KEY]: container }
}

/**
 * AppDelegate.swift with the invitation method added once (pure, for tests).
 * Throws when the generated AppDelegate no longer has the shape the hook
 * expects, so an Expo upgrade fails the prebuild instead of dropping the hook.
 */
function addInvitationHook(contents) {
  if (/\bSceneDelegate\b|configurationForConnecting/.test(contents)) throw new Error(SCENE_ERROR)
  if (contents.includes(HOOK_BEGIN)) return contents
  if (contents.includes(HOOK_METHOD)) {
    throw new Error(
      'household sync: AppDelegate.swift already handles userDidAcceptCloudKitShareWith. ' +
        'Move the invitation hook to an ExpoAppDelegateSubscriber (docs/specs/household-sync.md, section 5).'
    )
  }
  const classLine = /^(?:public\s+|open\s+)?class\s+AppDelegate\s*:\s*ExpoAppDelegate\s*\{[^\n]*\n/m.exec(contents)
  if (!classLine) {
    throw new Error('household sync: could not find `class AppDelegate: ExpoAppDelegate {` in AppDelegate.swift to add the invitation hook.')
  }
  const at = classLine.index + classLine[0].length
  let out = contents.slice(0, at) + HOOK.slice(1) + '\n' + contents.slice(at)
  const imports = ['CloudKit', 'OpenSlateHouseholdSync'].filter((m) => !new RegExp(`^import\\s+${m}\\s*$`, 'm').test(out))
  if (imports.length > 0) {
    const firstImport = /^import\s+\S+\s*$/m.exec(out)
    const lines = imports.map((m) => `import ${m}\n`).join('')
    out = firstImport ? out.slice(0, firstImport.index) + lines + out.slice(firstImport.index) : lines + out
  }
  return out
}

function withHouseholdSync(config, props = {}) {
  if (!props.enabled) return config
  if (config.ios && config.ios.usesIcloudStorage) {
    throw new Error('household sync: ios.usesIcloudStorage must stay unset; it adds iCloud Documents and the key-value store (docs/specs/household-sync.md, section 6).')
  }
  const container = resolveContainer(config, props)

  config = withEntitlementsPlist(config, (c) => {
    c.modResults = setHouseholdSyncEntitlements(c.modResults, container)
    return c
  })
  config = withInfoPlist(config, (c) => {
    c.modResults = setHouseholdSyncInfoPlist(c.modResults, container)
    return c
  })
  config = withAppDelegate(config, (c) => {
    if (c.modResults.language !== 'swift') {
      throw new Error('household sync: the invitation hook needs a Swift AppDelegate.')
    }
    c.modResults.contents = addInvitationHook(c.modResults.contents)
    return c
  })
  return config
}

module.exports = withHouseholdSync
module.exports.DEFAULT_CONTAINER = DEFAULT_CONTAINER
module.exports.CONTAINER_INFO_KEY = CONTAINER_INFO_KEY
module.exports.resolveContainer = resolveContainer
module.exports.setHouseholdSyncEntitlements = setHouseholdSyncEntitlements
module.exports.setHouseholdSyncInfoPlist = setHouseholdSyncInfoPlist
module.exports.addInvitationHook = addInvitationHook
