/**
 * How wide a line of semibold or bold system text is, near enough to choose between a long and a short form before
 * anything is drawn (the date, the footer), and to guess how many lines a title takes until it has been measured.
 * Widths are shares of the font size, taken from the system font and rounded up.
 */
const CLASSES: readonly [chars: string, width: number][] = [
  [" .,:;'|", 0.26],
  ['!ijlI', 0.29],
  ['frt()[]{}-"/*', 0.4],
  ['1', 0.49],
  ['ELFJ', 0.6],
  ['mMwW%@', 0.92],
]
const DIGIT = 0.65
const LOWER = 0.57
const UPPER = 0.73
/** Letters outside ASCII are as wide as a capital; ideographs and emoji take a full square and a little more. */
const WIDE = 1.2

const widths = new Map<string, number>()
for (const [chars, width] of CLASSES) for (const char of chars) widths.set(char, width)

function charWidth(char: string): number {
  const known = widths.get(char)
  if (known !== undefined) return known
  if (char >= '0' && char <= '9') return DIGIT
  if (char >= 'a' && char <= 'z') return LOWER
  return (char.codePointAt(0) ?? 0) < 0x1100 ? UPPER : WIDE
}

export function textWidth(text: string, fontSize: number): number {
  let width = 0
  for (const char of text) width += charWidth(char)
  return width * fontSize
}

/** The first of `forms` (the longest first) that fits on one line; the last one when none does. */
export function firstThatFits(forms: readonly string[], fontSize: number, width: number): string {
  return forms.find((form) => textWidth(form, fontSize) <= width) ?? forms[forms.length - 1]
}

/** How many lines `text` wraps to, at most `max`. */
export function textLines(text: string, fontSize: number, width: number, max = Infinity): number {
  const space = textWidth(' ', fontSize)
  let lines = 1
  let used = 0
  for (const word of text.split(/\s+/)) {
    const w = textWidth(word, fontSize)
    if (used > 0 && used + space + w > width) {
      lines += 1
      used = 0
    }
    used += (used > 0 ? space : 0) + w
    // A word longer than the line is broken.
    if (used > width && width > 0) {
      lines += Math.ceil(used / width) - 1
      used = used % width
    }
  }
  return Math.min(lines, max)
}
