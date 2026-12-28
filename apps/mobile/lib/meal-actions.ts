/**
 * The layout rule of the action cards under the Meals week
 * (components/meals/MealsActionBar.tsx). No react-native import, so it runs
 * under plain node.
 */

/** The row's side padding and the gap between two cards. */
export const ACTION_ROW = { side: 8, gap: 6 } as const

/** What a card takes beside its label: border and side padding, both sides. */
export const ACTION_CARD_EDGE = 6

/**
 * Room for "Recipes", the widest word of a label, at the card's 13pt: 50 in
 * semibold and 51 with iOS Bold Text, with some to spare. A word cannot wrap.
 */
const LONGEST_WORD = 54

/**
 * Cards side by side in a row `rowWidth` wide with text `textScale` times its
 * normal size: all four, or two by two where a quarter of the row cannot hold
 * the widest word.
 */
export function actionColumns(rowWidth: number, textScale: number): 4 | 2 {
  const card = (rowWidth - 2 * ACTION_ROW.side - 3 * ACTION_ROW.gap) / 4
  return card - ACTION_CARD_EDGE >= LONGEST_WORD * textScale ? 4 : 2
}
