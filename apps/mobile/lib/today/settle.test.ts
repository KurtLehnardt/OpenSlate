/** When the tiles of Today take no touch (docs/specs/today-screen.md 4). */
import { beforeEach, describe, expect, it } from 'vitest'
import { createSettle, MOVED_MS } from './settle'

const frame = { x: 0, y: 0, width: 332, height: 108 }
let time = 0
let settle = createSettle(() => time)

beforeEach(() => {
  time = 1000
  settle = createSettle(() => time)
})

/** Past the pause of the first drawing. */
function drawn() {
  settle.laidOut('dinner', frame)
  settle.laidOut('chores', { ...frame, y: 120 })
  time += MOVED_MS
}

describe('createSettle', () => {
  it('takes every touch while no tile has been laid out', () => {
    expect(settle.settling()).toBe(false)
  })

  it('takes none for half a second after a tile moved or changed its height', () => {
    drawn()
    for (const change of [{ height: 254 }, { y: 36 }, { x: 12 }, { width: 354 }]) {
      settle.laidOut('dinner', { ...frame, ...change })
      expect(settle.settling(), JSON.stringify(change)).toBe(true)
      time += MOVED_MS - 1
      expect(settle.settling()).toBe(true)
      time += 1
      expect(settle.settling()).toBe(false)
      settle.laidOut('dinner', frame)
      time += MOVED_MS
    }
  })

  it('starts nothing for a report of the same frame, or for less than a point', () => {
    drawn()
    settle.laidOut('dinner', { ...frame })
    settle.laidOut('chores', { ...frame, y: 120.4 })
    expect(settle.settling()).toBe(false)
  })

  it('keeps a frame for each tile', () => {
    drawn()
    settle.laidOut('groceries', frame)
    expect(settle.settling()).toBe(true)
  })
})
