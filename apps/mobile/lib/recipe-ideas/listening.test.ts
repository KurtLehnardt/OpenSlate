import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSpeech } from '../../components/testing/fake-speech'
import type { SpeechPermissions, StartResult } from '../../modules/openslate-speech'
import { createListening, FIRST_WORD_MS, LIMIT_MS, SILENCE_MS, type Interruption, type ListeningState } from './listening'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

function setUp(device: Partial<FakeSpeech> = {}) {
  const speech = Object.assign(new FakeSpeech(), device)
  const states: ListeningState[] = []
  const errors: string[] = []
  const app = { clear: true, sayFirst: async (): Promise<void> => {} }
  const listening = createListening({
    speech,
    onChange: (s) => states.push(s),
    isClear: () => app.clear,
    sayFirst: () => app.sayFirst(),
    hints: () => ['spinach', 'half and half'],
    onError: (_, op) => errors.push(op),
  })
  return { speech, states, errors, app, listening, now: () => states[states.length - 1] }
}
type Set = ReturnType<typeof setUp>

async function listeningTo(text = '', device: Partial<FakeSpeech> = {}): Promise<Set> {
  const s = setUp(device)
  s.listening.start()
  await pass(0)
  expect(s.now().at).toBe('listening')
  if (text !== '') s.speech.say(text)
  return s
}
/** The microphone is off, nobody listens to events, and no timer is left that could do anything. */
async function isOver({ speech, states }: Set) {
  expect(speech.microphone).toBeNull()
  expect(speech.listeners).toBe(0)
  const before = states.length
  await pass(LIMIT_MS * 2)
  expect(states).toHaveLength(before)
}

describe('starting', () => {
  it('nothing happens before start: no question, no microphone', async () => {
    const { speech } = setUp()
    await pass(LIMIT_MS)
    expect(speech.calls).toEqual([])
  })

  it('asks, then turns the microphone on, with hints and a limit of its own', async () => {
    const s = await listeningTo()
    expect(s.speech.calls).toEqual(['ask', 'start'])
    expect(s.speech.hints).toEqual(['spinach', 'half and half'])
    expect(s.speech.limitSeconds * 1000).toBeGreaterThan(LIMIT_MS)
    expect(s.speech.limitSeconds * 1000).toBeLessThanOrEqual(LIMIT_MS + 5000)
  })

  it('a second tap while it is starting or listening does nothing', async () => {
    const s = setUp()
    s.listening.start()
    s.listening.start()
    await pass(0)
    s.listening.start()
    await pass(0)
    expect(s.speech.calls).toEqual(['ask', 'start'])
  })

  it.each<[string, SpeechPermissions, ListeningState]>([
    ['microphone', { microphone: 'denied', speech: 'undetermined' }, { at: 'refused', what: 'microphone', restricted: false }],
    ['speech recognition', { microphone: 'granted', speech: 'denied' }, { at: 'refused', what: 'speech', restricted: false }],
    ['speech recognition, by Screen Time', { microphone: 'granted', speech: 'restricted' }, { at: 'refused', what: 'speech', restricted: true }],
    ['speech recognition, unanswered', { microphone: 'granted', speech: 'undetermined' }, { at: 'refused', what: 'speech', restricted: false }],
  ])('without permission for %s the microphone stays off', async (_, permissions, expected) => {
    const s = setUp({ permissions })
    s.listening.start()
    await pass(0)
    expect(s.now()).toEqual(expected)
    expect(s.speech.calls).toEqual(['ask'])
    await isOver(s)
  })

  it.each<[StartResult, ListeningState]>([
    ['busy', { at: 'failed', why: 'call' }],
    ['failed', { at: 'failed', why: 'error' }],
    ['notOnDevice', { at: 'failed', why: 'error' }],
    ['notAllowed', { at: 'refused', what: 'speech', restricted: false }],
  ])('the module answers %s', async (startResult, expected) => {
    const s = setUp({ startResult })
    s.listening.start()
    await pass(0)
    expect(s.now()).toEqual(expected)
    await isOver(s)
    // And the next tap tries again.
    s.speech.startResult = 'listening'
    s.listening.start()
    await pass(0)
    expect(s.now().at).toBe('listening')
  })

  it('a module that throws ends in a message', async () => {
    const s = setUp({ requestPermissionsAsync: () => Promise.reject(new Error('gone')) })
    s.listening.start()
    await pass(0)
    expect(s.now()).toEqual({ at: 'failed', why: 'error' })
    expect(s.errors).toEqual(['start'])
    await isOver(s)
  })

  it('the microphone waits until VoiceOver has finished its sentence', async () => {
    const s = setUp()
    let said = () => {}
    s.app.sayFirst = () => new Promise((resolve) => (said = resolve))
    s.listening.start()
    await pass(5000)
    expect(s.speech.calls).toEqual(['ask'])
    said()
    await pass(0)
    expect(s.speech.microphone).not.toBeNull()
  })

  it('after a permission question the app may need a moment to be active again', async () => {
    const s = setUp()
    s.app.clear = false
    s.listening.start()
    await pass(300)
    expect(s.speech.calls).toEqual(['ask'])
    s.app.clear = true
    await pass(200)
    expect(s.now().at).toBe('listening')
  })

  it('the microphone stays off when the app does not come back or the screen is covered, and that is said', async () => {
    const s = setUp()
    s.app.clear = false
    s.listening.start()
    await pass(1400)
    expect(s.now()).toEqual({ at: 'starting' })
    await pass(200)
    expect(s.now()).toEqual({ at: 'failed', why: 'covered' })
    expect(s.speech.calls).not.toContain('start')
    await isOver(s)
  })
})

describe('leaving while it starts', () => {
  const leaveDuring = async (s: Set, answer: () => void, leave: () => void = s.listening.leave) => {
    s.listening.start()
    await pass(0)
    leave()
    answer()
    await pass(0)
    expect(s.now()).toEqual({ at: 'idle' })
    await isOver(s)
  }

  it('the permission question is answered after the person left', async () => {
    let answer = (_: SpeechPermissions) => {}
    const s = setUp({ permissions: new Promise((resolve) => (answer = resolve)) })
    await leaveDuring(s, () => answer({ microphone: 'granted', speech: 'granted' }))
    expect(s.speech.calls).not.toContain('start')
  })

  it('a refusal that comes after the person left is no message', async () => {
    let answer = (_: SpeechPermissions) => {}
    const s = setUp({ permissions: new Promise((resolve) => (answer = resolve)) })
    await leaveDuring(s, () => answer({ microphone: 'denied', speech: 'undetermined' }))
  })

  it.each(['background', 'covered'] as const)('%s counts as leaving', async (by) => {
    let answer = (_: SpeechPermissions) => {}
    const s = setUp({ permissions: new Promise((resolve) => (answer = resolve)) })
    await leaveDuring(s, () => answer({ microphone: 'granted', speech: 'granted' }), () => s.listening.interrupt(by))
    expect(s.speech.calls).not.toContain('start')
  })

  it('but the question itself makes the app inactive, and that does not', async () => {
    let answer = (_: SpeechPermissions) => {}
    const s = setUp({ permissions: new Promise((resolve) => (answer = resolve)) })
    s.listening.start()
    await pass(0)
    s.listening.interrupt('inactive')
    answer({ microphone: 'granted', speech: 'granted' })
    await pass(0)
    expect(s.now().at).toBe('listening')
  })

  it('the microphone goes on after the person left, and off again', async () => {
    let answer = (_: StartResult) => {}
    const s = setUp({ startResult: new Promise((resolve) => (answer = resolve)) })
    await leaveDuring(s, () => answer('listening'))
    expect(s.speech.calls).toEqual(['ask', 'start', 'cancel', 'cancel'])
  })

  it('VoiceOver is still speaking when the person taps Cancel', async () => {
    let said = () => {}
    const s = setUp()
    s.app.sayFirst = () => new Promise((resolve) => (said = resolve))
    await leaveDuring(s, () => said(), s.listening.done)
    expect(s.speech.calls).not.toContain('start')
  })

  it('the screen is covered while the microphone goes on', async () => {
    let answer = (_: StartResult) => {}
    const s = setUp({ startResult: new Promise((resolve) => (answer = resolve)) })
    s.listening.start()
    await pass(0)
    s.app.clear = false
    answer('listening')
    await pass(0)
    expect(s.now()).toEqual({ at: 'heard', text: '' })
    await isOver(s)
  })
})

describe('what stops it', () => {
  it('Done: the microphone goes off, and the last words are kept', async () => {
    const s = await listeningTo('eggs', { lastWords: 'eggs, no milk' })
    s.listening.done()
    expect(s.speech.microphone).toBeNull()
    await pass(0)
    expect(s.now()).toEqual({ at: 'heard', text: 'eggs, no milk' })
    await isOver(s)
  })

  it('Done, and the recogniser never answers: what was heard is kept', async () => {
    const s = await listeningTo('eggs', { lastWords: null })
    s.listening.done()
    await pass(2900)
    expect(s.now()).toEqual({ at: 'finishing', text: 'eggs' })
    await pass(200)
    expect(s.now()).toEqual({ at: 'heard', text: 'eggs' })
    // The recogniser is told that nobody waits any longer.
    expect(s.speech.calls).toEqual(['ask', 'start', 'finish', 'cancel'])
    await isOver(s)
  })

  it('Done fails after the person left and speaks again: the new listening goes on', async () => {
    let fail = () => {}
    const s = await listeningTo('eggs', { finishAsync: () => new Promise((_, reject) => (fail = () => reject(new Error('gone')))) })
    s.listening.done()
    s.listening.leave()
    s.listening.start()
    await pass(0)
    s.speech.say('rice')
    fail()
    await pass(0)
    expect(s.now()).toEqual({ at: 'listening', text: 'rice' })
    expect(s.speech.microphone).not.toBeNull()
    s.listening.leave()
    await isOver(s)
  })

  it('Done, and the module fails', async () => {
    const s = await listeningTo('eggs', { finishAsync: () => Promise.reject(new Error('gone')) })
    s.listening.done()
    await pass(0)
    expect(s.now()).toEqual({ at: 'heard', text: 'eggs' })
    expect(s.errors).toEqual(['finish'])
    await isOver(s)
  })

  it('3 seconds of silence after the last word', async () => {
    const s = await listeningTo('eggs')
    await pass(SILENCE_MS - 100)
    s.speech.say('eggs, no milk')
    await pass(SILENCE_MS - 100)
    expect(s.now().at).toBe('listening')
    // The same text again is no new word.
    s.speech.say('eggs, no milk')
    await pass(200)
    expect(s.now()).toEqual({ at: 'heard', text: 'eggs, no milk' })
    await isOver(s)
  })

  it('8 seconds without a first word', async () => {
    const s = await listeningTo()
    await pass(FIRST_WORD_MS - 100)
    expect(s.now().at).toBe('listening')
    await pass(200)
    expect(s.now()).toEqual({ at: 'heard', text: '' })
    await isOver(s)
  })

  it('30 seconds, however much is said', async () => {
    const s = await listeningTo()
    let text = 'eggs'
    for (let t = 0; t < LIMIT_MS - 1000; t += 1000) {
      s.speech.say((text += ' rice'))
      await pass(1000)
    }
    expect(s.now().at).toBe('listening')
    s.speech.say((text += ' rice'))
    await pass(1100)
    expect(s.now()).toEqual({ at: 'heard', text })
    await isOver(s)
  })

  it.each<Interruption>(['inactive', 'background', 'covered'])('%s: at once, and what was heard is kept', async (by) => {
    const s = await listeningTo('eggs')
    s.listening.interrupt(by)
    expect(s.now()).toEqual({ at: 'heard', text: 'eggs' })
    expect(s.speech.calls).toEqual(['ask', 'start', 'cancel'])
    await isOver(s)
  })

  it('an interruption while the last words are awaited', async () => {
    const s = await listeningTo('eggs', { lastWords: null })
    s.listening.done()
    s.listening.interrupt('background')
    expect(s.now()).toEqual({ at: 'heard', text: 'eggs' })
    await isOver(s)
  })

  it('leaving the screen: at once, and the words are forgotten', async () => {
    const s = await listeningTo('eggs')
    s.listening.leave()
    expect(s.now()).toEqual({ at: 'idle' })
    await isOver(s)
  })

  it('another screen on top stops the microphone, but a result that is still to be checked stays', async () => {
    const s = await listeningTo('eggs')
    s.listening.leaveIfListening()
    expect(s.now()).toEqual({ at: 'idle' })
    await isOver(s)
    s.listening.start()
    await pass(0)
    s.speech.say('rice')
    s.listening.done()
    await pass(0)
    s.listening.leaveIfListening()
    expect(s.now()).toEqual({ at: 'heard', text: 'rice' })
  })

  it.each(['interrupted', 'background', 'limit', 'finished', 'failed', 'dictationOff'] as const)('iOS ends it (%s) after words were heard', async (reason) => {
    const s = await listeningTo('eggs')
    s.speech.stopItself(reason)
    expect(s.now()).toEqual({ at: 'heard', text: 'eggs' })
    await isOver(s)
  })

  it.each([
    ['dictationOff', { at: 'failed', why: 'dictation' }],
    ['failed', { at: 'failed', why: 'error' }],
    ['finished', { at: 'heard', text: '' }],
    ['interrupted', { at: 'heard', text: '' }],
  ] as const)('iOS ends it (%s) before a word was heard', async (reason, expected) => {
    const s = await listeningTo()
    s.speech.stopItself(reason)
    expect(s.now()).toEqual(expected)
    await isOver(s)
  })
})

describe('words', () => {
  it('survive a pause after which the recogniser starts again', async () => {
    const s = await listeningTo()
    s.speech.say('eggs no milk', true)
    s.speech.say('spinach')
    expect(s.now()).toEqual({ at: 'listening', text: 'eggs no milk, spinach' })
  })

  it('of an earlier listening are not mixed into the next one', async () => {
    const s = await listeningTo('eggs')
    const old = s.speech.microphone!
    s.listening.done()
    await pass(0)
    s.listening.start()
    await pass(0)
    expect(s.now()).toEqual({ at: 'listening', text: '' })
    s.speech.emitText(old, 'old words')
    s.speech.emitEnd(old, 'finished')
    expect(s.now()).toEqual({ at: 'listening', text: '' })
    s.speech.say('rice')
    expect(s.now()).toEqual({ at: 'listening', text: 'rice' })
  })
})
