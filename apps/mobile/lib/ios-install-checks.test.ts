import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/**
 * The checks of scripts/ios-device-install.sh (scripts/ios-install-checks.sh) on made-up files: the generated project
 * after prebuild, the identifiers of a fork, and the signed app. Nothing is built or signed; `codesign` is a stand-in
 * that prints a file.
 *
 * THIS NEEDS A MAC, for plutil, AND CI HAS NONE. There only the first group runs. Run it on a Mac after each change of the
 * two scripts:
 *   npx vitest run lib/ios-install-checks.test.ts
 */
const SCRIPTS = join(import.meta.dirname, '../../../scripts')
const CHECKS = join(SCRIPTS, 'ios-install-checks.sh')
const install = readFileSync(join(SCRIPTS, 'ios-device-install.sh'), 'utf8')

const GROUPS = 'com.apple.security.application-groups'
const PROTECTION = 'com.apple.developer.default-data-protection'
const ICLOUD = {
  'com.apple.developer.icloud-container-identifiers': ['iCloud.com.openslate.app'],
  'com.apple.developer.icloud-services': ['CloudKit'],
  'com.apple.developer.icloud-container-environment': 'Production',
}
type Plist = Record<string, string | string[]>

const plist = (values: Plist) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${Object.entries(values)
    .map(([key, v]) => `<key>${key}</key>${Array.isArray(v) ? `<array>${v.map((s) => `<string>${s}</string>`).join('')}</array>` : `<string>${v}</string>`}`)
    .join('')}</dict></plist>
`

describe('the install script uses the checks', () => {
  /** The place of each text, which must stand in the script exactly once. */
  const at = (text: string) => {
    expect(install.split(text), text).toHaveLength(2)
    return install.indexOf(text)
  }

  it('after prebuild, after a change of the identifier and on the signed app, before anything is installed', () => {
    const order = [
      'source "$SCRIPT_DIR/ios-install-checks.sh"',
      'check_siri_schemas_sdk "$(xcrun --sdk iphoneos --show-sdk-version 2>/dev/null || true)"',
      'npx expo prebuild -p ios --no-install --clean',
      'check_generated_entitlements ios "group.$DEFAULT_BUNDLE_ID"',
      'set_bundle_identifier ios "$BUNDLE_ID"',
      'check_generated_entitlements ios "group.$BUNDLE_ID"',
      '\nremove_old_siri_products\n',
      'if ! xcodebuild -workspace',
      'check_hard_links "$app/$scheme" "$app"',
      'read_signed_entitlements "$app" "$signed_entitlements"',
      'check_icloud_entitlements "$signed_entitlements" "the signed app"',
      'check_signed_extensions "$app" "$BUNDLE_ID" "$signed_entitlements" "$LOG_DIR"',
      'check_siri_phrases "$app" "$LOG_DIR/xcodebuild.log"',
      '\ncheck_siri_schemas "$app"\n',
      'if ! xcrun devicectl device install app',
    ].map(at)
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it('is off by default, hands the flag to prebuild, and says before the build what signing adds to the account', () => {
    expect(install).toContain('OPENSLATE_WIDGETS="${OPENSLATE_WIDGETS:-0}"')
    expect(install).toContain('OPENSLATE_SHARE="${OPENSLATE_SHARE:-0}"')
    expect(install).toContain('OPENSLATE_SIRI_SCHEMAS="${OPENSLATE_SIRI_SCHEMAS:-0}"')
    expect(install).toMatch(/^export OPENSLATE_ICLOUD_SYNC OPENSLATE_TEST_INTENT OPENSLATE_SIRI_SCHEMAS OPENSLATE_WIDGETS OPENSLATE_SHARE$/m)
    expect(at('to your Apple developer account"')).toBeLessThan(at('if ! xcodebuild -workspace'))
  })

  it('knows the extensions as their plugins name them', () => {
    const table = [...readFileSync(CHECKS, 'utf8').matchAll(/^ {2}"(\w+) (OPENSLATE_\w+) (\w+) (\w+)"$/gm)].map((m) => m.slice(1))
    expect(table).toEqual([
      ['OpenSlateShare', 'OPENSLATE_SHARE', 'share', 'OpenSlateShareGroup'],
      ['OpenSlateWidgets', 'OPENSLATE_WIDGETS', 'widgets', 'OpenSlateAppGroup'],
    ])
    for (const [target, flag, suffix, key] of table) {
      const plugin = readFileSync(join(import.meta.dirname, `../modules/openslate-${suffix}/app.plugin.js`), 'utf8')
      for (const text of [`const TARGET = '${target}'`, `const GROUP_INFO_KEY = '${key}'`, `suffix: '${suffix}'`, flag]) expect(plugin).toContain(text)
    }
  })

  it.each(['OPENSLATE_WIDGETS', 'OPENSLATE_SHARE', 'OPENSLATE_SIRI_SCHEMAS'])('refuses %s when it is neither 0 nor 1 before it does anything', (flag) => {
    const run = spawnSync('bash', [join(SCRIPTS, 'ios-device-install.sh')], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', TEAM_ID: 'TEST', [flag]: 'yes' } as unknown as NodeJS.ProcessEnv })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain(`${flag} must be 0 or 1, got 'yes'`)
    expect(run.stdout).toBe('')
  })

  it.each([
    ['20.19.4', /error: Node 22 or newer required, found v20\.19\.4/, /note:/],
    ['22.24.0', /error: xcrun devicectl not available/, /note:|Node 22 or newer/],
    ['26.14.0', /note: Node v26\.14\.0 is newer than the Node 22 that CI uses[\s\S]*error: xcrun devicectl not available/, /Node 22 or newer/],
  ])('checks the Node version (%s)', (version, says, doesNotSay) => {
    // Stand-ins for the tools. xcrun fails, so the script stops right after the Node check.
    const bin = mkdtempSync(join(tmpdir(), 'install-node-'))
    try {
      const tool = (name: string, body: string) => {
        writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
        chmodSync(join(bin, name), 0o755)
      }
      for (const name of ['xcodebuild', 'pod', 'pnpm', 'perl']) tool(name, 'exit 0')
      tool('xcrun', 'exit 1')
      tool('node', `[ "$1" = -v ] && echo v${version} || echo ${version.split('.')[0]}`)
      const run = spawnSync('bash', [join(SCRIPTS, 'ios-device-install.sh')], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, TEAM_ID: 'TEST', LOG_DIR: join(bin, 'logs') } as unknown as NodeJS.ProcessEnv })
      expect(run.status).toBe(1)
      expect(run.stderr).toMatch(says)
      expect(run.stderr).not.toMatch(doesNotSay)
    } finally {
      rmSync(bin, { recursive: true, force: true })
    }
  })
})

const mac = (() => {
  try {
    execFileSync('plutil', ['-help'], { stdio: 'ignore' })
    return process.platform === 'darwin'
  } catch {
    return false
  }
})()
if (!mac) console.warn('SKIPPED, NEEDS A MAC: the checks of scripts/ios-device-install.sh are not tested here.')

describe.skipIf(!mac)(mac ? 'the checks, on this Mac' : 'the checks: skipped, needs a Mac', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'install-checks-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const write = (file: string, text: string) => {
    mkdirSync(join(root, file, '..'), { recursive: true })
    writeFileSync(join(root, file), text)
  }

  /** Runs one line with the checks loaded, as the install script does. Gives the error, or '' when it passed. */
  function check(line: string, { icloud = '0', widgets = '0', share = '0', schemas = '0' } = {}): string {
    const script = `set -euo pipefail
die() { printf 'error: %s\\n' "$*" >&2; exit 1; }
fail_with_log() { die "$2"; }
OPENSLATE_ICLOUD_SYNC=${icloud} OPENSLATE_WIDGETS=${widgets} OPENSLATE_SHARE=${share} OPENSLATE_SIRI_SCHEMAS=${schemas}
DEFAULT_BUNDLE_ID=com.openslate.app EXPECTED_ICLOUD_CONTAINER=iCloud.com.openslate.app DERIVED_DATA=/builds/dd
source ${JSON.stringify(CHECKS)}
${line}
echo passed`
    const run = spawnSync('/bin/bash', ['-c', script], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${join(root, 'bin')}:/usr/bin:/bin` } as NodeJS.ProcessEnv })
    expect(run.stdout.trim() === 'passed', run.stderr).toBe(run.status === 0)
    return run.status === 0 ? '' : run.stderr.trim()
  }

  const appClaims = (icloud: boolean, group?: string): Plist => ({ 'aps-environment': 'development', ...(icloud ? ICLOUD : {}), ...(group ? { [GROUPS]: [group] } : {}) })
  const widgetClaims = (group: string): Plist => ({ [GROUPS]: [group], [PROTECTION]: 'NSFileProtectionComplete' })
  const GROUP = 'group.com.openslate.app'

  describe('the entitlements that prebuild wrote', () => {
    const generated = (app: Plist | null, widgets: Plist | null) => {
      if (app) write('ios/OpenSlate/OpenSlate.entitlements', plist(app))
      if (widgets) write('ios/OpenSlateWidgets/OpenSlateWidgets.entitlements', plist(widgets))
    }
    const run = (icloud: string, widgets: string) => check(`check_generated_entitlements ios ${GROUP}`, { icloud, widgets })

    it.each([['0', '0'], ['1', '0'], ['0', '1'], ['1', '1']])('pass as they should be (iCloud %s, widgets %s)', (icloud, widgets) => {
      generated(appClaims(icloud === '1', widgets === '1' ? GROUP : undefined), widgets === '1' ? widgetClaims(GROUP) : null)
      expect(run(icloud, widgets)).toBe('')
    })

    it.each<[string, string, string, Plist | null, Plist | null, RegExp]>([
      ['a group in the app without the flag', '0', '0', appClaims(false, GROUP), null, /claims an App Group, but neither OPENSLATE_WIDGETS nor OPENSLATE_SHARE is 1/],
      ['the extension without the flag', '1', '0', appClaims(true), widgetClaims(GROUP), /exists, but OPENSLATE_WIDGETS is not 1/],
      ['no group in the app', '1', '1', appClaims(true), widgetClaims(GROUP), /OpenSlate\.entitlements has no com\.apple\.security/],
      ['another group in the app', '0', '1', appClaims(false, 'group.x'), widgetClaims(GROUP), /expected exactly/],
      ['another group in the widgets', '0', '1', appClaims(false, GROUP), widgetClaims('group.x'), /expected exactly/],
      ['no Data Protection', '0', '1', appClaims(false, GROUP), { [GROUPS]: [GROUP] }, /has no com\.apple\.developer\.default-data-protection/],
      ['weaker Data Protection', '0', '1', appClaims(false, GROUP), { ...widgetClaims(GROUP), [PROTECTION]: 'NSFileProtectionNone' }, /expected exactly NSFileProtectionComplete/],
      ['iCloud in the widgets', '1', '1', appClaims(true, GROUP), { ...widgetClaims(GROUP), ...ICLOUD }, /claims iCloud or push/],
      ['push in the widgets', '1', '1', appClaims(true, GROUP), { ...widgetClaims(GROUP), 'aps-environment': 'development' }, /claims iCloud or push/],
      ['no widgets', '0', '1', appClaims(false, GROUP), null, /no entitlements for the app or for OpenSlateWidgets/],
      ['no app', '0', '1', null, widgetClaims(GROUP), /no entitlements for the app or for OpenSlateWidgets/],
      ['no file at all with iCloud', '1', '0', null, null, /generated no entitlements file/],
      ['iCloud in the app without its flag', '0', '1', appClaims(true, GROUP), widgetClaims(GROUP), /OPENSLATE_ICLOUD_SYNC is not 1/],
      ['no iCloud in the app with its flag', '1', '1', appClaims(false, GROUP), widgetClaims(GROUP), /OpenSlate\/OpenSlate\.entitlements has no com\.apple\.developer\.icloud/],
    ])('fail with %s', (_name, icloud, widgets, app, extension, error) => {
      generated(app, extension)
      expect(run(icloud, widgets)).toMatch(error)
    })
  })

  describe('the identifiers of a fork', () => {
    const PROJECT = 'ios/OpenSlate.xcodeproj/project.pbxproj'
    const identifiers = () => [...readFileSync(join(root, PROJECT), 'utf8').matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([^";]+)"?;/g)].map((m) => m[1])
    const project = (widgets: boolean) => {
      write(PROJECT, `PRODUCT_BUNDLE_IDENTIFIER = "com.openslate.app";\nPRODUCT_BUNDLE_IDENTIFIER = com.openslate.app;\n${widgets ? 'PRODUCT_BUNDLE_IDENTIFIER = "com.openslate.app.widgets";\nPRODUCT_BUNDLE_IDENTIFIER = com.openslate.app.widgets;\n' : ''}`)
      write('ios/OpenSlate/OpenSlate.entitlements', plist(appClaims(false, widgets ? GROUP : undefined)))
      write('ios/OpenSlate/Info.plist', plist({ CFBundleName: 'OpenSlate', ...(widgets ? { OpenSlateAppGroup: GROUP } : {}) }))
      if (!widgets) return
      write('ios/OpenSlateWidgets/OpenSlateWidgets.entitlements', plist(widgetClaims(GROUP)))
      write('ios/OpenSlateWidgets/OpenSlateWidgets-Info.plist', plist({ OpenSlateAppGroup: GROUP }))
    }

    it('with widgets: both identifiers, both groups and both keys', () => {
      project(true)
      expect(check('set_bundle_identifier ios com.example.fork\ncheck_generated_entitlements ios group.com.example.fork', { widgets: '1' })).toBe('')
      expect(identifiers()).toEqual(['com.example.fork', 'com.example.fork', 'com.example.fork.widgets', 'com.example.fork.widgets'])
      for (const file of ['ios/OpenSlate/Info.plist', 'ios/OpenSlateWidgets/OpenSlateWidgets-Info.plist', 'ios/OpenSlate/OpenSlate.entitlements', 'ios/OpenSlateWidgets/OpenSlateWidgets.entitlements']) {
        const text = readFileSync(join(root, file), 'utf8')
        expect(text, file).toContain('<string>group.com.example.fork</string>')
        expect(text, file).not.toContain(GROUP)
      }
      expect(readFileSync(join(root, 'ios/OpenSlate/OpenSlate.entitlements'), 'utf8')).toContain('aps-environment')
    })

    it('without widgets: only the identifier of the app, and no other file changes', () => {
      project(false)
      const files = ['ios/OpenSlate/OpenSlate.entitlements', 'ios/OpenSlate/Info.plist']
      const before = files.map((file) => readFileSync(join(root, file), 'utf8'))
      expect(check('set_bundle_identifier ios com.example.fork')).toBe('')
      expect(identifiers()).toEqual(['com.example.fork', 'com.example.fork'])
      expect(files.map((file) => readFileSync(join(root, file), 'utf8'))).toEqual(before)
    })

    it('fails when the project has another shape', () => {
      project(false)
      expect(check('set_bundle_identifier ios com.example.fork', { widgets: '1' })).toMatch(/identifier of OpenSlateWidgets/)
      write(PROJECT, 'nothing')
      expect(check('set_bundle_identifier ios com.example.fork')).toMatch(/could not set the bundle identifier/)
    })
  })

  describe('the Share extension', () => {
    const CLAIMS: Plist = { [GROUPS]: [GROUP] }
    const SHARE = { target: 'OpenSlateShare', suffix: 'share', key: 'OpenSlateShareGroup', claims: CLAIMS }
    const WIDGETS = { target: 'OpenSlateWidgets', suffix: 'widgets', key: 'OpenSlateAppGroup', claims: widgetClaims(GROUP) }
    const PROJECT = 'ios/OpenSlate.xcodeproj/project.pbxproj'
    const both: [string, { share: string; widgets: string }, (typeof SHARE)[]][] = [
      ['alone', { share: '1', widgets: '0' }, [SHARE]],
      ['beside the widgets', { share: '1', widgets: '1' }, [SHARE, WIDGETS]],
    ]

    const generate = (extensions: (typeof SHARE)[]) => {
      const keys = Object.fromEntries(extensions.map(({ key }) => [key, GROUP]))
      write(PROJECT, ['com.openslate.app', ...extensions.map(({ suffix }) => `com.openslate.app.${suffix}`)].map((id) => `PRODUCT_BUNDLE_IDENTIFIER = "${id}";\n`).join(''))
      write('ios/OpenSlate/OpenSlate.entitlements', plist(appClaims(false, GROUP)))
      write('ios/OpenSlate/Info.plist', plist(keys))
      for (const { target, key, claims } of extensions) {
        write(`ios/${target}/${target}.entitlements`, plist(claims))
        write(`ios/${target}/${target}-Info.plist`, plist({ [key]: GROUP }))
      }
    }
    const sign = (extensions: (typeof SHARE)[]) => {
      const versions = { CFBundleShortVersionString: '1.0.0', CFBundleVersion: '700' }
      write('OpenSlate.app/Info.plist', plist({ ...versions, ...Object.fromEntries(extensions.map(({ key }) => [key, GROUP])) }))
      write('signed.entitlements', plist(appClaims(false, extensions.length > 0 ? GROUP : undefined)))
      for (const { target, suffix, key, claims } of extensions) {
        write(`OpenSlate.app/PlugIns/${target}.appex/Info.plist`, plist({ CFBundleIdentifier: `com.openslate.app.${suffix}`, ...versions, [key]: GROUP }))
        write(`OpenSlate.app/PlugIns/${target}.appex/signature`, plist(claims))
      }
      write('bin/codesign', '#!/bin/bash\ncat "${!#}/signature"\n')
      chmodSync(join(root, 'bin/codesign'), 0o755)
    }
    const generated = (flags: object) => check(`check_generated_entitlements ios ${GROUP}`, flags)
    const signedApp = (flags: object) => check('check_signed_extensions OpenSlate.app com.openslate.app signed.entitlements .', flags)

    it.each(both)('%s passes after prebuild, as a fork and signed', (_name, flags, extensions) => {
      generate(extensions)
      expect(generated(flags)).toBe('')
      expect(check('set_bundle_identifier ios com.example.fork\ncheck_generated_entitlements ios group.com.example.fork', flags)).toBe('')
      const files = [PROJECT, 'ios/OpenSlate/Info.plist', ...extensions.flatMap(({ target }) => [`ios/${target}/${target}-Info.plist`, `ios/${target}/${target}.entitlements`])]
      for (const file of files) expect(readFileSync(join(root, file), 'utf8'), file).not.toContain('com.openslate.app')
      for (const { suffix } of extensions) expect(readFileSync(join(root, PROJECT), 'utf8')).toContain(`"com.example.fork.${suffix}"`)
      sign(extensions)
      expect(signedApp(flags)).toBe('')
    })

    it('is refused without its flag, and its absence with it', () => {
      generate([SHARE, WIDGETS])
      expect(generated({ widgets: '1' })).toMatch(/OpenSlateShare exists, but OPENSLATE_SHARE is not 1/)
      generate([WIDGETS])
      rmSync(join(root, 'ios/OpenSlateShare'), { recursive: true })
      expect(generated({ widgets: '1', share: '1' })).toMatch(/for OpenSlateShare/)
      sign([SHARE, WIDGETS])
      expect(signedApp({ widgets: '1' })).toMatch(/contains OpenSlateShare\.appex, but OPENSLATE_SHARE is not 1/)
      rmSync(join(root, 'OpenSlate.app/PlugIns/OpenSlateShare.appex'), { recursive: true })
      expect(signedApp({ widgets: '1' })).toMatch(/names an App Group \(OpenSlateShareGroup\), but OPENSLATE_SHARE is not 1/)
      expect(signedApp({ widgets: '1', share: '1' })).toMatch(/expected exactly 'OpenSlateShare\.appex OpenSlateWidgets\.appex'/)
    })

    it.each<[string, Plist, RegExp]>([
      ['iCloud', { ...CLAIMS, ...ICLOUD }, /claims iCloud or push/],
      ['push', { ...CLAIMS, 'aps-environment': 'development' }, /claims iCloud or push/],
      ['another group', { [GROUPS]: ['group.x'] }, /expected exactly/],
    ])('may not claim %s', (_name, claims, error) => {
      generate([{ ...SHARE, claims }])
      expect(generated({ share: '1' })).toMatch(error)
      sign([{ ...SHARE, claims }])
      expect(signedApp({ share: '1' })).toMatch(error)
    })
  })

  describe('the links to frameworks that older systems lack', () => {
    /** `otool -l` prints a block like this one for each library. */
    const links = (...libraries: [command: string, name: string][]) => {
      const blocks = libraries.map(([command, name], i) => `Load command ${i}\n          cmd ${command}\n      cmdsize 88\n         name ${name} (offset 24)\n`)
      write('bin/otool', `#!/bin/bash\n[[ "$*" == "-l OpenSlate.app/OpenSlate" ]] || exit 9\ncat <<'EOF'\n${blocks.join('')}EOF\n`)
      chmodSync(join(root, 'bin/otool'), 0o755)
    }
    const framework = (name: string) => `/System/Library/Frameworks/${name}.framework/${name}`
    const NEWER = ['FoundationModels', 'AppIntents', 'GeoToolbox', '_GeoToolbox_AppIntents', 'ActivityKit', 'RelevanceKit']
    const run = () => check('check_hard_links OpenSlate.app/OpenSlate OpenSlate.app')

    it('pass when they are weak or missing', () => {
      links(['LC_LOAD_DYLIB', framework('UIKit')], ['LC_LOAD_DYLIB', framework('WidgetKit')])
      expect(run()).toBe('')
      links(['LC_LOAD_DYLIB', framework('UIKit')], ...NEWER.map((name): [string, string] => ['LC_LOAD_WEAK_DYLIB', framework(name)]))
      expect(run()).toBe('')
    })

    it.each(NEWER)('fail with a hard link to %s', (name) => {
      links(['LC_LOAD_WEAK_DYLIB', framework('SwiftUI')], ['LC_LOAD_DYLIB', framework(name)])
      expect(run()).toContain(`OpenSlate.app links ${name} hard`)
    })

    it('fail when otool says nothing or cannot read the app', () => {
      links()
      expect(run()).toMatch(/named no linked library/)
      write('bin/otool', '#!/bin/bash\nexit 1\n')
      expect(run()).toMatch(/could not read/)
    })
  })

  describe('the trained phrases for Siri', () => {
    const SSU = 'dd/Build/Intermediates.noindex/OpenSlate.build/Release-iphoneos/OpenSlate.build/ssu'
    const APP = 'dd/Build/Products/Release-iphoneos/OpenSlate.app'
    const FILES = ['Metadata.appintents/root.ssu.yaml', 'Metadata.appintents/nlu/nlu.lzfse']
    const kept = [`${SSU}/../OpenSlate.app.xcent`, `${APP}.dSYM/Contents/Info.plist`, 'dd/Build/Products/Release-iphoneos/Other.app/x', 'dd/Logs/x']
    const old = [`${SSU}/root.ssu.yaml`, `${APP}/main.jsbundle`]
    const there = (file: string) => existsSync(join(root, file))

    it('the old app and the old phrase files go before the build, and nothing else', () => {
      for (const file of [...old, ...kept]) write(file, 'x')
      expect(check('DERIVED_DATA=dd\nremove_old_siri_products')).toBe('')
      expect([there(SSU), there(APP)]).toEqual([false, false])
      expect(kept.filter((file) => !there(file))).toEqual([])
    })

    it('a first build, with nothing to delete, passes', () => {
      expect(check('DERIVED_DATA=dd\nremove_old_siri_products')).toBe('')
    })

    it.each(['DERIVED_DATA=', 'unset DERIVED_DATA'])('runs no deletion without a build folder (%s)', (line) => {
      // A stand-in for rm: with an empty name the paths would start at the root of the disk.
      write('bin/rm', '#!/bin/bash\necho "$@" >> removed\n')
      chmodSync(join(root, 'bin/rm'), 0o755)
      expect(check(`${line}\nremove_old_siri_products`)).toMatch(/DERIVED_DATA\) is empty, so nothing was deleted/)
      expect(there('removed')).toBe(false)
    })

    const run = () => check('check_siri_phrases OpenSlate.app /logs/xcodebuild.log')

    it('passes with both files', () => {
      for (const file of FILES) write(`OpenSlate.app/${file}`, 'x')
      expect(run()).toBe('')
    })

    it.each(FILES)('stops without %s, and says what to do', (missing) => {
      // What the second build with the same build number left.
      write('OpenSlate.app/Metadata.appintents/extract.actionsdata', 'x')
      for (const file of FILES) if (file !== missing) write(`OpenSlate.app/${file}`, 'x')
      const error = run()
      expect(error).toContain(`OpenSlate.app lacks ${missing}`)
      expect(error).toContain('Nothing was installed. Delete the build folder /builds/dd and run this script again.')
      expect(error).toContain('search /logs/xcodebuild.log for AppIntentsSSUTraining')
      write(`OpenSlate.app/${missing}`, '')
      expect(run()).toContain(`lacks ${missing}`)
    })
  })

  describe('the trial for Siri AI', () => {
    const FILE = 'OpenSlate.app/Metadata.appintents/extract.actionsdata'
    // As Xcode 27.1 and 27.2 write it, on one line.
    const WITH = '{"actions":{"AddGroceryItemIntent":{"assistantDefinedSchemas":[{"domain":"reminders","name":"CreateReminderIntent","version":"1.0.0"}]}}}'
    const WITHOUT = '{"actions":{"AddGroceriesIntent":{"assistantDefinedSchemas":[]}}}'

    it.each(['27.0', '27.1', '27.2', '28', '27.3.1'])('builds with the SDK %s', (sdk) => {
      expect(check(`check_siri_schemas_sdk '${sdk}'`, { schemas: '1' })).toBe('')
    })

    it.each(['26.4', '9', '', 'unknown', '27x'])('does not build with the SDK "%s", and without the flag it does not matter', (sdk) => {
      expect(check(`check_siri_schemas_sdk '${sdk}'`, { schemas: '1' })).toContain(`needs the iOS SDK 27 or newer, found '${sdk}'`)
      expect(check(`check_siri_schemas_sdk '${sdk}'`)).toBe('')
    })

    it('is in the built app exactly when the flag is set', () => {
      const run = (schemas: string) => check('check_siri_schemas OpenSlate.app', { schemas })
      for (const schemas of ['0', '1']) expect(run(schemas)).toContain('lacks Metadata.appintents/extract.actionsdata')
      write(FILE, WITH)
      expect(run('1')).toBe('')
      expect(run('0')).toMatch(/but OPENSLATE_SIRI_SCHEMAS is not 1.*delete the build folder \/builds\/dd/)
      write(FILE, WITHOUT)
      expect(run('0')).toBe('')
      expect(run('1')).toMatch(/does not offer Apple's schema.*Nothing was installed/)
    })
  })

  describe('the signed app', () => {
    const APPEX = 'OpenSlate.app/PlugIns/OpenSlateWidgets.appex'
    const versions = { CFBundleShortVersionString: '1.0.0', CFBundleVersion: '700' }
    // A signature holds more than the entitlements file: the identifiers of the team.
    const signed = (claims: Plist): Plist => ({ 'application-identifier': 'TEAM.x', 'com.apple.developer.team-identifier': 'TEAM', ...claims })

    const app = ({ info = {}, claims = appClaims(false) }: { info?: Plist; claims?: Plist } = {}) => {
      write('OpenSlate.app/Info.plist', plist({ CFBundleIdentifier: 'com.openslate.app', ...versions, ...info }))
      write('signed.entitlements', plist(signed(claims)))
    }
    const extension = ({ info = {}, claims = widgetClaims(GROUP) }: { info?: Plist; claims?: Plist } = {}) => {
      write(`${APPEX}/Info.plist`, plist({ CFBundleIdentifier: 'com.openslate.app.widgets', ...versions, OpenSlateAppGroup: GROUP, ...info }))
      write(`${APPEX}/signature`, plist(signed(claims)))
      // Like codesign -d --entitlements - --xml <bundle>.
      write('bin/codesign', '#!/bin/bash\n[[ "$*" == "-d --entitlements - --xml "* ]] || exit 9\ncat "${!#}/signature"\n')
      chmodSync(join(root, 'bin/codesign'), 0o755)
    }
    const withWidgets = { info: { OpenSlateAppGroup: GROUP }, claims: appClaims(false, GROUP) }
    const run = (widgets: string, id = 'com.openslate.app') => check(`check_signed_extensions OpenSlate.app ${id} signed.entitlements .`, { widgets })

    it('passes without widgets and without the flag', () => {
      app()
      expect(run('0')).toBe('')
    })

    it('passes with widgets and the flag', () => {
      app(withWidgets)
      extension()
      expect(run('1')).toBe('')
    })

    it('without the flag: no extension (also none left from an earlier build), no key and no group', () => {
      app()
      extension()
      expect(run('0')).toMatch(/contains OpenSlateWidgets\.appex.*delete the build folder \/builds\/dd and/)
      rmSync(join(root, 'OpenSlate.app/PlugIns'), { recursive: true })
      app({ info: withWidgets.info })
      expect(run('0')).toMatch(/names an App Group/)
      app({ claims: withWidgets.claims })
      expect(run('0')).toMatch(/the signed app claims an App Group/)
    })

    it('with the flag: exactly the one extension', () => {
      app(withWidgets)
      expect(run('1')).toMatch(/PlugIns has ''; expected exactly 'OpenSlateWidgets\.appex'/)
      extension()
      write('OpenSlate.app/PlugIns/Other.appex/Info.plist', plist({}))
      expect(run('1')).toMatch(/has 'OpenSlateWidgets\.appex Other\.appex|has 'Other\.appex OpenSlateWidgets\.appex/)
    })

    it.each<[string, Parameters<typeof app>[0], Parameters<typeof extension>[0], RegExp]>([
      ['no group in the app', { ...withWidgets, claims: appClaims(false) }, {}, /the signed app has no com\.apple\.security/],
      ['a second group in the app', { ...withWidgets, claims: { [GROUPS]: [GROUP, 'group.x'] } }, {}, /expected exactly/],
      ['no key in the app', { ...withWidgets, info: {} }, {}, /OpenSlate\.app does not name group/],
      ['another key in the widgets', withWidgets, { info: { OpenSlateAppGroup: 'group.x' } }, /OpenSlateWidgets\.appex does not name group/],
      ['another identifier', withWidgets, { info: { CFBundleIdentifier: 'com.openslate.app.other' } }, /expected com\.openslate\.app\.widgets/],
      ['another version', withWidgets, { info: { CFBundleShortVersionString: '1.0.1' } }, /CFBundleShortVersionString '1\.0\.0' and OpenSlateWidgets '1\.0\.1'/],
      ['another build number', withWidgets, { info: { CFBundleVersion: '1' } }, /must be equal/],
      ['no group in the widgets', withWidgets, { claims: { [PROTECTION]: 'NSFileProtectionComplete' } }, /the signed OpenSlateWidgets has no com\.apple\.security/],
      ['no Data Protection', withWidgets, { claims: { [GROUPS]: [GROUP] } }, /default-data-protection/],
      ['iCloud in the widgets', withWidgets, { claims: { ...widgetClaims(GROUP), ...ICLOUD } }, /claims iCloud or push/],
      ['push in the widgets', withWidgets, { claims: { ...widgetClaims(GROUP), 'aps-environment': 'production' } }, /claims iCloud or push/],
    ])('with the flag: fails with %s', (_name, ofApp, ofExtension, error) => {
      app(ofApp)
      extension(ofExtension)
      expect(run('1')).toMatch(error)
    })

    it('a fork is checked with its own names', () => {
      const group = 'group.com.example.fork'
      app({ info: { OpenSlateAppGroup: group }, claims: appClaims(false, group) })
      extension({ info: { CFBundleIdentifier: 'com.example.fork.widgets', OpenSlateAppGroup: group }, claims: widgetClaims(group) })
      expect(run('1', 'com.example.fork')).toBe('')
      expect(run('1')).toMatch(/expected exactly/)
    })

    it('fails when codesign cannot read the extension', () => {
      app(withWidgets)
      extension()
      rmSync(join(root, APPEX, 'signature'))
      expect(run('1')).toMatch(/codesign could not read the entitlements of OpenSlate\.app\/PlugIns/)
    })
  })
})
