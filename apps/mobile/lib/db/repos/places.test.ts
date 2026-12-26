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

  it('tied rows: one row is written where there is room beside them', () => {
    expect(written('a0 c5 b5 d6')).toEqual(['c1'])
    expect(written('a4 c5 b5 d9')).toEqual(['b6'])
    expect(written('b0 a0 c1 d2 e3')).toEqual(['b-1'])
    // a and c are tied too, but in their order already.
    expect(written('b0 a0 c0')).toEqual(['b-1'])
  })

  it('tied rows without room: the shorter side makes it', () => {
    expect(written('a0 b1 c2 e3 d3 f4')).toEqual(['d4', 'f5'])
    expect(written('a0 c1 b1 d2 e3 f4')).toEqual(['a-1', 'c0'])
  })

  it('all tied: every row but one gets a place', () => {
    expect(written('d0 c0 b0 a0')).toHaveLength(3)
  })
})
