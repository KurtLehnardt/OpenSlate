import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Speech never leaves the device, and audio is never stored (docs/specs/recipe-ideas.md, sections 5.3 and 9.5). iOS sends
 * audio to Apple's servers unless a request demands recognition on the device, and nothing at run time
 * would show it. So this reads the source: every request is made in one place with the flag set, and
 * recognition starts in one place behind the check.
 */
const APP = join(import.meta.dirname, '../..')
const LISTENER = 'modules/openslate-speech/ios/OnDeviceListener.swift'

function filesBelow(dir: string, wanted: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === 'Pods' || name === 'build') return []
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesBelow(path, wanted) : wanted.test(name) ? [path] : []
  })
}

/** Without comments, so that a sentence about a call is not one. */
const codeOf = (path: string): string => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')

/** The body of the function whose declaration contains `start`, by its braces. */
function bodyOf(code: string, start: string): string {
  const from = code.indexOf(start)
  expect(from, start).toBeGreaterThan(-1)
  let depth = 0
  for (let i = code.indexOf('{', from); i < code.length; i++) {
    if (code[i] === '{') depth++
    if (code[i] === '}' && --depth === 0) return code.slice(from, i + 1)
  }
  throw new Error(`${start} has no end`)
}
const count = (code: string, wanted: RegExp): number => [...code.matchAll(wanted)].length

const swift = filesBelow(join(APP, 'modules'), /\.(swift|m|mm|h)$/).map((path) => ({ file: relative(APP, path), code: codeOf(path) }))
const listener = swift.find((s) => s.file === LISTENER)!.code

describe('speech recognition stays on the device', () => {
  it('only one native file uses the Speech framework', () => {
    const using = swift.filter((s) => /\bimport Speech\b|\bSF[A-Z]\w*Recogni|SpeechAnalyzer|SpeechTranscriber|DictationTranscriber/.test(s.code))
    expect(using.map((s) => s.file)).toEqual([LISTENER])
  })

  it('every request is made in one function, which demands recognition on the device', () => {
    expect(count(listener, /RecognitionRequest\s*\(/g)).toBe(1)
    const make = bodyOf(listener, 'func makeRequest(')
    expect(make).toMatch(/let request = SFSpeechAudioBufferRecognitionRequest\(\)\s*request\.requiresOnDeviceRecognition = true\s/)
    expect(make.match(/\breturn\b.*/g)).toEqual(['return request'])
  })

  it('nothing turns the flag off again, and nothing claims support that the device does not report', () => {
    expect(listener.match(/requiresOnDeviceRecognition\s*=[^=].*/g)).toEqual(['requiresOnDeviceRecognition = true'])
    expect(listener).not.toMatch(/supportsOnDeviceRecognition\s*=[^=]/)
    expect(listener).not.toMatch(/setValue\(|perform\(|NSSelectorFromString|#selector/)
  })

  it('recognition starts in one place, right behind the check of both', () => {
    expect(count(listener, /\.recognitionTask\b/g)).toBe(1)
    expect(bodyOf(listener, 'func beginRecognition(')).toMatch(
      /guard recognizer\.supportsOnDeviceRecognition && request\.requiresOnDeviceRecognition else \{ return false \}\s*listening\.task = recognizer\.recognitionTask\(with: request\)/,
    )
  })

  it('a recogniser that needs a server is never handed out', () => {
    expect(count(listener, /SFSpeechRecognizer\(/g)).toBe(1)
    expect(bodyOf(listener, 'func onDeviceRecognizer(')).toMatch(/recognizer\.supportsOnDeviceRecognition\s*else \{ continue \}\s*return recognizer/)
    expect(bodyOf(listener, 'func isSupported(')).toContain('return Self.onDeviceRecognizer() != nil')
  })

  it('audio goes into the request and nowhere else', () => {
    expect(count(listener, /installTap\(/g)).toBe(1)
    expect(bodyOf(listener, 'input.installTap(').replace(/\s+/g, ' ')).toBe(
      'input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in request.append(buffer) }',
    )
    for (const { file, code } of swift.filter((s) => s.file.startsWith('modules/openslate-speech/'))) {
      expect(code, file).not.toMatch(/AVAudioRecorder|AVAudioFile|ExtAudioFile|AVAssetWriter|FileManager|FileHandle|\.write\(|URLSession|URLRequest|\bNW[A-Z]|UserDefaults|print\(|NSLog|os_log|Logger/)
    }
  })

  it('the words are not written to a log', () => {
    expect(listener.match(/formattedString/g)).toHaveLength(1)
    expect(listener).toMatch(/onText\?\(listening\.id, result\.bestTranscription\.formattedString, ended\)/)
  })

  it('the app has no other speech package', () => {
    const { dependencies, devDependencies } = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')) as Record<string, Record<string, string>>
    const names = Object.keys({ ...dependencies, ...devDependencies })
    expect(names.filter((n) => /speech|voice|whisper|dictation|expo-av$|expo-audio/i.test(n))).toEqual([])
  })
})

describe('the microphone goes off', () => {
  const watch = bodyOf(listener, 'private func watch(')

  it.each([
    'UIApplication.willResignActiveNotification',
    'UIApplication.didEnterBackgroundNotification',
    'AVAudioSession.interruptionNotification',
    'AVAudioSession.didBecomeInactiveNotification',
    'AVAudioSession.mediaServicesWereResetNotification',
    '.AVAudioEngineConfigurationChange',
  ])('on %s', (name) => expect(watch).toContain(`observe(listening, ${name}`))

  it('at the time limit, on Done, on cancel and when the module goes', () => {
    expect(bodyOf(listener, 'func start(')).toMatch(/asyncAfter\(deadline: \.now\(\) \+ limit\)[\s\S]*wrapUp\(listening, reason: \.limit\)/)
    expect(bodyOf(listener, 'func finish(')).toContain('wrapUp(listening, reason: .finished)')
    expect(bodyOf(listener, 'func cancel(')).toContain('close(listening)')
    expect(bodyOf(listener, 'func wrapUp(')).toContain('microphoneOff(listening)')
    expect(bodyOf(listener, 'func close(')).toContain('microphoneOff(listening)')
    const module = codeOf(join(APP, 'modules/openslate-speech/ios/OpenSlateSpeechModule.swift'))
    expect(bodyOf(module, 'OnDestroy')).toContain('listener.cancelAll()')
  })

  it('and the audio session goes back to what it was, also when the start fails', () => {
    expect(bodyOf(listener, 'func microphoneOff(')).toMatch(/removeTap\(onBus: 0\)[\s\S]*engine\.stop\(\)[\s\S]*giveBackAudioSession\(\)/)
    const giveBack = bodyOf(listener, 'func giveBackAudioSession(')
    expect(giveBack).toContain('setActive(false, options: .notifyOthersOnDeactivation)')
    expect(giveBack).toContain('setCategory(before.category, mode: before.mode, policy: before.policy, options: before.options)')
    // Every way out of `start` after the session was taken gives it back, itself or through close().
    const after = bodyOf(listener, 'func start(').split('try takeAudioSession()')[1]
    const exits = [...after.matchAll(/([^\n]*)\n([^\n]*)\n\s*return (?:Self\.isBusy|\.failed|\.notOnDevice)/g)]
    expect(exits).toHaveLength(4)
    for (const [exit] of exits) expect(exit).toMatch(/giveBackAudioSession\(\)|close\(listening\)/)
  })

  it('starting never shows a permission question', () => {
    expect(bodyOf(listener, 'func start(')).not.toMatch(/request(Record)?(Permission|Authorization)/)
    expect(bodyOf(listener, 'func isSupported(')).not.toMatch(/request/)
  })
})
