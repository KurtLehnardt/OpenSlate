/**
 * One listening after a tap on "Speak" (docs/specs/recipe-ideas.md 5.3): the permissions, the microphone, and
 * everything that turns it off again. No React and no react-native: hooks/useListening.ts gives it the
 * app's state, and the tests give it a fake device and a fake clock.
 *
 * Nothing but `start` turns the microphone on, and only a person's tap calls it.
 */
import type { EndReason, SpeechModule } from '../../modules/openslate-speech'
import { hear, heardText, NOTHING, type Heard } from './heard'

/** Silence after the last word that ends the listening. */
export const SILENCE_MS = 3_000
/** The same before the first word: somebody still has to open the fridge. */
export const FIRST_WORD_MS = 8_000
/** The longest the microphone is on. */
export const LIMIT_MS = 30_000
/** The module has its own limit, for the case that JavaScript hangs. */
const NATIVE_LIMIT_S = LIMIT_MS / 1000 + 2
/** The module sends the last words within 2 seconds of "finish". After this nobody waits any longer. */
const LAST_WORDS_MS = 3_000
/** After a permission question iOS needs a moment before the app counts as active again. */
const CLEAR_WAIT_MS = 1_500
const CLEAR_STEP_MS = 100
const MAX_HINTS = 100

export type ListeningState =
  | { at: 'idle' }
  /** The questions of iOS, and VoiceOver's sentence. The microphone is off. */
  | { at: 'starting' }
  | { at: 'listening'; text: string }
  /** The microphone is off, the last words are still to come. */
  | { at: 'finishing'; text: string }
  | { at: 'heard'; text: string }
  | { at: 'refused'; what: 'microphone' | 'speech'; restricted: boolean }
  | { at: 'failed'; why: 'call' | 'dictation' | 'covered' | 'error' }

/** Why a listening ends from outside: `inactive` is Control Center, a call or the app switcher, `covered` the screensaver or a sheet. */
export type Interruption = 'inactive' | 'background' | 'covered'

export interface ListeningDeps {
  speech: SpeechModule
  onChange: (state: ListeningState) => void
  /** The app is in front and nothing covers the screen. Asked right before the microphone goes on. */
  isClear: () => boolean
  /** Said to VoiceOver before the microphone goes on, so that it is not heard as speech. Resolves when it was said. */
  sayFirst: () => Promise<void>
  /** Food names that make recognition better. */
  hints: () => readonly string[]
  onError: (error: unknown, op: string) => void
}

export interface Listening {
  start(): void
  /** "Done". Before the microphone is on it is "Cancel". */
  done(): void
  interrupt(by: Interruption): void
  /** The person does not want it any more, neither the listening nor what was heard. */
  leave(): void
  /** The person left the screen: the microphone goes off and its words are forgotten. A result stays. */
  leaveIfListening(): void
}

/** `id`s are never used twice, also not by two screens: an event that comes late belongs to nobody. */
let lastId = 0

export function createListening(deps: ListeningDeps): Listening {
  const { speech } = deps
  let state: ListeningState = { at: 'idle' }
  /** The listening that counts. An answer for another one is thrown away. */
  let id = 0
  let heard: Heard = NOTHING
  let silence: ReturnType<typeof setTimeout> | undefined
  let limit: ReturnType<typeof setTimeout> | undefined
  let events: Array<{ remove(): void }> = []

  const set = (next: ListeningState) => {
    state = next
    deps.onChange(next)
  }
  const call = (op: string, made: Promise<unknown>) => void made.catch((error: unknown) => deps.onError(error, op))

  /** Forget this listening. Whatever still comes for it is late. */
  const release = () => {
    id = 0
    clearTimeout(silence)
    clearTimeout(limit)
    for (const event of events) event.remove()
    events = []
  }
  /** The microphone is off, or goes off with this. */
  const settle = (next: ListeningState) => {
    release()
    set(next)
  }
  const withWords = (): ListeningState => ({ at: 'heard', text: heardText(heard) })

  /** The microphone goes off now. The last words may take a moment. */
  const finish = () => {
    if (state.at !== 'listening') return
    const mine = id
    clearTimeout(silence)
    clearTimeout(limit)
    set({ at: 'finishing', text: heardText(heard) })
    limit = setTimeout(() => {
      call('cancel', speech.cancelAsync(mine))
      settle(withWords())
    }, LAST_WORDS_MS)
    speech.finishAsync(mine).catch((error: unknown) => {
      deps.onError(error, 'finish')
      if (id !== mine) return
      call('cancel', speech.cancelAsync(mine))
      settle(withWords())
    })
  }
  const waitForSilence = (ms: number) => {
    clearTimeout(silence)
    silence = setTimeout(finish, ms)
  }

  const onText = (text: string, ended: boolean) => {
    const before = heardText(heard)
    heard = hear(heard, text, ended)
    const now = heardText(heard)
    if (now === before) return
    if (state.at === 'listening') waitForSilence(SILENCE_MS)
    if (state.at === 'listening' || state.at === 'finishing') set({ at: state.at, text: now })
  }
  const onEnd = (reason: EndReason) => {
    const nothing = heardText(heard) === ''
    if (nothing && reason === 'dictationOff') settle({ at: 'failed', why: 'dictation' })
    else if (nothing && reason === 'failed') settle({ at: 'failed', why: 'error' })
    else settle(withWords())
  }

  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  async function untilClear(): Promise<boolean> {
    for (let waited = 0; !deps.isClear(); waited += CLEAR_STEP_MS) {
      if (waited >= CLEAR_WAIT_MS) return false
      await wait(CLEAR_STEP_MS)
    }
    return true
  }

  async function begin(mine: number): Promise<void> {
    const allowed = await speech.requestPermissionsAsync()
    if (id !== mine) return
    for (const what of ['microphone', 'speech'] as const) {
      if (allowed[what] !== 'granted') return settle({ at: 'refused', what, restricted: allowed[what] === 'restricted' })
    }
    await deps.sayFirst()
    const clear = await untilClear()
    if (id !== mine) return
    // The person allowed it and waits. Without a word they would talk to a microphone that is off.
    if (!clear) return settle({ at: 'failed', why: 'covered' })

    events = [
      speech.addListener('onSpeechText', (e) => {
        if (e.id === mine && id === mine) onText(e.text, e.ended)
      }),
      speech.addListener('onSpeechEnd', (e) => {
        if (e.id === mine && id === mine) onEnd(e.reason)
      }),
    ]
    const started = await speech.startAsync(mine, deps.hints().slice(0, MAX_HINTS), NATIVE_LIMIT_S)
    if (id !== mine) {
      // Somebody left while the microphone was going on. The module may have missed the first cancel.
      call('cancel', speech.cancelAsync(mine))
      return
    }
    if (started !== 'listening') {
      if (started === 'notAllowed') return settle({ at: 'refused', what: 'speech', restricted: false })
      return settle({ at: 'failed', why: started === 'busy' ? 'call' : 'error' })
    }
    set({ at: 'listening', text: heardText(heard) })
    limit = setTimeout(finish, LIMIT_MS)
    waitForSilence(heardText(heard) === '' ? FIRST_WORD_MS : SILENCE_MS)
    // The screen may have been covered while the microphone was going on.
    if (!deps.isClear()) interrupt('covered')
  }

  const isOn = () => state.at === 'starting' || state.at === 'listening' || state.at === 'finishing'
  const leave = () => {
    if (state.at !== 'idle') drop({ at: 'idle' })
  }
  const drop = (next: ListeningState) => {
    const mine = id
    settle(next)
    if (mine !== 0) call('cancel', speech.cancelAsync(mine))
  }

  const interrupt = (by: Interruption) => {
    // The questions of iOS make the app inactive themselves.
    if (state.at === 'starting' && by !== 'inactive') drop({ at: 'idle' })
    if (state.at === 'listening' || state.at === 'finishing') drop(withWords())
  }

  return {
    start() {
      if (isOn()) return
      const mine = (id = ++lastId)
      heard = NOTHING
      set({ at: 'starting' })
      begin(mine).catch((error: unknown) => {
        deps.onError(error, 'start')
        if (id === mine) drop({ at: 'failed', why: 'error' })
      })
    },
    done() {
      if (state.at === 'starting') drop({ at: 'idle' })
      else finish()
    },
    interrupt,
    leave,
    leaveIfListening() {
      if (isOn()) leave()
    },
  }
}
