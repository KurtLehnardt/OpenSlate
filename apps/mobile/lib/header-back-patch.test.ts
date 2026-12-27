import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * react-native-screens 4.16.0 disables the native back button while a screen is popped and, when the screen below hides
 * its header (ours: the tabs), never enables it again: from the second push on, a tap on Back does nothing on iOS 26 and
 * later (issue #481, software-mansion/react-native-screens#3294; gone in 4.17). This guard fails if the patch, its
 * registration or its content goes away. Remove both once the dependency is 4.17 or later.
 */
const ROOT = join(import.meta.dirname, '..', '..', '..')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')
const PATCH = 'patches/react-native-screens@4.16.0.patch'
const DISABLE = 'button.userInteractionEnabled = false;'

describe('react-native-screens back button patch', () => {
  it('is registered in the root package.json for the version in use', () => {
    const root = JSON.parse(read('package.json')) as { pnpm?: { patchedDependencies?: Record<string, string> } }
    expect(root.pnpm?.patchedDependencies?.['react-native-screens@4.16.0']).toBe(PATCH)
    const mobile = JSON.parse(read('apps/mobile/package.json')) as { dependencies: Record<string, string> }
    expect(mobile.dependencies['react-native-screens']).toMatch(/4\.16\.0$/)
  })

  it('exists and is recorded in the lockfile, so a frozen install applies it', () => {
    expect(existsSync(join(ROOT, PATCH))).toBe(true)
    expect(read('pnpm-lock.yaml')).toMatch(/react-native-screens@4\.16\.0:\s+hash: \w+\s+path: patches\/react-native-screens@4\.16\.0\.patch/)
  })

  it('takes out the line that disables the back button', () => {
    expect(read(PATCH)).toContain(`-        ${DISABLE}`)
  })

  it('is applied to the installed module', () => {
    const source = read('node_modules/react-native-screens/ios/RNSScreenStack.mm')
    expect(source).toContain('Patched for OpenSlate')
    expect(source).not.toContain(DISABLE)
  })
})
