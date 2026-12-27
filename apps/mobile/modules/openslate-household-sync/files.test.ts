import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RECORD_TYPES, type MetaFields, type RowFields } from '../../lib/sync/types'

/**
 * The native files of the household sync module (docs/specs/household-sync.md
 * 16.4): on disk and tracked by git (a `.gitignore` rule once hid the text
 * recognition module's ios/ folder), a podspec that names only system
 * frameworks, Swift that parses, and a CloudKit schema that matches the
 * protocol's record types.
 */
const MODULE_DIR = join(import.meta.dirname)
const SWIFT_FILES = [
  'HouseholdSyncCloud.swift',
  'HouseholdSyncCoding.swift',
  'HouseholdSyncFiles.swift',
  'HouseholdSyncInvitations.swift',
  'HouseholdSyncSharing.swift',
  'OpenSlateHouseholdSyncModule.swift',
]
const REQUIRED = [
  'expo-module.config.json',
  'index.ts',
  'app.plugin.js',
  'cloudkit-schema.ckdb',
  'testing/AppDelegate.swift',
  'ios/OpenSlateHouseholdSync.podspec',
  ...SWIFT_FILES.map((f) => `ios/${f}`),
]

function trackedFiles(): string[] | null {
  try {
    const out = execFileSync('git', ['ls-files', '--', '.'], { cwd: MODULE_DIR, encoding: 'utf8' })
    return out.split('\n').filter(Boolean)
  } catch {
    return null // not a git checkout (an exported tarball)
  }
}

function swiftc(): string | null {
  try {
    execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' })
    return 'xcrun'
  } catch {
    return null // not a Mac with Xcode (CI runs on Linux)
  }
}

const read = (file: string) => readFileSync(join(MODULE_DIR, file), 'utf8')

describe('openslate-household-sync native files', () => {
  it.each(REQUIRED)('%s is on disk', (file) => {
    expect(existsSync(join(MODULE_DIR, file)), file).toBe(true)
  })

  it('every required file is tracked by git (not hidden by a .gitignore rule)', () => {
    const tracked = trackedFiles()
    if (tracked === null) return
    for (const file of REQUIRED) expect(tracked, `${file} is not in git`).toContain(file)
  })

  it('has exactly the Swift files listed here, so a new one is reviewed with the no-cloud-code rules', () => {
    expect(readdirSync(join(MODULE_DIR, 'ios'), { recursive: true }).map(String).filter((f) => f.endsWith('.swift')).sort()).toEqual([...SWIFT_FILES].sort())
  })

  it('the module config names the Swift module class that exists, under the name the loader asks for', () => {
    const config = JSON.parse(read('expo-module.config.json')) as { platforms: string[]; apple: { modules: string[] } }
    expect(config.platforms).toEqual(['apple'])
    expect(config.apple.modules).toEqual(['OpenSlateHouseholdSyncModule'])
    const swift = read('ios/OpenSlateHouseholdSyncModule.swift')
    expect(swift).toContain('public class OpenSlateHouseholdSyncModule: Module')
    expect(swift).toContain('Name("OpenSlateHouseholdSync")')
    expect(read('index.ts')).toContain("requireOptionalNativeModule<HouseholdSyncModule>('OpenSlateHouseholdSync')")
  })

  it('every function the JS interfaces declare is defined in Swift, and no other', () => {
    const swift = read('ios/OpenSlateHouseholdSyncModule.swift')
    const native = [...swift.matchAll(/(?:Async)?Function\("(\w+)"\)/g)].map((m) => m[1]).sort()
    const js = read('index.ts')
    const declaredIn = (name: string) => {
      const at = js.indexOf(`export interface ${name} {`)
      expect(at, name).toBeGreaterThanOrEqual(0)
      const block = js.slice(at)
      return [...block.slice(0, block.indexOf('\n}\n')).matchAll(/^ {2}(\w+)\(/gm)].map((m) => m[1])
    }
    const declared = [...declaredIn('HouseholdSyncModule'), ...declaredIn('HouseholdSharingModule'), ...declaredIn('HouseholdFilesModule')].sort()
    expect(native).toEqual(declared)
  })

  it('the one event the wrapper names is the one the Swift module sends', () => {
    const swift = read('ios/OpenSlateHouseholdSyncModule.swift')
    expect(read('index.ts')).toContain("export const INVITATION_EVENT = 'onInvitation'")
    expect([...swift.matchAll(/Events\(([^)]*)\)/g)].map((m) => m[1])).toEqual(['"onInvitation"'])
    expect([...swift.matchAll(/sendEvent\("(\w+)"/g)].map((m) => m[1])).toEqual(['onInvitation'])
    // The slot posts didHold, and the module observes it only while JavaScript listens.
    expect(read('ios/HouseholdSyncInvitations.swift')).toContain('NotificationCenter.default.post(name: didHold, object: nil)')
    expect(swift).toContain('forName: HouseholdSyncInvitations.didHold')
  })

  it('the podspec links only system frameworks and Expo, for iOS 15.1', () => {
    const podspec = read('ios/OpenSlateHouseholdSync.podspec')
    expect(podspec).toContain("s.name           = 'OpenSlateHouseholdSync'")
    expect(podspec).toContain(":ios => '15.1'")
    expect([...podspec.matchAll(/s\.dependency\s+'([^']+)'/g)].map((m) => m[1])).toEqual(['ExpoModulesCore'])
    expect([...podspec.matchAll(/s\.frameworks?\s*=\s*(.+)/g)].map((m) => m[1].trim())).toEqual(["'CloudKit', 'CoreImage', 'UIKit'"])
    expect(podspec).not.toMatch(/vendored_|s\.libraries|\.xcframework/)
  })

  it('the scene delegate hook reaches the slot under the Swift names the module defines', () => {
    expect(read('ios/HouseholdSyncInvitations.swift')).toContain('public static func hold(_ metadata: CKShare.Metadata)')
    expect(read('app.plugin.js')).toContain('HouseholdSyncInvitations.hold(cloudKitShareMetadata)')
    expect(read('app.plugin.js')).toContain("['CloudKit', 'OpenSlateHouseholdSync']")
  })

  it('a zone fetch asks for every protocol field but File.asset (phase 5 downloads assets one by one)', () => {
    const cloud = read('ios/HouseholdSyncCloud.swift')
    expect(cloud).toContain('desiredKeys: keys')
    expect(cloud).toContain('let keys = HouseholdSyncCoding.fetchedKeys')
    expect(read('ios/HouseholdSyncCoding.swift')).toContain('return plainKeys + encryptedKeys.sorted()')
  })

  it('every CloudKit call has a bounded timeout', () => {
    const cloud = read('ios/HouseholdSyncCloud.swift')
    expect(cloud).toContain('configuration.timeoutIntervalForResource = Self.resourceTimeout')
    // Every database call runs inside timed(...), which sets those timeouts.
    const calls = [...cloud.matchAll(/(?:\bdb|CloudDatabase)\.(allRecordZones|modifyRecordZones|databaseChanges|recordZoneChanges|modifyRecords|records|record)\(/g)]
    expect(calls.length).toBeGreaterThanOrEqual(9)
    for (const m of calls) expect(cloud.slice(Math.max(0, m.index - 90), m.index), m[0]).toMatch(/timed\(/)
  })

  it('phase 5: every CloudKit call of the file code has a bounded timeout, and it reads and writes only safe names in the synced folders of Documents', () => {
    const files = read('ios/HouseholdSyncFiles.swift')
    const calls = [...files.matchAll(/\bdb\.(modifyRecords|records|record)\(/g)]
    expect(calls.length).toBe(3)
    for (const m of calls) expect(files.slice(Math.max(0, m.index - 90), m.index), m[0]).toMatch(/timed(File)?\(/)
    expect(files).toContain('configuration.timeoutIntervalForResource = Self.fileResourceTimeout')
    expect(files).toContain('static let fileFolders: Set<String> = ["photos", "reward-images", "recipe-images"]')
    // Both directions go through documentsFile, which checks the folder, the name and that the folder is in Documents.
    expect([...files.matchAll(/try Self\.documentsFile\(/g)]).toHaveLength(2)
    expect(files).toContain('FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)')
    expect(files).toMatch(/guard isSafeFileName\(name\), fileFolders\.contains\(folder\.lastPathComponent\)/)
    // The folder itself is resolved (a folder that is a link elsewhere is refused), and never created.
    expect(files).toContain('guard resolved.deletingLastPathComponent().path == root, fileFolders.contains(resolved.lastPathComponent)')
    expect(files).not.toMatch(/createDirectory/)
    // #345 round 1: a download never replaces a file (moveItem only), needs room first, and cleans up its partial copy.
    expect(files).not.toMatch(/replaceItemAt/)
    expect(files).toContain('volumeAvailableCapacityForImportantUsageKey')
    expect(files).toMatch(/do \{\s*try manager\.copyItem\(at: source, to: partial\)\s*\/\/[^\n]*\n\s*try manager\.moveItem\(at: partial, to: destination\)\s*\} catch \{\s*try\? manager\.removeItem\(at: partial\)/)
    // Only the asset is downloaded: a zone fetch never asks for it.
    expect(files).toContain('desiredKeys: ["asset"]')
    // The JS side of the folder names.
    expect(readFileSync(join(MODULE_DIR, '../../lib/media.ts'), 'utf8')).toContain("export const MEDIA_DIR = 'photos'")
  })

  it('every CloudKit call of the sharing code has a bounded timeout too', () => {
    const sharing = read('ios/HouseholdSyncSharing.swift')
    const calls = [...sharing.matchAll(/\bdb\.(modifyRecordZones|modifyRecords|record)\(/g)]
    expect(calls.length).toBeGreaterThanOrEqual(4)
    for (const m of calls) expect(sharing.slice(Math.max(0, m.index - 90), m.index), m[0]).toMatch(/timed\(/)
    // The two operations that do not run on a database carry the same timeouts.
    expect([...sharing.matchAll(/operation\.configuration = Self\.operationConfiguration\(\)/g)]).toHaveLength(2)
    expect(sharing).toContain('configuration.timeoutIntervalForResource = resourceTimeout')
    expect(sharing).not.toMatch(/\bcontainer\.(accept|shareMetadata|fetchShareMetadata)\(/)
  })

  it('review round 1 (#335): the slot makes no container, the cap drops the oldest, a public share loses its public users, removal never fakes success, the QR code folder is the one erase deletes', () => {
    const module = read('ios/OpenSlateHouseholdSyncModule.swift')
    const take = module.slice(module.indexOf('AsyncFunction("takePendingInvitation")'))
    const takeBody = take.slice(0, take.indexOf('AsyncFunction(', 10))
    expect(takeBody).toContain('HouseholdSyncCloud.configuredContainerIdentifier != nil')
    expect(takeBody).toContain('HouseholdSyncCloud.takePendingInvitation()')
    expect(takeBody).not.toMatch(/Self\.run|\.shared\b/)
    const sharing = read('ios/HouseholdSyncSharing.swift')
    expect(sharing).toMatch(/static func checkInvitation[\s\S]*?configuredContainerIdentifier[\s\S]*?recordName == CKRecordNameZoneWideShare/)
    expect(sharing).toMatch(/static func makePrivate[\s\S]*?where participant\.role == \.publicUser[\s\S]*?removeParticipant/)
    expect(sharing).toContain('throw HouseholdSyncFailure("participantNotFound"')
    expect(read('ios/HouseholdSyncInvitations.swift')).toContain('heldInvitations[heldOrder.removeFirst()] = nil')
    expect(read('ios/HouseholdSyncInvitations.swift')).not.toContain('heldInvitations.removeAll()')
    expect(sharing).toContain('appendingPathComponent("household-invite", isDirectory: true)')
    expect(readFileSync(join(MODULE_DIR, '../../lib/backup/cache-files.ts'), 'utf8')).toContain("export const INVITE_QR_CACHE_DIR = 'household-invite'")
    expect([...sharing.matchAll(/Self\.deleteQrCodes\(\)/g)]).toHaveLength(2)
    // The sheet's wait loops stop on cancellation instead of spinning.
    expect(sharing).not.toContain('try? await Task.sleep')
  })

  it('review round 2 (#335): Stop Sharing in Apple\'s sheet deletes the QR code; no stored [String: Any] constant (Swift 6)', () => {
    const sharing = read('ios/HouseholdSyncSharing.swift')
    expect(sharing).toMatch(/func cloudSharingControllerDidStopSharing\([^)]*\) \{[^}]*HouseholdSyncCloud\.deleteQrCodes\(\)[^}]*\}/)
    const module = read('ios/OpenSlateHouseholdSyncModule.swift')
    expect(module).toContain('private static var notConfigured: [String: Any] {')
    expect(module).not.toMatch(/static let \w+: \[String: Any\]/)
  })

  it('the sharing sheet offers private, read-write participation only, and a new share is never public', () => {
    const sharing = read('ios/HouseholdSyncSharing.swift')
    expect([...sharing.matchAll(/availablePermissions = (.+)/g)].map((m) => m[1].trim())).toEqual(['[.allowPrivate, .allowReadWrite]'])
    expect([...sharing.matchAll(/\.publicPermission = (.+)/g)].map((m) => m[1].trim())).toEqual(['.none', '.none'])
    // Nothing is accepted before JavaScript asks (the person confirmed): one CKAcceptSharesOperation, in acceptInvitation.
    expect([...sharing.matchAll(/CKAcceptSharesOperation\(/g)]).toHaveLength(1)
    expect(sharing.indexOf('CKAcceptSharesOperation(')).toBeGreaterThan(sharing.indexOf('func acceptInvitation('))
    expect(read('ios/HouseholdSyncInvitations.swift')).not.toMatch(/CKAcceptSharesOperation|\.accept\(/)
  })

  it('the module reads the container key the plugin writes', () => {
    expect(read('ios/HouseholdSyncCloud.swift')).toContain('static let containerInfoKey = "OpenSlateICloudContainer"')
    expect(read('app.plugin.js')).toContain("const CONTAINER_INFO_KEY = 'OpenSlateICloudContainer'")
  })

  it('swiftc parses every Swift file (when Xcode is installed)', () => {
    if (!swiftc()) return
    for (const file of [...SWIFT_FILES.map((f) => `ios/${f}`), 'testing/AppDelegate.swift']) {
      expect(() => execFileSync('xcrun', ['swiftc', '-parse', join(MODULE_DIR, file)], { stdio: 'pipe' }), file).not.toThrow()
    }
  }, 60_000)
})

/** The CloudKit schema file: record types with their fields and types, comments removed. */
function parseSchema(text: string): Map<string, Map<string, string>> {
  const types = new Map<string, Map<string, string>>()
  const body = text.replace(/\/\/.*$/gm, '')
  for (const m of body.matchAll(/RECORD TYPE (\w+) \(([\s\S]*?)\);/g)) {
    const fields = new Map<string, string>()
    for (const line of m[2].split(',').map((l) => l.trim()).filter(Boolean)) {
      if (line.startsWith('GRANT ')) {
        fields.set(line, 'GRANT')
        continue
      }
      const f = /^"?([\w]+)"?\s+(.+)$/.exec(line)
      if (f && !f[1].startsWith('___')) fields.set(f[1], f[2])
    }
    types.set(m[1], fields)
  }
  return types
}

describe('cloudkit-schema.ckdb', () => {
  const schema = parseSchema(read('cloudkit-schema.ckdb'))

  // Production cannot create CloudKit's own share type on first use: without it Invite a parent
  // fails with invalidArguments ("Cannot create new type cloudkit.share in production schema").
  it('declares the record type of the household share, with its title', () => {
    const block = /RECORD TYPE "cloudkit\.share" \(([^;]*)\);/.exec(read('cloudkit-schema.ckdb'))?.[1] ?? ''
    expect(block).toMatch(/"cloudkit\.title"\s+STRING/)
    expect(block).toMatch(/GRANT CREATE TO "_icloud"/)
  })
  const row: Record<keyof RowFields, string> = { t: 'STRING', rid: 'STRING', shape: 'INT64', stamp: 'STRING', data: 'ENCRYPTED STRING' }
  const meta: Record<keyof MetaFields, string> = { proto: 'INT64', householdId: 'STRING', ready: 'INT64', uploader: 'STRING', heartbeatAt: 'STRING' }

  it('defines the record types of protocol version 1, and CloudKit Users', () => {
    expect([...schema.keys()].sort()).toEqual([RECORD_TYPES.file, RECORD_TYPES.meta, RECORD_TYPES.row, 'Users'].sort())
  })

  it('Row has the plain fields t, rid, shape and stamp, and data encrypted end to end', () => {
    expect(Object.fromEntries(schema.get(RECORD_TYPES.row) ?? [])).toEqual(row)
  })

  it('Meta has exactly the protocol fields, all plain', () => {
    expect(Object.fromEntries(schema.get(RECORD_TYPES.meta) ?? [])).toEqual(meta)
  })

  it('File has its asset and the plain fields of section 4.1 (phase 5)', () => {
    expect(Object.fromEntries(schema.get(RECORD_TYPES.file) ?? [])).toEqual({ asset: 'ASSET', bytes: 'INT64', kind: 'STRING', name: 'STRING', stamp: 'STRING' })
  })

  it('grants nothing on the household record types (roles only matter in the public database, which sync never uses)', () => {
    for (const t of [RECORD_TYPES.row, RECORD_TYPES.meta, RECORD_TYPES.file]) {
      expect([...(schema.get(t)?.values() ?? [])]).not.toContain('GRANT')
    }
  })

  it('the native module writes and reads the same field names', () => {
    const coding = read('ios/HouseholdSyncCoding.swift')
    const plain = /static let plainKeys: \[String\] = \[([^\]]*)\]/.exec(coding)?.[1] ?? ''
    const names = [...plain.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort()
    const schemaPlain = new Set<string>()
    for (const t of [RECORD_TYPES.row, RECORD_TYPES.meta, RECORD_TYPES.file]) {
      for (const [k, v] of schema.get(t) ?? []) if (v !== 'ASSET' && !v.startsWith('ENCRYPTED')) schemaPlain.add(k)
    }
    expect(names).toEqual([...schemaPlain].sort())
    expect(coding).toContain('static let encryptedKeys: Set<String> = ["data"]')
  })
})
