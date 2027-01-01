/** Long text in pieces that an old iPad can draw: one very high text can stay blank there. Pure. */

const MAX_BLOCK_CHARS = 600
const MAX_BLOCK_LINES = 15

/** Where the next block ends: after a line, else after a space, else at the limit, but not inside a character. */
function endOfBlock(text: string, from: number): number {
  let end = from
  for (let lines = 0; lines < MAX_BLOCK_LINES; lines++) {
    const lineEnd = text.indexOf('\n', end)
    const next = lineEnd < 0 ? text.length : lineEnd + 1
    if (next - from > MAX_BLOCK_CHARS) break
    end = next
    if (end === text.length) break
  }
  if (end > from) return end
  const limit = from + MAX_BLOCK_CHARS
  const space = text.lastIndexOf(' ', limit - 1)
  if (space > from) return space + 1
  return /[\ud800-\udbff]/.test(text[limit - 1]) ? limit - 1 : limit
}

/** The blocks of a text, in order. Joined without anything between them they are exactly the text. */
export function textBlocks(text: string): string[] {
  const blocks: string[] = []
  for (let from = 0; from < text.length; ) {
    const end = endOfBlock(text, from)
    blocks.push(text.slice(from, end))
    from = end
  }
  return blocks
}
