import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { QueueNative } from '../../lib/commands/bridge'
import type { CommandRequest, CommandsModule } from './index'

/** The native side: hands over requests and records what comes back. */
function fakeNative() {
  let listener: ((request: CommandRequest) => void) | undefined
  return {
    addListener: vi.fn((_event: 'onCommand', next: (request: CommandRequest) => void) => {
      listener = next
      return { remove: vi.fn() }
    }),
    answer: vi.fn<CommandsModule['answer']>(() => true),
    fail: vi.fn<CommandsModule['fail']>(() => true),
    // The queue has tests of its own (lib/commands/bridge.test.ts).
    ...({} as QueueNative),
    ask: (id: string, kind: string, payload = '') => listener!({ id, kind, payload }),
  }
}

const settled = () => new Promise<void>((resolve) => setImmediate(resolve))

describe('commands from Swift', () => {
  let commands: typeof import('./index')
  let native: ReturnType<typeof fakeNative>

  beforeEach(async () => {
    vi.resetModules()
    commands = await import('./index')
    native = fakeNative()
  })

  it('answers the test word without React', async () => {
    commands.startCommands(native)
    native.ask('1', 'test.word')
    await settled()
    expect(native.answer.mock.calls).toEqual([['1', 'pineapple']])
    expect(native.fail).not.toHaveBeenCalled()
  })

  it('gives each of two commands at the same time its own answer, in the order they finish', async () => {
    let finishFirst!: (text: string) => void
    commands.registerCommandHandler('first', () => new Promise((resolve) => (finishFirst = resolve)))
    commands.registerCommandHandler('second', (payload) => `second ${payload}`)
    commands.startCommands(native)
    native.ask('a', 'first')
    native.ask('b', 'second', 'x')
    await settled()
    expect(native.answer.mock.calls).toEqual([['b', 'second x']])
    finishFirst('first')
    await settled()
    expect(native.answer.mock.calls[1]).toEqual(['a', 'first'])
  })

  it('says in the startup trace that the app was started for a command, once, and only before there is a view', async () => {
    const trace = await import('../../lib/startup/trace')
    const steps = () => trace.traceEntries().map((e) => e.step)
    commands.startCommands(native)
    trace.mark('router-entry-loaded')
    native.ask('1', 'test.word')
    native.ask('2', 'test.word')
    expect(steps()).toEqual(['router-entry-loaded', 'command'])
    trace.mark('first-screen')
    native.ask('3', 'test.word')
    expect(steps()).toEqual(['router-entry-loaded', 'command', 'first-screen'])
  })

  it.each([
    ['throws', () => { throw new Error('milk') }],
    ['rejects', () => Promise.reject(new Error('milk'))],
  ])('says only that it failed when a handler %s, and goes on', async (_name, handler) => {
    commands.registerCommandHandler('bad', handler)
    commands.startCommands(native)
    native.ask('1', 'bad')
    native.ask('2', 'test.word')
    await settled()
    expect(native.fail.mock.calls).toEqual([['1', 'failed']])
    expect(native.answer.mock.calls).toEqual([['2', 'pineapple']])
  })

  it('says unknown for a kind without a handler', async () => {
    commands.startCommands(native)
    native.ask('1', 'nothing')
    await settled()
    expect(native.fail.mock.calls).toEqual([['1', 'unknown']])
  })

  it('gives a command of the command layer to its runner, which ends it itself', async () => {
    commands.startCommands(native)
    native.ask('early', 'command', '{}')
    await settled()
    expect(native.fail.mock.calls).toEqual([['early', 'unknown']])
    const runner = vi.fn(async () => undefined)
    commands.setCommandRunner(runner)
    native.ask('1', 'command', '{"x":1}')
    await settled()
    expect(runner.mock.calls).toEqual([['1', '{"x":1}']])
    expect(native.answer).not.toHaveBeenCalled()
    expect(native.fail).toHaveBeenCalledTimes(1)
  })

  it('takes it when Swift no longer waits, or the native side is gone', async () => {
    commands.startCommands(native)
    native.answer.mockReturnValueOnce(false)
    native.ask('late', 'test.word')
    await settled()
    native.answer.mockImplementationOnce(() => {
      throw new Error('module destroyed')
    })
    native.ask('gone', 'test.word')
    await settled()
    expect(native.fail).not.toHaveBeenCalled()
  })

  it('listens once, and never stops the start of the app', () => {
    expect(() => commands.startCommands(null)).not.toThrow()
    native.addListener.mockImplementationOnce(() => {
      throw new Error('no event emitter')
    })
    expect(() => commands.startCommands(native)).not.toThrow()
    commands.startCommands(native)
    commands.startCommands(native)
    expect(native.addListener).toHaveBeenCalledTimes(2) // The one that threw, and one that worked.
  })
})
