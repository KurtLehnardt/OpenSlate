import { describe, expect, it } from 'vitest'
import { monthCellEvents, monthFitRows } from './calendar-layout'

/** The parts at extra large: day number 36, bar lane 26, chip 26, "+N" 21. */
const parts = { header: 36, lane: 26, item: 26, footer: 21 }

describe('monthFitRows', () => {
  it('rows share the height, and as many bar lanes as fit above "+N" are drawn', () => {
    expect(monthFitRows(580, 5, parts, 2, true, true)).toEqual({ rowHeight: 116, lanes: 2 })
    // 97pt: one lane and "+N", not two lanes.
    expect(monthFitRows(584, 6, parts, 2, true, true)).toEqual({ rowHeight: 97, lanes: 1 })
  })

  it('a row never gets so low that the day number, one event and "+N" do not fit', () => {
    expect(monthFitRows(300, 6, parts, 0, true, true)).toEqual({ rowHeight: 83, lanes: 0 })
    expect(monthFitRows(300, 6, parts, 2, true, true)).toEqual({ rowHeight: 83, lanes: 1 })
  })

  it('without filling (phones) a row takes what it needs, up to its share', () => {
    const dots = { header: 36, lane: 24, item: 10, footer: 21 }
    expect(monthFitRows(900, 5, dots, 1, false, false)).toEqual({ rowHeight: 91, lanes: 1 })
    expect(monthFitRows(400, 5, dots, 2, false, false)).toEqual({ rowHeight: 81, lanes: 1 })
  })

  it('before the grid is measured a row takes what it needs', () => {
    expect(monthFitRows(0, 5, parts, 1, true, true)).toEqual({ rowHeight: 36 + 26 + 3 * 26 + 21, lanes: 1 })
  })
})

describe('monthCellEvents', () => {
  it('shows every event and no "+N" when they all fit', () => {
    expect(monthCellEvents(80, parts, true, 3, 0)).toEqual({ shown: 3, more: 0 })
    expect(monthCellEvents(26, parts, true, 1, 0)).toEqual({ shown: 1, more: 0 })
    expect(monthCellEvents(0, parts, true, 0, 0)).toEqual({ shown: 0, more: 0 })
  })

  it('keeps room for "+N" and counts exactly what is left out', () => {
    // 60pt holds two chips, but then there is no room for "+N": one chip and "+2".
    expect(monthCellEvents(60, parts, true, 3, 0)).toEqual({ shown: 1, more: 2 })
    expect(monthCellEvents(80, parts, true, 7, 0)).toEqual({ shown: 2, more: 5 })
    expect(monthCellEvents(40, parts, true, 2, 0)).toEqual({ shown: 0, more: 2 })
  })

  it('never more than three chips', () => {
    expect(monthCellEvents(400, parts, true, 9, 0)).toEqual({ shown: 3, more: 6 })
  })

  it('a multi-day event without a bar is counted too', () => {
    expect(monthCellEvents(80, parts, true, 1, 1)).toEqual({ shown: 1, more: 1 })
    expect(monthCellEvents(0, parts, true, 0, 2)).toEqual({ shown: 0, more: 2 })
  })

  it('dots come in one row of up to three', () => {
    const dots = { item: 10, footer: 21 }
    expect(monthCellEvents(31, dots, false, 5, 0)).toEqual({ shown: 3, more: 2 })
    expect(monthCellEvents(10, dots, false, 2, 0)).toEqual({ shown: 2, more: 0 })
    // No room for dots above "+N": the number alone.
    expect(monthCellEvents(25, dots, false, 4, 0)).toEqual({ shown: 0, more: 4 })
  })
})
