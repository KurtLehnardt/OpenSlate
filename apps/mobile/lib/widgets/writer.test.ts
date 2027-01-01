/** One run of the writer (docs/specs/widgets.md, sections 2.5, 4.1 and 8). The household is invented. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SnapshotInput } from './snapshot'
import { fakeFile, type FakeFile } from './testing/fake-file'
import { inputOf, instant, type HouseholdDescription } from './testing/household'
import { createWidgetWriter, partsOf, NATIVE_WAIT_MS, OLD_FILE_MS, type LoadedInput, type WidgetWriter } from './writer'

const ZONE = 'America/New_York'
const KINDS = { calendar: ['Next', 'Today'], chores: ['Chores'], everyWrite: ['Test'] }
const at = (wall: string) => instant(wall, ZONE)

let file: FakeFile
let household: HouseholdDescription | null
let now: number
let busy: boolean
let load: (now: number, options: { offScreen: boolean }) => Promise<LoadedInput | null>
let failed: string[]
let built: { ms: number; events: number; bytes: number }[]
let writer: WidgetWriter

const make = () =>
  createWidgetWriter({
    native: file,
    kinds: KINDS,
    load: (...args) => load(...args),
    busy: () => busy,
    now: () => now,
    built: (info) => void built.push(info),
    failed: (step, err) => void failed.push(`${step} ${(err as Error).name}`),
  })

beforeEach(() => {
  file = fakeFile()
  now = at('2027-05-13T15:40')
  household = {
    now: '',
    timezone: ZONE,
    members: [{ id: 'm1', name: 'Mia', color: '#EC4899' }],
    events: [{ id: 'e1', title: 'Football', start: '2027-05-13T16:30', end: '2027-05-13T17:30', members: ['m1'] }],
    tasks: [{ id: 't1', members: ['m1'], repeat: 'daily' }],
  }
  busy = false
  failed = []
  built = []
  load = async (time) => household && { ...inputOf({ ...household, now: '2027-05-13T15:40' }, () => null), now: time }
  writer = make()
})
afterEach(() => void vi.useRealTimers())

const piano = { id: 'e2', title: 'Piano', start: '2027-05-13T18:00', end: '2027-05-13T18:30' }
const tick = () => void (household!.tasks[0].done = [{ at: '2027-05-13T15:39', by: 'm1' }])

describe('a run', () => {
  it('writes the file, draws every widget, and says when the clock alone changes it', async () => {
    expect(await writer.run()).toEqual({ status: 'written', next: at('2027-05-13T16:30'), partial: false })
    expect(file.snapshot().events.map((e) => e.title)).toContain('Football')
    expect(file.snapshot().builtAt).toBe(now / 1000)
    expect(file.reloads).toEqual([['Next', 'Today', 'Chores', 'Test']])
    expect(built).toEqual([{ ms: 0, events: 1, bytes: new TextEncoder().encode(file.text!).length }])
  })

  it('with nothing left today, the next change is the midnight of the household', async () => {
    now = at('2027-05-13T20:00')
    expect(await writer.run()).toEqual({ status: 'written', next: at('2027-05-14T00:00'), partial: false })
  })

  it('writes nothing when only the time differs, also after a new start of the app', async () => {
    await writer.run()
    const text = file.text
    now += 5 * 60_000
    expect((await writer.run()).status).toBe('unchanged')
    now += OLD_FILE_MS - 6 * 60_000
    expect((await make().run()).status).toBe('unchanged')
    // The first write and the new start drew the widgets; the run between them did not.
    expect([file.writes, file.reloads.length, file.text === text]).toEqual([1, 2, true])
  })

  it('the first run on the screen after a start draws every widget once: one may still show "–" from before the unlock', async () => {
    await writer.run()
    const started = make()
    // A command without a screen costs no reload that iOS counts.
    await started.run({ offScreen: true })
    expect(file.reloads).toHaveLength(1)
    now += 60_000
    expect((await started.run()).status).toBe('unchanged')
    await started.run()
    expect(file.reloads.slice(1)).toEqual([['Next', 'Today', 'Chores', 'Test']])
  })

  it('also when that run writes only one part, and when there is no household and no file', async () => {
    await writer.run()
    household!.events.push(piano)
    await make().run()
    expect(file.reloads.at(-1)).toEqual(['Next', 'Today', 'Chores', 'Test'])
    household = null
    file.text = null
    await make().run()
    expect(file.reloads).toHaveLength(3)
    expect(file.reloads.at(-1)).toEqual(['Next', 'Today', 'Chores', 'Test'])
  })

  it('writes when an event has begun, and on a new day', async () => {
    await writer.run()
    now = at('2027-05-13T16:30')
    expect((await writer.run()).status).toBe('written')
    household!.events = []
    await writer.run()
    now = at('2027-05-14T00:00')
    expect((await writer.run()).status).toBe('written')
    expect(file.snapshot().states[0].day).toBe('Friday, May 14')
  })

  it('draws only the widgets whose part changed', async () => {
    await writer.run()
    household!.events.push(piano)
    await writer.run()
    tick()
    await writer.run()
    expect(file.reloads.slice(1)).toEqual([['Next', 'Today', 'Test'], ['Chores', 'Test']])
  })

  it('draws the chore widget again when only the end of the file moved, which it shows as "Open OpenSlate to update"', async () => {
    await writer.run()
    const snapshot = file.snapshot()
    const shorter = { ...snapshot, until: snapshot.until - 1 }
    expect(partsOf(shorter).chores).not.toBe(partsOf(snapshot).chores)
    expect(partsOf(shorter).calendar).not.toBe(partsOf(snapshot).calendar)
  })

  it.each([
    ['broken', '{'],
    ['of the first step, with a time and no states', '{"version":1,"builtAt":5}'],
    ['of another version', '{"version":2,"builtAt":5,"until":1,"events":[],"states":[],"chores":[]}'],
  ])('replaces a file that is %s', async (_, text) => {
    file.text = text
    expect((await writer.run()).status).toBe('written')
    expect(file.snapshot().states.length).toBeGreaterThan(0)
  })
})

describe('an old file with nothing new', () => {
  beforeEach(async () => {
    await writer.run()
    now += OLD_FILE_MS
  })

  it('is written again on the screen, so that a visit does not cost a reload in the background when it ends', async () => {
    expect((await writer.run()).status).toBe('written')
    expect(file.reloads[1]).toEqual(['Chores', 'Test'])
    expect(await writer.run({ offScreen: true, leaving: true, nothingNew: true })).toEqual({ status: 'young' })
    expect(file.writes).toBe(2)
  })

  it('stays after a command without a screen, and while a calendar is missing', async () => {
    expect((await writer.run({ offScreen: true })).status).toBe('unchanged')
    household!.partial = true
    await writer.run()
    now += OLD_FILE_MS
    expect(await writer.run()).toMatchObject({ status: 'unchanged', partial: true })
    expect(file.writes).toBe(2)
  })
})

describe('the time that is told', () => {
  it('is that of making the events, of the build and of the comparison', async () => {
    const plain = load
    load = async (...args) => ({ ...(await plain(...args))!, ms: 40 })
    // Every look at the clock takes a millisecond.
    const real = now
    let looks = 0
    writer = createWidgetWriter({ native: file, kinds: KINDS, load: (...args) => load(...args), busy: () => false, now: () => real + looks++, built: (info) => void built.push(info) })
    await writer.run()
    expect(built[0].ms).toBe(42)
  })
})

describe('when the app leaves the screen', () => {
  const leave = (nothingNew: boolean) => writer.run({ offScreen: true, leaving: true, nothingNew })
  beforeEach(async () => {
    await writer.run()
    load = vi.fn(load)
  })

  it('a young file needs no look at the household when nothing is new', async () => {
    now += OLD_FILE_MS - 1000
    expect(await leave(true)).toEqual({ status: 'young' })
    expect(load).not.toHaveBeenCalled()
    expect((await leave(false)).status).toBe('unchanged')
    expect(load).toHaveBeenCalledWith(now, { offScreen: true })
    expect(file.writes).toBe(1)
  })

  it('a file of 15 minutes is written again, and only what says the time is drawn', async () => {
    now += OLD_FILE_MS
    expect((await leave(true)).status).toBe('written')
    expect(file.reloads[1]).toEqual(['Chores', 'Test'])
    expect(file.snapshot().chores[0].note).toBe('As of 3:55 PM')
  })
})

describe('only the newest run counts', () => {
  /** The first read of the household waits until it is let go. */
  const holdLoad = () => {
    const plain = load
    let letGo = () => {}
    const held = new Promise<void>((resolve) => (letGo = resolve))
    let first = true
    load = async (...args) => {
      const input = await plain(...args)
      if (first) {
        first = false
        await held
      }
      return input
    }
    return () => letGo()
  }

  it('a slow one that has read the household before a change writes nothing', async () => {
    const letGo = holdLoad()
    const slow = writer.run()
    await new Promise((r) => setTimeout(r, 1))
    household!.events = [piano]
    expect((await writer.run()).status).toBe('written')
    letGo()
    expect(await slow).toEqual({ status: 'stale' })
    expect(file.writes).toBe(1)
    expect(file.snapshot().events.map((e) => e.title)).toEqual(expect.not.arrayContaining(['Football']))
  })

  it('nor does one that was dropped', async () => {
    const run = writer.run()
    writer.drop()
    expect(await run).toEqual({ status: 'stale' })
    expect([file.writes, failed]).toEqual([0, []])
  })

  it('one that is replaced while iOS writes has its widgets drawn, and the newer one compares with its file', async () => {
    await writer.run()
    household!.events.push(piano)
    const letGo = file.hold()
    const first = writer.run()
    await new Promise((r) => setTimeout(r, 1))
    household!.events.pop()
    const second = writer.run()
    letGo()
    expect((await first).status).toBe('stale')
    expect((await second).status).toBe('written')
    expect(file.reloads).toHaveLength(3)
    expect(file.text).not.toContain('Piano')
  })
})

describe('a backup, a restore, an erase or a join', () => {
  it('nothing is read while one runs', async () => {
    busy = true
    load = vi.fn(load)
    expect(await writer.run()).toEqual({ status: 'busy' })
    expect(load).not.toHaveBeenCalled()
  })

  it('and nothing is written when one began meanwhile', async () => {
    const run = writer.run()
    busy = true
    expect(await run).toEqual({ status: 'busy' })
    expect(file.writes).toBe(0)
  })
})

describe('without a household', () => {
  it('the file goes away, once', async () => {
    await writer.run()
    household = null
    expect(await writer.run()).toEqual({ status: 'none' })
    expect(await writer.run()).toEqual({ status: 'none' })
    expect(file.text).toBeNull()
    expect(file.reloads).toHaveLength(2)
  })

  it('what an erase could not delete is deleted at the next start', async () => {
    await writer.run()
    household = null
    file.refuses = 'clear'
    await expect(writer.erase()).rejects.toThrow('could not be deleted')
    writer = make()
    expect(await writer.run()).toEqual({ status: 'failed' })
    file.refuses = null
    expect(await writer.run()).toEqual({ status: 'none' })
    expect(file.text).toBeNull()
  })
})

describe('Erase all data', () => {
  it('drops a run that has read the household, deletes the file and draws every widget', async () => {
    await writer.run()
    household!.events.push(piano)
    const run = writer.run()
    await writer.erase()
    expect(await run).toEqual({ status: 'stale' })
    expect([file.text, file.writes]).toEqual([null, 1])
    expect(file.reloads.at(-1)).toEqual(['Next', 'Today', 'Chores', 'Test'])
  })

  it('waits for a write that iOS already has, which would come after the delete', async () => {
    const letGo = file.hold()
    const run = writer.run()
    await new Promise((r) => setTimeout(r, 1))
    const erase = writer.erase()
    await new Promise((r) => setTimeout(r, 1))
    letGo()
    await erase
    await run
    expect([file.writes, file.text]).toEqual([1, null])
  })

  it('deletes a write that lands after it gave up', async () => {
    vi.useFakeTimers()
    const letGo = file.hold()
    void writer.run()
    await vi.advanceTimersByTimeAsync(1)
    const erase = expect(writer.erase()).rejects.toThrow('could not be deleted')
    await vi.advanceTimersByTimeAsync(NATIVE_WAIT_MS)
    await erase
    const reloads = file.reloads.length
    letGo()
    await vi.advanceTimersByTimeAsync(0)
    expect([file.writes, file.text, file.reloads.length]).toEqual([1, null, reloads + 1])
  })

  it('but not the file of the household that came after it', async () => {
    vi.useFakeTimers()
    const letGo = file.hold()
    void writer.run()
    await vi.advanceTimersByTimeAsync(1)
    void writer.erase().catch(() => undefined)
    await vi.advanceTimersByTimeAsync(NATIVE_WAIT_MS)
    // iOS does one after the other, and tells of both at once.
    const next = writer.run()
    await vi.advanceTimersByTimeAsync(NATIVE_WAIT_MS)
    letGo()
    expect((await next).status).toBe('written')
    await vi.advanceTimersByTimeAsync(0)
    expect(file.text).not.toBeNull()
  })

  it('does not claim success when that write does not end', async () => {
    vi.useFakeTimers()
    file.hold()
    void writer.run()
    await vi.advanceTimersByTimeAsync(1)
    const erase = expect(writer.erase()).rejects.toThrow('could not be deleted')
    await vi.advanceTimersByTimeAsync(NATIVE_WAIT_MS)
    await erase
  })
})

describe('a call to iOS that hangs', () => {
  beforeEach(() => void vi.useFakeTimers())
  const never = () => new Promise<never>(() => {})

  it('a write: is told by its step, and the next run writes', async () => {
    file.hold()
    const run = writer.run()
    await vi.advanceTimersByTimeAsync(NATIVE_WAIT_MS)
    expect(await run).toEqual({ status: 'failed' })
    expect(failed).toEqual(['write Error'])
    const next = writer.run()
    await vi.advanceTimersByTimeAsync(NATIVE_WAIT_MS)
    expect((await next).status).toBe('written')
  })

  it('a write that lands after all has its widgets drawn', async () => {
    const letGo = file.hold()
    void writer.run()
    await vi.advanceTimersByTimeAsync(NATIVE_WAIT_MS)
    expect(file.reloads).toEqual([])
    letGo()
    await vi.advanceTimersByTimeAsync(0)
    expect(file.reloads).toEqual([['Next', 'Today', 'Chores', 'Test']])
  })

  it('a read: the same', async () => {
    const { read } = file
    file.read = never
    const run = writer.run()
    await vi.advanceTimersByTimeAsync(NATIVE_WAIT_MS)
    expect(await run).toEqual({ status: 'failed' })
    expect(failed).toEqual(['read Error'])
    file.read = read
    expect((await writer.run()).status).toBe('written')
  })
})

describe('a failure', () => {
  it.each([
    ['load', () => void (load = async () => { throw new TypeError('Football is not an event') }), 'load TypeError'],
    ['read', () => void (file.read = async () => { throw new Error('/private/path') }), 'read Error'],
    ['write', () => void (file.refuses = 'write'), 'write Error'],
    ['write rejects', () => void (file.write = async () => { throw new Error('/private/path') }), 'write Error'],
  ])('of %s ends the run, is told without its text, and the next run works', async (_, fail, told) => {
    const [plainLoad, { read, write }] = [load, file]
    fail()
    expect(await writer.run()).toEqual({ status: 'failed' })
    expect(failed).toEqual([told])
    load = plainLoad
    Object.assign(file, { read, write, refuses: null })
    expect((await writer.run()).status).toBe('written')
  })

  it('of WidgetKit changes nothing: the file is written', async () => {
    file.reload = () => { throw new Error('no WidgetKit') }
    expect((await writer.run()).status).toBe('written')
    await expect(writer.erase()).resolves.toBeUndefined()
    expect(failed).toEqual([])
  })
})

describe('one bad event', () => {
  it.each([
    ['a time that is none', { start_time: 'soon' }],
    ['an end that is none', { end_time: 'later' }],
    ['no title', { title: null }],
    ['a person without a name', { assignees: [{ id: 'm9', name: null, color: '' }] }],
    ['a colour that is none', { color_override: 7 }],
    ['nothing at all', null],
  ])('with %s does not lose the file', async (_, broken) => {
    const plain = load
    load = async (...args) => {
      const input = (await plain(...args))!
      return { ...input, events: [broken && { ...input.events[0], id: 'bad', ...broken }, ...input.events] as unknown as SnapshotInput['events'] }
    }
    expect((await writer.run()).status).toBe('written')
    expect(failed).toEqual([])
    expect(file.snapshot().events.map((e) => e.title)).toContain('Football')
  })
})
