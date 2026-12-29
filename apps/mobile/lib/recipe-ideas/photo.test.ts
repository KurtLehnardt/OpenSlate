/** Photos of the fridge without a screen: the names, the three photos, and that no copy is ever left. */
import { describe, expect, it } from 'vitest'
import { DEVICE_FACTS, ideaCapabilities } from './capabilities'
import { chipNames, createFridgePhotos, MAX_NAMES, NO_PHOTOS, PhotoNotRead, type FoundFoods, type PhotoFrom, type PhotoState, type PickedPhotos } from './photo'
import { endedText, foundInPhoto, foundInPhotoSpoken, lookingText, photoProblem } from './photo-words'

const found = (sure: string[], maybe: string[] = []): FoundFoods => ({ sure, maybe })
const tick = () => new Promise<void>((resolve) => setTimeout(resolve))

function world(answers: Array<FoundFoods | Error> = []) {
  const disk = new Set<string>()
  const w = {
    disk,
    state: NO_PHOTOS as PhotoState,
    changes: 0,
    chosen: [] as string[][],
    missing: [] as string[],
    errors: [] as string[],
    asked: [] as Array<[PhotoFrom, number]>,
    picked: ['a'] as string[] | Error | 'denied',
    /** The size of each picked photo, by its name. */
    sizes: {} as Record<string, [number, number]>,
    read: [] as string[],
    signals: [] as AbortSignal[],
    /** Holds the answers back. */
    hold: null as Promise<void> | null,
    /** What the reader says when it is ended. */
    ended: null as string | null,
    photos: null as unknown as ReturnType<typeof createFridgePhotos>,
  }
  w.photos = createFridgePhotos({
    reader: {
      read: async (uri, signal) => {
        if (!disk.has(uri)) throw new Error('no such file')
        w.read.push(uri)
        w.signals.push(signal)
        await w.hold
        const answer = answers.shift() ?? found([])
        if (answer instanceof Error) throw answer
        return answer
      },
      endedBy: (why) => w.ended && `${w.ended} ${why}`,
    },
    pick: async (from, limit): Promise<PickedPhotos> => {
      w.asked.push([from, limit])
      const { picked } = w
      await w.hold
      if (picked instanceof Error) throw picked
      if (picked === 'denied') return { kind: 'denied' }
      if (picked.length === 0) return { kind: 'cancelled' }
      for (const uri of picked) disk.add(uri)
      return { kind: 'picked', photos: picked.map((uri) => ({ uri, width: w.sizes[uri]?.[0], height: w.sizes[uri]?.[1] })) }
    },
    discard: (uri) => void disk.delete(uri),
    onChange: (state) => {
      w.state = state
      w.changes++
    },
    onSure: (names) => void w.chosen.push([...names]),
    missing: () => w.missing,
    onError: (_, op) => void w.errors.push(op),
  })
  return w
}

describe('names', () => {
  it('are tidied, each food once, without what is no name', () => {
    expect(chipNames([' red \n cabbage', 'Eggs', 'egg', '', '  ', '!!', 'x'.repeat(5000)])).toEqual(['red cabbage', 'Eggs'])
    expect(chipNames(Array.from({ length: 500 }, (_, i) => `food${i}`))).toHaveLength(MAX_NAMES)
  })

  it('the sure ones are chosen, the others asked about, and nothing is both', async () => {
    const w = world([found(['eggs', 'milk'], ['egg', 'ham'])])
    await w.photos.add('camera')
    expect(w.chosen).toEqual([['eggs', 'milk']])
    expect(w.state).toEqual({ busy: null, photos: ['a'], read: true, sure: ['eggs', 'milk'], maybe: ['ham'], problem: null })
  })

  it('a second photo makes a maybe sure, and chooses nothing twice', async () => {
    const w = world([found(['eggs'], ['ham']), found(['eggs', 'ham'], ['eggs', 'tofu'])])
    w.picked = ['a', 'b']
    await w.photos.add('library')
    expect(w.chosen).toEqual([['eggs'], ['ham']])
    expect(w.state.maybe).toEqual(['tofu'])
  })

  it('what the person said they do not have is asked about, however sure the photo is', async () => {
    const w = world([found(['milk', 'eggs'])])
    w.missing = ['Milk']
    await w.photos.add('camera')
    expect([w.chosen, w.state.maybe]).toEqual([[['eggs']], ['milk']])
    w.photos.accept('milk')
    expect(w.chosen).toEqual([['eggs'], ['milk']])
    expect([w.state.sure, w.state.maybe]).toEqual([['eggs', 'milk'], []])
    w.photos.accept('milk')
    expect(w.chosen).toHaveLength(2)
  })

  it('so are the kinds and parts of such a food, but not another food with its name in it', async () => {
    const w = world([found(['whole milk', 'chicken thighs', 'almond milk'])])
    w.missing = ['milk', 'chicken']
    await w.photos.add('camera')
    expect([w.chosen, w.state.maybe]).toEqual([[['almond milk']], ['whole milk', 'chicken thighs']])
  })

  it('no names: the chips are left alone', async () => {
    const w = world([found([], [])])
    await w.photos.add('camera')
    expect(w.chosen).toEqual([])
    expect(w.state.read).toBe(true)
  })
})

describe('three photos at most', () => {
  it('asks for as many as there is room for, and deletes what is too much', async () => {
    const w = world()
    await w.photos.add('camera')
    w.picked = ['b', 'c', 'd', 'e']
    await w.photos.add('library')
    expect(w.asked).toEqual([['camera', 3], ['library', 2]])
    expect(w.state.photos).toEqual(['a', 'b', 'c'])
    expect([...w.disk]).toEqual(['a', 'b', 'c'])
    await w.photos.add('library')
    expect(w.asked).toHaveLength(2)
  })

  it('a second tap opens no second picker', async () => {
    const w = world()
    const first = w.photos.add('camera')
    await w.photos.add('camera')
    await first
    expect(w.asked).toHaveLength(1)
  })
})

describe('no copy is left', () => {
  it('of a photo that cannot be read; the others count', async () => {
    const w = world([new Error('broken'), found(['eggs'])])
    w.picked = ['a', 'b']
    await w.photos.add('library')
    expect([...w.disk]).toEqual(['b'])
    expect(w.state).toMatchObject({ busy: null, photos: ['b'], problem: 'read', sure: ['eggs'] })
    expect(w.errors).toEqual(['read-photo'])
    // The next try starts without the message.
    const next = w.photos.add('camera')
    expect(w.state.problem).toBeNull()
    await next
  })

  it('when it is cleared while the first of two is read: the second is never opened', async () => {
    const w = world([found(['eggs'])])
    w.picked = ['a', 'b']
    let go = () => {}
    const adding = w.photos.add('library')
    // The picker has been asked already, so only the reader is held.
    w.hold = new Promise<void>((resolve) => (go = resolve))
    await tick()
    expect(w.read).toEqual(['a'])
    w.photos.clear()
    expect(w.disk.size).toBe(0)
    expect(w.signals[0].aborted).toBe(true)
    go()
    await adding
    expect(w.read).toEqual(['a'])
    expect(w.chosen).toEqual([])
    expect(w.state).toEqual(NO_PHOTOS)
  })

  it.each(['answer', 'error'])('when the picker comes back after everything was cleared: %s', async (kind) => {
    const w = world()
    let go = () => {}
    w.hold = new Promise<void>((resolve) => (go = resolve))
    if (kind === 'error') w.picked = new Error('no camera')
    const adding = w.photos.add('camera')
    w.photos.clear()
    go()
    await adding
    expect(w.disk.size).toBe(0)
    expect(w.state).toEqual(NO_PHOTOS)
    expect(w.read).toEqual([])
  })

  it('when the camera is refused after everything was cleared: no message', async () => {
    const w = world()
    let go = () => {}
    w.hold = new Promise<void>((resolve) => (go = resolve))
    w.picked = 'denied'
    const adding = w.photos.add('camera')
    w.photos.clear()
    const changes = w.changes
    go()
    await adding
    expect(w.state).toEqual(NO_PHOTOS)
    expect(w.changes).toBe(changes)
  })

  it('when a photo cannot be read after it was cleared: nothing changes and no message', async () => {
    const w = world([new Error('stopped')])
    w.picked = ['a', 'b']
    let go = () => {}
    const adding = w.photos.add('library')
    w.hold = new Promise<void>((resolve) => (go = resolve))
    await tick()
    w.photos.clear()
    const changes = w.changes
    go()
    await adding
    expect(w.disk.size).toBe(0)
    expect(w.read).toEqual(['a'])
    expect(w.errors).toEqual([])
    expect(w.state).toEqual(NO_PHOTOS)
    expect(w.changes).toBe(changes)
  })

  it('in the background while a photo is read: the answer counts no more', async () => {
    const w = world([found(['eggs'])])
    let go = () => {}
    const adding = w.photos.add('camera')
    w.hold = new Promise<void>((resolve) => (go = resolve))
    await tick()
    expect(w.state.busy).toBe('reading')
    w.photos.background()
    expect(w.disk.size).toBe(0)
    expect(w.state).toMatchObject({ busy: null, photos: [], problem: 'left' })
    go()
    await adding
    expect(w.chosen).toEqual([])
    expect(w.state.problem).toBe('left')
  })

  it('in the background later: the names stay, and three photos can be added again', async () => {
    const w = world([found(['eggs'], ['ham'])])
    await w.photos.add('camera')
    w.photos.background()
    expect(w.disk.size).toBe(0)
    expect(w.state).toMatchObject({ busy: null, photos: [], read: true, sure: ['eggs'], maybe: ['ham'], problem: null })
    await w.photos.add('library')
    expect(w.asked.at(-1)).toEqual(['library', 3])
  })

  it('in the background while the picker is open: the older photos go, the picker goes on', async () => {
    const w = world()
    await w.photos.add('camera')
    let go = () => {}
    w.hold = new Promise<void>((resolve) => (go = resolve))
    w.picked = ['b']
    const adding = w.photos.add('library')
    w.photos.background()
    expect(w.disk.size).toBe(0)
    expect(w.state.busy).toBe('picking')
    go()
    await adding
    expect(w.state).toMatchObject({ busy: null, photos: ['b'] })
  })

  it('and without photos nothing changes', () => {
    const w = world()
    w.photos.background()
    w.photos.clear()
    expect(w.changes).toBe(0)
  })
})

describe('a photo with more pixels than the app decodes', () => {
  it('is deleted before it is shown or read, and that is said', async () => {
    const w = world()
    w.sizes = { a: [20_000, 20_000] }
    const shown: string[] = []
    const { photos } = w
    await photos.add('library')
    shown.push(...w.state.photos)
    expect([shown, w.read, [...w.disk]]).toEqual([[], [], []])
    expect(w.state).toMatchObject({ busy: null, read: false, problem: { text: 'That picture is too large (over 100 megapixels). Choose a smaller one.' } })
  })

  it('does not stop the others, also when it is one of three', async () => {
    const w = world([found(['eggs']), found(['ham'])])
    w.picked = ['a', 'b', 'c']
    w.sizes = { a: [8064, 6048], b: [20_000, 20_000], c: [0, 0] }
    await w.photos.add('library')
    expect(w.read).toEqual(['a', 'c'])
    expect(w.state.photos).toEqual(['a', 'c'])
    expect([...w.disk]).toEqual(['a', 'c'])
    expect(w.state.problem).toEqual({ text: 'That picture is too large (over 100 megapixels). Choose a smaller one.' })
  })
})

describe('a reader that does not read', () => {
  it.each([
    ['says why', 'No credit left.', { text: 'No credit left.' }],
    ['says nothing when a parent said no', null, null],
  ])('%s, and the next photo is not asked about', async (_name, text, problem) => {
    const w = world([found(['eggs']), new PhotoNotRead(text), found(['ham'])])
    w.picked = ['a', 'b', 'c']
    await w.photos.add('library')
    expect(w.read).toEqual(['a', 'b'])
    expect([...w.disk]).toEqual(['a'])
    expect(w.state).toMatchObject({ busy: null, photos: ['a'], problem, sure: ['eggs'] })
    // It is no error of the app.
    expect(w.errors).toEqual([])
  })

  it.each([
    ['cancel', 'Sent.', { ...NO_PHOTOS, problem: { text: 'Sent. cancel' } }],
    ['cancel', null, NO_PHOTOS],
    ['background', 'Sent.', { ...NO_PHOTOS, problem: { text: 'Sent. background' } }],
    ['background', null, { ...NO_PHOTOS, problem: 'left' }],
  ] as const)('ended by %s, says what it has to say: %s', async (why, ended, state) => {
    const w = world([found(['eggs'])])
    let go = () => {}
    const adding = w.photos.add('camera')
    w.hold = new Promise<void>((resolve) => (go = resolve))
    await tick()
    w.ended = ended
    w.photos[why]()
    expect(w.signals[0].aborted).toBe(true)
    go()
    await adding
    expect(w.state).toEqual(state)
    expect([w.disk.size, w.chosen.length]).toEqual([0, 0])
  })

  it('and Cancel later says nothing of a request that was answered', async () => {
    const w = world([found(['eggs'])])
    await w.photos.add('camera')
    w.ended = 'Sent.'
    w.photos.cancel()
    expect(w.state).toEqual(NO_PHOTOS)
  })
})

describe('the camera and the picker', () => {
  it.each([
    ['cancelled', [], null, []],
    ['denied', 'denied', 'denied', []],
    ['failed', new Error('no camera'), 'pick', ['pick-photo']],
  ] as const)('%s', async (_, picked, problem, errors) => {
    const w = world()
    w.picked = picked as never
    await w.photos.add('camera')
    expect(w.state).toEqual({ ...NO_PHOTOS, problem })
    expect(w.errors).toEqual(errors)
  })
})

describe('words', () => {
  const state = (s: Partial<PhotoState>): PhotoState => ({ ...NO_PHOTOS, read: true, ...s })
  it('ask, and claim nothing', () => {
    expect(foundInPhoto(NO_PHOTOS)).toBeNull()
    expect(foundInPhoto(state({ busy: 'reading' }))).toBeNull()
    expect(foundInPhoto(state({ sure: ['eggs'] }))).toBe('Is this right? Tap what is wrong. Add what is missing.')
    expect(foundInPhoto(state({ maybe: ['ham'] }))).toBe('Is this right? Add what is missing.')
    expect(foundInPhoto(state({}))).toMatch(/^No food was recognized\./)
  })
  it('are said with the names', () => {
    expect(foundInPhotoSpoken(NO_PHOTOS)).toBeNull()
    expect(foundInPhotoSpoken(state({ sure: ['eggs', 'milk'], maybe: ['ham'] }))).toBe('Is this right? Tap what is wrong. Add what is missing. Added: eggs, milk. Maybe: ham.')
    expect(foundInPhotoSpoken(state({}))).toMatch(/you have\.$/)
  })
  it('only the camera permission leads to Settings', () => {
    expect((['denied', 'pick', 'read', 'left', { text: 'x' }] as const).filter((p) => photoProblem(p).settings)).toEqual(['denied'])
    expect(photoProblem({ text: 'No credit left.' }).text).toBe('No credit left.')
  })
  it('name who looks at the photo, and that an ended request can cost something', () => {
    expect(lookingText('anthropic')).toBe('Claude is looking at your photo.')
    for (const why of ['cancel', 'background'] as const) expect(endedText(why)).toMatch(/may still be billed\.$/)
  })
})

describe('this build', () => {
  it('has nothing on the device that reads a photo, because Vision missed its gate, so "Photo" needs a provider', () => {
    expect(DEVICE_FACTS).toMatchObject({ vision: false, visionGate: false, appleImage: false })
    expect(ideaCapabilities({ ...DEVICE_FACTS, speech: true, vision: true }).photo).toBe('absent')
  })
})
