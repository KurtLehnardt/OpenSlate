/**
 * A stand-in for the openslate-speech module: a test answers the permission questions, says words, and sees whether the
 * microphone is on. It is as strict as the real one: one listening at a time, and events carry its id.
 */
import type { EndReason, SpeechEnd, SpeechModule, SpeechPermissions, SpeechText, StartResult } from '../../modules/openslate-speech'

export class FakeSpeech implements SpeechModule {
  supported = true
  permissions: SpeechPermissions | Promise<SpeechPermissions> = { microphone: 'granted', speech: 'granted' }
  startResult: StartResult | Promise<StartResult> = 'listening'
  /** What the recogniser still sends after "finish". Null: it never answers. */
  lastWords: string | null = ''
  /** The id that has the microphone, or null. */
  microphone: number | null = null
  readonly calls: string[] = []
  hints: string[] = []
  limitSeconds = 0
  private finishing: number | null = null
  private text = new Set<(e: SpeechText) => void>()
  private end = new Set<(e: SpeechEnd) => void>()

  isSupportedAsync = async () => this.supported
  requestPermissionsAsync = async () => {
    this.calls.push('ask')
    return this.permissions
  }
  startAsync = async (id: number, hints: string[], limitSeconds: number) => {
    this.calls.push('start')
    this.hints = hints
    this.limitSeconds = limitSeconds
    const result = await this.startResult
    if (result === 'listening') this.microphone = id
    return result
  }
  finishAsync = async (id: number) => {
    this.calls.push('finish')
    if (this.microphone !== id) return
    this.microphone = null
    this.finishing = id
    if (this.lastWords === null) return
    if (this.lastWords !== '') this.emitText(id, this.lastWords, true)
    this.emitEnd(id, 'finished')
  }
  cancelAsync = async (id: number) => {
    this.calls.push('cancel')
    if (this.microphone === id) this.microphone = null
    if (this.finishing === id) this.finishing = null
  }
  addListener(event: 'onSpeechText' | 'onSpeechEnd', listener: never) {
    const set = (event === 'onSpeechText' ? this.text : this.end) as Set<unknown>
    set.add(listener)
    return { remove: () => void set.delete(listener) }
  }

  get listeners(): number {
    return this.text.size + this.end.size
  }
  /** The recogniser has heard `text` (all of this part so far). */
  say(text: string, ended = false): void {
    if (this.microphone === null) throw new Error('The microphone is off: nothing can be heard.')
    this.emitText(this.microphone, text, ended)
  }
  /** iOS ends the listening itself. */
  stopItself(reason: EndReason): void {
    const id = this.microphone
    if (id === null) throw new Error('The microphone is off.')
    this.microphone = null
    this.emitEnd(id, reason)
  }
  emitText(id: number, text: string, ended = false): void {
    for (const listener of [...this.text]) listener({ id, text, ended })
  }
  emitEnd(id: number, reason: EndReason): void {
    for (const listener of [...this.end]) listener({ id, reason })
  }
}
