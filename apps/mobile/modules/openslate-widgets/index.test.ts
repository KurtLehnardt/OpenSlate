import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteWidgetFile, SNAPSHOT_VERSION, TEST_WIDGET, widgetFileModule, writeWidgetTestFile, type WidgetFileModule } from './index'

const fakeNative = () => ({
  write: vi.fn<WidgetFileModule['write']>(async () => true),
  clear: vi.fn<WidgetFileModule['clear']>(() => true),
  reload: vi.fn<WidgetFileModule['reload']>(),
})

describe('the file for the widgets', () => {
  const log = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name))

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2027-05-13T15:40:07.900Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
    for (const spy of log) expect(spy).not.toHaveBeenCalled()
  })

  it('holds the version and the time of writing, nothing else, and the test widget draws again', async () => {
    const native = fakeNative()
    await writeWidgetTestFile(native)
    expect(native.write).toHaveBeenCalledOnce()
    expect(JSON.parse(native.write.mock.calls[0][0])).toEqual({ version: SNAPSHOT_VERSION, builtAt: Date.parse('2027-05-13T15:40:07Z') / 1000 })
    expect(native.reload.mock.calls).toEqual([[[TEST_WIDGET]]])
  })

  it('leaves the widgets alone when nothing was written (no widgets in this build)', async () => {
    const native = fakeNative()
    native.write.mockResolvedValue(false)
    await writeWidgetTestFile(native)
    expect(native.reload).not.toHaveBeenCalled()
  })

  it.each([
    ['write rejects', (n: ReturnType<typeof fakeNative>) => n.write.mockRejectedValue(new Error('/private/path'))],
    ['write throws', (n: ReturnType<typeof fakeNative>) => n.write.mockImplementation(() => { throw new Error('/private/path') })],
    ['reload throws', (n: ReturnType<typeof fakeNative>) => n.reload.mockImplementation(() => { throw new Error('/private/path') })],
  ])('never reaches the start of the app when %s', async (_name, fail) => {
    const native = fakeNative()
    fail(native)
    await expect(writeWidgetTestFile(native)).resolves.toBeUndefined()
  })

  it('does nothing where the module is missing: Android, web, Expo Go and tests', async () => {
    expect(widgetFileModule()).toBeNull()
    await expect(writeWidgetTestFile()).resolves.toBeUndefined()
    expect(() => deleteWidgetFile()).not.toThrow()
  })

  it('erase deletes the file, and only a file that stays is a failure', () => {
    const native = fakeNative()
    deleteWidgetFile(native)
    expect(native.clear).toHaveBeenCalledOnce()
    expect(native.reload.mock.calls).toEqual([[[TEST_WIDGET]]])
    native.reload.mockImplementation(() => { throw new Error('no WidgetKit') })
    expect(() => deleteWidgetFile(native)).not.toThrow()
    native.clear.mockReturnValue(false)
    expect(() => deleteWidgetFile(native)).toThrow('could not be deleted')
  })
})
