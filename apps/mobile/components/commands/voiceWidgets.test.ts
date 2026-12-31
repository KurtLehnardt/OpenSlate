/** The file of the widgets after a command that was spoken to an app without a screen (docs/specs/widgets.md, section 4.1). */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunResult } from '../../lib/widgets/writer'

const app = vi.hoisted(() => ({ writer: null as unknown, sync: async (): Promise<boolean> => false }))
vi.mock('../../lib/widgets/run', async (original) => ({ ...(await original<object>()), widgetWriter: () => app.writer }))
vi.mock('./voiceSync', () => ({ syncVoiceWrite: () => app.sync() }))
const { afterVoiceWrite } = await import('./voiceWidgets')

let log: string[]
let away: boolean
let work: number
const native = {
  beginWork: vi.fn(() => (log.push('begin'), work)),
  endWork: vi.fn((id: number) => void log.push(`end ${id}`)),
}
/** Something that takes until it is let go. */
const slow = (name: string) => {
  let letGo = () => {}
  const held = new Promise<void>((resolve) => (letGo = resolve))
  return { wait: () => held.then(() => void log.push(name)), letGo: () => letGo() }
}
const ticks = () => new Promise((resolve) => setImmediate(resolve))

beforeEach(() => {
  log = []
  away = true
  work = 7
  native.beginWork.mockClear()
  native.endWork.mockClear()
  app.sync = async () => (log.push('sync'), true)
  app.writer = { run: async (options: unknown): Promise<RunResult> => (log.push(`write ${JSON.stringify(options)}`), { status: 'written', next: 0, partial: false }) }
})
const WRITE = 'write {"offScreen":true}'

describe('after a command without a screen', () => {
  it('a build without widgets only syncs, and asks iOS for nothing more', async () => {
    app.writer = null
    await afterVoiceWrite(native, () => away)
    expect(log).toEqual(['sync'])
  })

  it('writes at once, beside the sync, and again after it, all within the time that iOS gives', async () => {
    const sync = slow('synced')
    app.sync = () => sync.wait().then(() => true)
    const all = afterVoiceWrite(native, () => away)
    await ticks()
    expect(log).toEqual(['begin', WRITE])
    sync.letGo()
    await all
    expect(log).toEqual(['begin', WRITE, 'synced', WRITE, 'end 7'])
  })

  it('writes once when nothing was synced', async () => {
    app.sync = async () => false
    await afterVoiceWrite(native, () => away)
    expect(log).toEqual(['begin', WRITE, 'end 7'])
  })

  it('leaves the second write to the screen when the app is back', async () => {
    app.sync = async () => ((away = false), true)
    await afterVoiceWrite(native, () => away)
    expect(log).toEqual(['begin', WRITE, 'end 7'])
  })

  it('does not begin without time, and the sync is not lost', async () => {
    work = 0
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await afterVoiceWrite(native, () => away)
    expect(log).toEqual(['sync', 'begin'])
    warn.mockRestore()
  })
})
