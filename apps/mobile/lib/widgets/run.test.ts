/** The app's one writer, and what Erase all data says of the file (docs/specs/widgets.md, section 2.5). */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeFile, type FakeFile } from './testing/fake-file'

const app = vi.hoisted(() => ({ native: null as unknown, load: null as unknown, loaded: 0, forgotten: 0 }))
vi.mock('../../modules/openslate-widgets', async (original) => ({ ...(await original<object>()), widgetFileModule: () => app.native }))
vi.mock('./load', () => (app.loaded++, { loadSnapshotInput: (...args: unknown[]) => (app.load as (...a: unknown[]) => unknown)(...args), settingsChanged: async () => true, forgetCalendars: () => void app.forgotten++ }))

let run: typeof import('./run')
const start = async (native: unknown) => {
  vi.resetModules()
  Object.assign(app, { native, loaded: 0, forgotten: 0, load: async () => null })
  run = await import('./run')
}
let warned: string[]
beforeEach(() => {
  warned = []
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warned.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')))
})

describe('the writer', () => {
  it('is decided once, and without widgets what reads the household is never loaded', async () => {
    const native = fakeFile(false)
    const available = vi.spyOn(native, 'available')
    await start(native)
    expect([run.widgetWriter(), run.widgetWriter()]).toEqual([null, null])
    expect(available).toHaveBeenCalledOnce()
    await run.eraseWidgetFile()
    expect(app.loaded).toBe(0)
  })

  it('is one for the whole app, so that the newest run counts whoever began it', async () => {
    await start(fakeFile())
    expect(run.widgetWriter()).not.toBeNull()
    expect(run.widgetWriter()).toBe(run.widgetWriter())
  })

  it('tells a failure by its step and its class, without titles, names or links', async () => {
    await start(fakeFile())
    app.load = async () => { throw new TypeError('Football with Mia, https://example.com/private.ics') }
    expect(await run.widgetWriter()!.run()).toEqual({ status: 'failed' })
    expect(warned).toHaveLength(1)
    expect(warned[0]).toMatch(/load/)
    expect(warned[0]).toMatch(/TypeError/)
    expect(warned[0]).not.toMatch(/Football|Mia|https/)
  })
})

describe('Erase all data', () => {
  let file: FakeFile
  beforeEach(async () => {
    file = fakeFile()
    file.text = '{}'
    await start(file)
  })

  it('deletes the file', async () => {
    expect(await run.eraseWidgetFile()).toBe('gone')
    expect(file.text).toBeNull()
  })

  it('empties what the writer remembers of the calendars, also when the file stays', async () => {
    await run.widgetWriter()!.run()
    file.refuses = 'clear'
    await run.eraseWidgetFile()
    expect(app.forgotten).toBe(1)
  })

  it('says when it stays', async () => {
    file.refuses = 'clear'
    expect(await run.eraseWidgetFile()).toBe('left')
    file.clear = () => { throw new Error('/private/path') }
    expect(await run.eraseWidgetFile()).toBe('left')
    expect(warned.join()).not.toContain('/private/path')
  })

  it('a build without widgets says when an earlier one may have left a file, and only then', async () => {
    const native = fakeFile(false)
    await start(native)
    expect(await run.eraseWidgetFile()).toBe('gone')
    native.refuses = 'clear'
    expect(await run.eraseWidgetFile()).toBe('unreachable')
    await start(null)
    expect(await run.eraseWidgetFile()).toBe('gone')
  })
})
