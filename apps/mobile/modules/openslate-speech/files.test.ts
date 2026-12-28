import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** The native files must be in git and named as autolinking expects. See openslate-text-recognition/files.test.ts. */
const MODULE_DIR = join(import.meta.dirname)
const REQUIRED = [
  'expo-module.config.json',
  'index.ts',
  'ios/OpenSlateSpeech.podspec',
  'ios/OpenSlateSpeechModule.swift',
  'ios/OnDeviceListener.swift',
]
const read = (file: string): string => readFileSync(join(MODULE_DIR, file), 'utf8')

function trackedFiles(): string[] | null {
  try {
    const out = execFileSync('git', ['ls-files', '--', '.'], { cwd: MODULE_DIR, encoding: 'utf8' })
    return out.split('\n').filter(Boolean)
  } catch {
    return null // not a git checkout (an exported tarball)
  }
}

describe('openslate-speech native files', () => {
  it.each(REQUIRED)('%s is on disk', (file) => {
    expect(existsSync(join(MODULE_DIR, file)), file).toBe(true)
  })

  it('every required file is tracked by git (not hidden by a .gitignore rule)', () => {
    const tracked = trackedFiles()
    if (tracked === null) return
    for (const file of REQUIRED) expect(tracked, `${file} is not in git`).toContain(file)
  })

  it('the module config names the Swift module class that exists', () => {
    const config = JSON.parse(read('expo-module.config.json')) as { apple: { modules: string[] } }
    expect(read('ios/OpenSlateSpeechModule.swift')).toContain('class OpenSlateSpeechModule: Module')
    expect(config.apple.modules).toEqual(['OpenSlateSpeechModule'])
  })

  it('both sides have the same functions, events and answers', () => {
    const swift = read('ios/OpenSlateSpeechModule.swift')
    const listener = read('ios/OnDeviceListener.swift')
    const js = read('index.ts')
    const functions = [...swift.matchAll(/AsyncFunction\("(\w+)"\)/g)].map((m) => m[1])
    expect(functions.sort()).toEqual(['cancelAsync', 'finishAsync', 'isSupportedAsync', 'requestPermissionsAsync', 'startAsync'])
    for (const name of functions) expect(js).toContain(`${name}(`)
    expect(swift).toContain('Events("onSpeechText", "onSpeechEnd")')
    const cases = (name: string) =>
      [...(listener.match(new RegExp(`enum ${name}: String \\{([^}]*)\\}`))?.[1] ?? '').matchAll(/case (\w+)/g)].map((m) => m[1])
    const union = (name: string) => [...(js.match(new RegExp(`type ${name} = (.*)`))?.[1] ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1])
    for (const name of ['StartResult', 'EndReason']) {
      expect(cases(name).length).toBeGreaterThan(3)
      expect(union(name)).toEqual(cases(name))
    }
  })
})
