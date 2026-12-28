import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Speech never leaves the device, and audio is never stored (docs/specs/recipe-ideas.md, sections 5.3 and 9.5). iOS sends
 * audio to Apple's servers unless a request demands recognition on the device, and nothing at run time
 * would show it. So this reads the source: every request is made in one place with the flag set, and
 * recognition starts in one place behind the check.
 */
const APP = join(import.meta.dirname, '../..')
const LISTENER = 'modules/openslate-speech/ios/OnDeviceListener.swift'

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

const swift = (readdirSync(join(APP, 'modules'), { recursive: true }) as string[])
  .filter((name) => /\.(swift|m|mm|h)$/.test(name) && !/(^|\/)(node_modules|Pods|build)\//.test(name))
  .map((name) => ({ file: `modules/${name}`, code: codeOf(join(APP, 'modules', name)) }))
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

/** On one line, so that only the words count. */
const flat = (code: string): string => code.replace(/\s+/g, ' ').trim()

describe('the microphone goes off', () => {
  const watch = flat(bodyOf(listener, 'private func watch('))

  // The notification, and what its closure answers: nil would mean that the microphone stays on.
  it.each([
    ['UIApplication.willResignActiveNotification', ') { _ in .background }'],
    ['UIApplication.didEnterBackgroundNotification', ') { _ in .background }'],
    ['AVAudioSession.mediaServicesWereResetNotification', ') { _ in .interrupted }'],
    [
      'AVAudioSession.interruptionNotification',
      ') { note in let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt return type == AVAudioSession.InterruptionType.began.rawValue ? .interrupted : nil }',
    ],
    ['.AVAudioEngineConfigurationChange', ', object: listening.engine) { [weak listening] _ in listening?.engine.isRunning == false ? .interrupted : nil }'],
    [
      'AVAudioSession.didBecomeInactiveNotification',
      ') { note in let context = note.userInfo?[AVAudioSession.deactivationContextKey] as? AVAudioSession.DeactivationContext return context?.source == .system ? .interrupted : nil }',
    ],
  ])('on %s', (name, answer) => expect(watch).toContain(`observe(listening, ${name}${answer}`))

  it('what watches is on before the microphone, and an answer ends the listening', () => {
    const start = flat(bodyOf(listener, 'func start('))
    expect(start).toMatch(/current = listening .*installTap\(.*\} watch\(listening\) engine\.prepare\(\) do \{ try engine\.start\(\)/)
    expect(count(listener, /\bwatch\(listening\)/g)).toBe(1)
    const observe = flat(bodyOf(listener, 'private func observe('))
    expect(observe).toContain('guard let self, let listening, let reason = reason(note) else { return } self.end(listening, listening.ending ?? reason)')
    expect(observe).toContain('listening.observers.append(observer)')
    expect(flat(bodyOf(listener, 'private func end('))).toContain('guard current === listening else { return } close(listening) onEnd?(listening.id, reason)')
  })

  it('a start ends the listening before it, and none starts without a permission or in the background', () => {
    expect(flat(bodyOf(listener, 'func start('))).toContain(
      'if let old = current { close(old) } guard let recognizer = Self.onDeviceRecognizer() else { return .notOnDevice } guard Self.isAllowed() else { return .notAllowed } ' +
        'guard DispatchQueue.main.sync(execute: { UIApplication.shared.applicationState != .background }) else { return .failed } do { try takeAudioSession() }',
    )
    expect(flat(bodyOf(listener, 'func isAllowed('))).toContain('return microphone && SFSpeechRecognizer.authorizationStatus() == .authorized')
  })

  it('closing stops recognition too, and the last words have 2 seconds', () => {
    expect(flat(bodyOf(listener, 'private func close('))).toContain('microphoneOff(listening) listening.task?.cancel() listening.task = nil')
    expect(listener).toMatch(/static let lastWords: TimeInterval = 2\n/)
    expect(flat(bodyOf(listener, 'func wrapUp('))).toMatch(
      /microphoneOff\(listening\) listening\.request\.endAudio\(\) queue\.asyncAfter\(deadline: \.now\(\) \+ Self\.lastWords\) .* self\.end\(listening, reason\) \}/,
    )
  })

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
    // Off whenever this listener turned it on, so that music comes back; the settings only when nobody has changed them since.
    expect(flat(bodyOf(listener, 'func giveBackAudioSession('))).toContain(
      'if sessionIsOn { sessionIsOn = false try? session.setActive(false, options: .notifyOthersOnDeactivation) } guard session.category == .record else { return } ' +
        'try? session.setCategory(before.category, mode: before.mode, policy: before.policy, options: before.options)',
    )
    expect(flat(bodyOf(listener, 'func takeAudioSession('))).toMatch(/try session\.setActive\(true, options: \[\]\) sessionIsOn = true \}$/)
    expect(count(listener, /sessionIsOn = /g)).toBe(3)
    // Every way out of `start` after the session was taken gives it back, itself or through close().
    const after = bodyOf(listener, 'func start(').split('try takeAudioSession()')[1]
    const exits = [...after.matchAll(/([^\n]*)\n([^\n]*)\n\s*return (?:Self\.isBusy|\.failed|\.notOnDevice)/g)]
    expect(exits).toHaveLength(4)
    for (const [exit] of exits) expect(exit).toMatch(/giveBackAudioSession\(\)|close\(listening\)/)
  })

  it('a microphone that Screen Time blocks is "restricted", and nothing else of the camera framework is used', () => {
    expect(flat(bodyOf(listener, 'func refusedMicrophone('))).toContain('return AVCaptureDevice.authorizationStatus(for: .audio) == .restricted ? "restricted" : "denied"')
    expect(flat(bodyOf(listener, 'func requestPermissions('))).toContain('guard allowed else { done(refusedMicrophone(), "undetermined") return }')
    expect(count(listener, /\bAVCapture\w*/g)).toBe(1)
  })

  it('starting never shows a permission question', () => {
    expect(bodyOf(listener, 'func start(')).not.toMatch(/request(Record)?(Permission|Authorization)/)
    expect(bodyOf(listener, 'func isSupported(')).not.toMatch(/request/)
  })
})
