/**
 * Splits iCal text into content lines (RFC 5545 section 3.1). A long line is
 * folded by inserting a line break and one space or tab, so a line that starts
 * with a space or tab continues the previous one (the one fold character is
 * removed). CRLF, LF and a lone CR all end a line. A leading byte order mark and
 * blank lines are dropped.
 */
export function unfoldLines(text: string): string[] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const out: string[] = []
  let current: string[] | null = null
  const flush = () => {
    if (current !== null) out.push(current.length === 1 ? current[0] : current.join(''))
    current = null
  }
  let start = 0
  const n = src.length
  while (start <= n) {
    let end = start
    while (end < n) {
      const c = src.charCodeAt(end)
      if (c === 10 || c === 13) break
      end++
    }
    const line = src.slice(start, end)
    // CRLF counts as one line end.
    start = end + (src.charCodeAt(end) === 13 && src.charCodeAt(end + 1) === 10 ? 2 : 1)
    if (line === '') continue
    const first = line.charCodeAt(0)
    if ((first === 32 || first === 9) && current !== null) {
      ;(current as string[]).push(line.slice(1))
    } else {
      flush()
      current = [line]
    }
  }
  flush()
  return out
}
