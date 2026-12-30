import { describe, expect, it } from 'vitest'
import { lineLayout } from './line'

describe('lineLayout', () => {
  it('the wall has the reason and both buttons in words', () => {
    expect(lineLayout(896, 1)).toEqual({ more: 'words', reason: true, stacked: false })
    expect(lineLayout(736, 1)).toEqual({ more: 'words', reason: true, stacked: false })
  })

  it('a phone keeps one row, with dots for "More ideas" where the words would push the dish away', () => {
    expect(lineLayout(393, 1)).toEqual({ more: 'words', reason: false, stacked: false })
    expect(lineLayout(320, 1)).toEqual({ more: 'icon', reason: false, stacked: false })
    // "Suggested for tonight · Check your food settings." is 305 pt wide at 13 pt.
    expect([530, 540].map((width) => lineLayout(width, 1).reason)).toEqual([false, true])
  })

  it('very large text on a small phone puts the buttons below the dish', () => {
    expect(lineLayout(320, 2)).toEqual({ more: 'words', reason: false, stacked: true })
    expect(lineLayout(896, 2).stacked).toBe(false)
  })
})

describe('lineLayout with "Used up"', () => {
  it('the wall keeps words and the reason beside the third button, a phone gives up the words first', () => {
    expect(lineLayout(896, 1, true)).toEqual({ more: 'words', reason: true, stacked: false })
    expect(lineLayout(393, 1, true)).toEqual({ more: 'icon', reason: false, stacked: false })
    expect(lineLayout(320, 1, true)).toEqual({ more: 'words', reason: false, stacked: true })
  })
})
