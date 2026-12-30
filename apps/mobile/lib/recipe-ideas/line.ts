/**
 * The layout rule of the line "Suggested for tonight" above the Meals week (components/recipe-ideas/SuggestedLine.tsx).
 * No react-native import, so it runs under plain node.
 */

/** Side padding of the line, and the gap between its parts. */
export const LINE = { side: 10, gap: 8 } as const

/** A button: its padding, both sides, and its words at 15 pt semibold, with some to spare. */
const BUTTON_EDGE = 24
const PLAN_WORDS = 50
const MORE_WORDS = 80
/** The words of "Used up", which leftovers have as a third button. */
const USED_WORDS = 62
/** "More ideas" as three dots. */
const ICON_BUTTON = 44

/** The least room the dish keeps: about two words. */
const DISH = 140
/** The heading with a reason beside it. The longest one that must be read whole, "Check your food settings.", fits. */
const REASON = 320

export interface LineLayout {
  /** "More ideas" in words, or three dots where the words would push the dish away. */
  more: 'words' | 'icon'
  /** The reason beside the heading. VoiceOver reads it always, and the sheet shows it. */
  reason: boolean
  /** The buttons below the dish: very large text on a narrow screen. */
  stacked: boolean
}

/** For a line `width` wide with text `textScale` times its normal size. `usedUp`: the line has that button too. */
export function lineLayout(width: number, textScale: number, usedUp = false): LineLayout {
  const plan = BUTTON_EDGE + PLAN_WORDS * textScale
  const used = usedUp ? LINE.gap + BUTTON_EDGE + USED_WORDS * textScale : 0
  const room = (more: number) => width - 2 * LINE.side - 2 * LINE.gap - plan - used - more
  const words = room(BUTTON_EDGE + MORE_WORDS * textScale)
  if (words >= DISH * textScale) return { more: 'words', reason: words >= REASON * textScale, stacked: false }
  if (room(ICON_BUTTON) >= DISH * textScale) return { more: 'icon', reason: false, stacked: false }
  return { more: 'words', reason: false, stacked: true }
}
