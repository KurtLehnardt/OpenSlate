import { describe, expect, it, vi } from 'vitest'
import { NO_TEXT_MESSAGE, RECOGNISE_FAILED_MESSAGE } from './photo-flow'
import { MAX_PHOTO_PAGES, boxAfterPages, createPhotoPages, unreadableMessage, wholeText, type AppliedPages, type PhotoPage } from './photo-pages'

/** Reads that the test ends by hand, so it can look at the moment in between. */
function makeSession(texts: Record<string, string | Error> = {}, keep?: () => boolean) {
  const discarded: string[] = []
  const reads: { uri: string; end: () => void }[] = []
  let reading = 0
  let most = 0
  const session = createPhotoPages({
    read: (uri) =>
      new Promise<string>((resolve, reject) => {
        most = Math.max(most, ++reading)
        reads.push({
          uri,
          end: () => {
            reading--
            const t = texts[uri] ?? `text of ${uri}`
            if (t instanceof Error) reject(t)
            else resolve(t)
          },
        })
      }),
    discard: (uri) => void discarded.push(uri),
    keep,
  })
  const endRead = async () => {
    reads[reads.length - 1].end()
    await new Promise((r) => setImmediate(r))
  }
  return { session, discarded, reads, endRead, most: () => most }
}

const pictures = (...uris: string[]) => uris.map((uri) => ({ uri }))
const states = (pages: readonly PhotoPage[]) => pages.map((p) => p.state)

describe('pictures that stay for a service', () => {
  it('are kept after reading while they are wanted, and removed once', async () => {
    let wanted = true
    const { session, discarded, endRead } = makeSession({ b: new Error('x') }, () => wanted)
    session.add(pictures('a', 'b', 'c', 'd'))
    const all = session.readWaiting()
    await endRead()
    await endRead()
    wanted = false
    await endRead()
    expect(session.get().map((p) => [p.state, p.uri])).toEqual([['read', 'a'], ['error', 'b'], ['read', null], ['reading', 'd']])
    expect(discarded).toEqual(['c'])
    // The page that is being read keeps its picture.
    session.discardRead()
    session.discardRead()
    expect(discarded).toEqual(['c', 'a', 'b'])
    expect(session.get().map((p) => p.text)).toEqual(['text of a', '', 'text of c', ''])
    await endRead()
    await all
    session.close()
    expect(discarded).toEqual(['c', 'a', 'b', 'd'])
  })

  it('are removed after reading when the app went to the background during it, and stay again the next time', async () => {
    const { session, discarded, endRead } = makeSession({}, () => true)
    session.add(pictures('a', 'b', 'c'))
    const all = session.readWaiting()
    await endRead()
    session.discardRead()
    // The reader needs the picture of "b" until it is done.
    expect(discarded).toEqual(['a'])
    await endRead()
    await endRead()
    await all
    expect(discarded).toEqual(['a', 'b', 'c'])
    expect(session.get().map((p) => [p.state, p.uri])).toEqual([['read', null], ['read', null], ['read', null]])

    session.add(pictures('d'))
    const next = session.readWaiting()
    await endRead()
    await next
    expect(session.get().at(-1)).toMatchObject({ state: 'read', uri: 'd' })
  })

  it('go with their page and with the screen', async () => {
    const { session, discarded, endRead } = makeSession({}, () => true)
    session.add(pictures('a', 'b'))
    const all = session.readWaiting()
    await endRead()
    await endRead()
    await all
    session.remove(session.get()[0].id)
    session.replace(session.get()[0].id, { uri: 'c' })
    expect(discarded).toEqual(['a', 'b'])
    session.close()
    expect(discarded).toEqual(['a', 'b', 'c'])
  })
})

describe('page session', () => {
  it('keeps the size of a picture with its page', () => {
    const { session } = makeSession()
    session.add([{ uri: 'a', width: 3000, height: 4000 }, { uri: 'b' }])
    session.replace(session.get()[1].id, { uri: 'c', width: 20_000, height: 20_000 })
    expect(session.get()).toMatchObject([{ uri: 'a', width: 3000, height: 4000 }, { uri: 'c', width: 20_000, height: 20_000 }])
  })

  it('reads the pages in order, one at a time, and removes each picture as soon as it is read', async () => {
    const { session, discarded, reads, endRead, most } = makeSession()
    session.add(pictures('a', 'b'))
    session.add(pictures('c'))
    const all = session.readWaiting()
    expect(states(session.get())).toEqual(['reading', 'waiting', 'waiting'])
    expect(discarded).toEqual([])
    await endRead()
    expect(discarded).toEqual(['a'])
    expect(states(session.get())).toEqual(['read', 'reading', 'waiting'])
    await endRead()
    await endRead()
    await all
    expect(reads.map((r) => r.uri)).toEqual(['a', 'b', 'c'])
    expect(most()).toBe(1)
    expect(session.get().map((p) => [p.state, p.uri, p.text])).toEqual([
      ['read', null, 'text of a'],
      ['read', null, 'text of b'],
      ['read', null, 'text of c'],
    ])
    expect(discarded).toEqual(['a', 'b', 'c'])
  })

  it('does not start a second reader', async () => {
    const { session, reads, endRead } = makeSession()
    session.add(pictures('a', 'b'))
    const first = session.readWaiting()
    const second = session.readWaiting()
    expect(reads.map((r) => r.uri)).toEqual(['a'])
    await second
    await endRead()
    await endRead()
    await first
    session.add(pictures('c'))
    const again = session.readWaiting()
    expect(reads.map((r) => r.uri)).toEqual(['a', 'b', 'c'])
    await endRead()
    await again
  })

  it('goes on with the next page when the one being read is taken out', async () => {
    const { session, reads, endRead, discarded } = makeSession()
    session.add(pictures('a', 'b'))
    const all = session.readWaiting()
    session.remove(session.get()[0].id)
    await endRead()
    expect(reads.map((r) => r.uri)).toEqual(['a', 'b'])
    await endRead()
    await all
    expect(session.get().map((p) => p.text)).toEqual(['text of b'])
    expect(discarded).toEqual(['a', 'b'])
  })

  it('keeps the other pages when one cannot be read, and removes its picture too', async () => {
    const { session, discarded, endRead } = makeSession({ b: new Error('vision failed'), c: '  \n' })
    session.add(pictures('a', 'b', 'c', 'd'))
    const all = session.readWaiting()
    for (let i = 0; i < 4; i++) await endRead()
    await all
    expect(states(session.get())).toEqual(['read', 'error', 'empty', 'read'])
    expect(discarded).toEqual(['a', 'b', 'c', 'd'])
  })

  it('removes the picture of a page that is taken out, and reads the rest', async () => {
    const { session, discarded, reads, endRead } = makeSession()
    session.add(pictures('a', 'b', 'c'))
    session.remove(session.get()[1].id)
    expect(discarded).toEqual(['b'])
    const all = session.readWaiting()
    await endRead()
    await endRead()
    await all
    expect(reads.map((r) => r.uri)).toEqual(['a', 'c'])
    expect(discarded).toEqual(['b', 'a', 'c'])
  })

  it('puts a new picture in the place of a page, under a new id', async () => {
    const { session, discarded, endRead } = makeSession({ b: new Error('x') })
    session.add(pictures('a', 'b', 'c'))
    const all = session.readWaiting()
    for (let i = 0; i < 3; i++) await endRead()
    await all
    const old = session.get()[1].id
    session.replace(old, { uri: 'b2' })
    expect(states(session.get())).toEqual(['read', 'waiting', 'read'])
    expect(session.get()[1].id).not.toBe(old)
    const again = session.readWaiting()
    await endRead()
    await again
    expect(session.get().map((p) => p.text)).toEqual(['text of a', 'text of b2', 'text of c'])
    expect(discarded).toEqual(['a', 'b', 'c', 'b2'])
  })

  it('removes the old picture when a waiting page is replaced, and a picture for a page that is gone', () => {
    const { session, discarded } = makeSession()
    session.add(pictures('a'))
    session.replace(session.get()[0].id, { uri: 'a2' })
    expect(discarded).toEqual(['a'])
    session.replace(999, { uri: 'x' })
    expect(discarded).toEqual(['a', 'x'])
    expect(session.get().map((p) => p.uri)).toEqual(['a2'])
  })

  it('takes no more than the limit and removes the rest', () => {
    const { session, discarded } = makeSession()
    const uris = Array.from({ length: MAX_PHOTO_PAGES + 2 }, (_, i) => `p${i}`)
    expect(session.add(pictures(...uris.slice(0, 2)))).toBe(0)
    expect(session.add(pictures(...uris.slice(2)))).toBe(2)
    expect(session.get()).toHaveLength(MAX_PHOTO_PAGES)
    expect(discarded).toEqual(uris.slice(MAX_PHOTO_PAGES))
  })

  it('removes every picture when the screen closes, also the one being read, and each only once', async () => {
    const { session, discarded, reads, endRead } = makeSession()
    session.add(pictures('a', 'b', 'c'))
    const all = session.readWaiting()
    await endRead()
    session.close()
    expect(discarded).toEqual(['a', 'b', 'c'])
    await endRead()
    await all
    expect(reads).toHaveLength(2)
    expect(discarded).toEqual(['a', 'b', 'c'])
    expect(session.get()).toEqual([])
    // A picker that answers after the screen closed.
    expect(session.add(pictures('late'))).toBe(1)
    expect(discarded).toEqual(['a', 'b', 'c', 'late'])
  })

  it('tells its listeners, with a new array each time', () => {
    const { session } = makeSession()
    const seen: unknown[] = []
    const stop = session.subscribe(() => seen.push(session.get()))
    session.add(pictures('a'))
    session.remove(session.get()[0].id)
    stop()
    session.add(pictures('b'))
    expect(seen).toHaveLength(2)
    expect(seen[0]).not.toBe(seen[1])
  })

  it('makes no network request', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const { session, endRead } = makeSession()
    session.add(pictures('a'))
    const all = session.readWaiting()
    await endRead()
    await all
    vi.unstubAllGlobals()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

const page = (id: number, state: PhotoPage['state'], text = ''): PhotoPage => ({ id, state, uri: null, text })

describe('pages that go to another screen', () => {
  it('keep their pictures, text and order, and only the new owner removes the pictures, once', async () => {
    const one = makeSession({}, () => true)
    one.session.add(pictures('a', 'b'))
    const all = one.session.readWaiting()
    await one.endRead()
    await one.endRead()
    await all
    const given = one.session.release()
    one.session.close()
    expect(one.session.add(pictures('late'))).toBe(1)
    expect(one.discarded).toEqual(['late'])

    const two = makeSession({}, () => true)
    two.session.adopt(given)
    expect(two.session.get()).toEqual(given)
    // New pages do not take the place of the old ones.
    two.session.add(pictures('c'))
    expect(new Set(two.session.get().map((p) => p.id)).size).toBe(3)
    two.session.discardRead()
    two.session.close()
    expect([...two.discarded].sort()).toEqual(['a', 'b', 'c'])
  })

  it('are removed when the new screen has closed already', async () => {
    const one = makeSession()
    one.session.add(pictures('a'))
    const two = makeSession()
    two.session.close()
    two.session.adopt(one.session.release())
    expect([two.session.get(), two.discarded]).toEqual([[], ['a']])
  })

  it('whose edges look like page numbers keep them in the whole text', () => {
    const page = (id: number, text: string): PhotoPage => ({ id, state: 'read', uri: null, text })
    const pages = [page(1, 'Dec 12\nConcert 6 PM\nGym\nBring a coat'), page(2, 'Dec 13\nGame 9 AM\nField 2\nBring water')]
    expect(boxAfterPages('', null, pages)).toMatchObject({ kind: 'set', dropped: ['Dec 12', 'Dec 13'] })
    expect(wholeText([...pages, { ...page(3, ''), state: 'empty' }])).toBe(pages.map((p) => p.text).join('\n\n'))
  })
})

describe('unreadableMessage', () => {
  it('names the pages by their place', () => {
    expect(unreadableMessage([page(1, 'read'), page(2, 'read')])).toBeNull()
    expect(unreadableMessage([page(7, 'read'), page(8, 'error'), page(9, 'read')])).toMatch(/^Page 2 could not be read/)
    expect(unreadableMessage([page(1, 'empty'), page(2, 'read'), page(3, 'error'), page(4, 'error')])).toMatch(/^Pages 1, 3 and 4 could not be read/)
  })

  it('says for a single photo what it always said', () => {
    expect(unreadableMessage([page(1, 'empty')])).toBe(NO_TEXT_MESSAGE)
    expect(unreadableMessage([page(1, 'error')])).toBe(RECOGNISE_FAILED_MESSAGE)
  })
})

describe('boxAfterPages', () => {
  const A = page(1, 'read', 'Soup\n\nIngredients\n2 lb tomatoes\n1 onion')
  const B = page(2, 'read', 'Method\n1. Chop the onion.\n2. Cook it.')
  const C = page(3, 'read', '3. Serve it hot.\n4. Freeze the rest.')
  const apply = (box: string, applied: AppliedPages | null, pages: PhotoPage[]) => {
    const change = boxAfterPages(box, applied, pages)
    if (change.kind !== 'set') throw new Error(change.kind)
    return change
  }

  it('fills an empty box with the pages in order', () => {
    expect(apply('', null, [A, B]).text).toBe(`${A.text}\n\n${B.text}`)
    expect(apply(' \n', null, [B, A]).text).toBe(`${B.text}\n\n${A.text}`)
  })

  it('leaves the box alone when no page changed, or only one that cannot be read', () => {
    const { text, applied } = apply('', null, [A])
    expect(boxAfterPages(text, applied, [A])).toEqual({ kind: 'none' })
    expect(boxAfterPages(text, applied, [A, page(2, 'error')])).toEqual({ kind: 'none' })
    expect(boxAfterPages('', null, [page(1, 'empty')])).toEqual({ kind: 'none' })
  })

  it('follows the pages while the text is not changed by hand', () => {
    const one = apply('', null, [A, B, C])
    const two = apply(one.text, one.applied, [A, C])
    expect(two.text).toBe(`${A.text}\n\n${C.text}`)
    const none = apply(two.text, two.applied, [])
    expect([none.text, none.applied]).toEqual(['', null])
  })

  it('adds a further page below corrected text and keeps the corrections', () => {
    const one = apply('', null, [A])
    const corrected = one.text.replace('2 lb', '3 lb')
    const two = apply(corrected, one.applied, [A, B])
    expect(two.text).toBe(`${corrected}\n\n${B.text}`)
    // The corrections still count as the person's own text afterwards.
    expect(boxAfterPages(two.text, two.applied, [A]).kind).toBe('ask')
    expect(apply(two.text, two.applied, [A, B, C]).text).toBe(`${corrected}\n\n${B.text}\n\n${C.text}`)
  })

  it('asks before it replaces typed or corrected text', () => {
    expect(boxAfterPages('my own recipe', null, [A])).toMatchObject({ kind: 'ask', text: A.text, applied: { text: A.text, ids: [1] } })
    const one = apply('', null, [A, C])
    // A page in the middle was photographed again.
    expect(boxAfterPages(`${one.text}!`, one.applied, [A, page(9, 'read', 'x'), C]).kind).toBe('ask')
  })

  it('keeps corrected text when the last page is removed', () => {
    const one = apply('', null, [A])
    expect(boxAfterPages(`${one.text}!`, one.applied, [])).toEqual({ kind: 'set', text: `${one.text}!`, applied: null, dropped: [] })
  })

  it('says which running heads were left out, and only new ones', () => {
    const head = (p: PhotoPage, n: number): PhotoPage => ({ ...p, text: `OLD SOUPS ${n}\n${p.text}` })
    const all = apply('', null, [head(A, 58), head(B, 59)])
    expect(all.text).toBe(`${A.text}\n\n${B.text}`)
    expect(all.dropped).toEqual(['OLD SOUPS 58', 'OLD SOUPS 59'])
    const one = apply('', null, [head(A, 58)])
    const more = apply(`${one.text}!`, one.applied, [head(A, 58), head(B, 59)])
    expect(more.dropped).toEqual(['OLD SOUPS 59'])
  })
})
