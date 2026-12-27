import { describe, expect, it } from 'vitest'
import { newPlaces } from './places'

/** 'b5 a7' : the rows in the order wanted, with the place each has now. */
const rows = (s: string) => s.split(' ').map((x) => ({ id: x[0], sort_order: Number(x.slice(1)) }))
const written = (s: string) => newPlaces(rows(s)).map((r) => `${r.id}${r.sort_order}`)

describe('newPlaces', () => {
  it('two rows trade places, whatever gaps the others have', () => {
    expect(written('b2 a0 c5 d9')).toEqual(['b0', 'a2'])
    expect(written('a0 b2 d9 c5')).toEqual(['d5', 'c9'])
  })

  it('writes nothing for the order it has, ties and gaps included', () => {
    expect(written('a0 b0 c4 d4')).toEqual([])
    expect(newPlaces([])).toEqual([])
  })

  it('a tie somewhere else stays', () => {
    expect(written('a0 b0 d3 c2')).toEqual(['d2', 'c3'])
  })

  it('tied rows: one row is written, and it may share the place of a row that its id puts it beside', () => {
    // b shares place 6 with d: b comes first by its id.
    expect(written('a0 c5 b5 d6')).toEqual(['b6'])
    expect(written('a4 c5 b5 d9')).toEqual(['b6'])
    expect(written('b0 a0 c1 d2 e3')).toEqual(['a1'])
    // a and c are tied too, but in their order already. Neither can follow b at place 0, so b goes below it.
    expect(written('b0 a0 c0')).toEqual(['b-1'])
  })

  it('a tie in the middle of a dense list is one row too', () => {
    expect(written('a0 b1 c2 e3 d3 f4')).toEqual(['d4'])
    expect(written('a0 c1 b1 d2 e3 f4')).toEqual(['b2'])
  })

  it('more rows only where the ids beside the tie leave no shared place: the shorter side', () => {
    // m cannot share place 2 with b, nor n place 0 with z: b makes room, and can share place 3 with c.
    expect(written('z0 n1 m1 b2 c3')).toEqual(['m2', 'b3'])
    expect(written('z0 n1 m1 b2 a3')).toEqual(['z-1', 'n0'])
  })

  it('a swap of a tied pair in a list of 40 with random ids: the order is right, and nearly always at most 2 rows', () => {
    let seed = 1
    const random = () => (seed = (seed * 48271) % 2147483647)
    let more = 0
    for (let run = 0; run < 500; run++) {
      const list = Array.from({ length: 40 }, (_, i) => ({ id: String(random()).padStart(10, '0'), sort_order: i < 20 ? i : i - 1 }))
      // The pair at place 19, in the order that it does not have now.
      if (list[19].id < list[20].id) [list[19], list[20]] = [list[20], list[19]]
      const changed = new Map(newPlaces(list).map((r) => [r.id, r.sort_order]))
      const after = list.map((r) => ({ id: r.id, sort_order: changed.get(r.id) ?? r.sort_order }))
      expect([...after].sort((a, b) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : 1))).toEqual(after)
      if (changed.size > 2) more++
    }
    expect(more).toBeLessThan(25)
  })

  it('all tied: every row but one gets a place', () => {
    expect(written('d0 c0 b0 a0')).toHaveLength(3)
  })
})
