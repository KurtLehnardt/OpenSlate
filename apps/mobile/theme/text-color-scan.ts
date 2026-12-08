/**
 * Static scan for Text and TextInput elements that would render with no color.
 *
 * React Native paints Text and TextInput black when no color resolves, which is
 * unreadable on a dark theme. A Text is fine when its style (an inline object or
 * a StyleSheet entry it references) sets `color`, or when it is nested inside a
 * Text that does. Pure string work, no React Native imports, so it runs in
 * vitest. Used by theme/text-color.test.ts.
 */

export interface TextSite {
  line: number
  tag: 'Text' | 'TextInput'
  reason: string
}

/** Index of the character that closes the bracket opened at `start`, skipping strings, templates and comments. */
export function matchClose(src: string, start: number): number {
  const open = src[start]
  const close = open === '{' ? '}' : open === '(' ? ')' : open === '[' ? ']' : ''
  if (!close) return -1
  let depth = 0
  for (let i = start; i < src.length; i++) {
    const c = src[i]
    if (c === '"' || c === "'" || c === '`') {
      const q = c
      i++
      while (i < src.length && src[i] !== q) {
        if (src[i] === '\\') i++
        else if (q === '`' && src[i] === '$' && src[i + 1] === '{') i = matchClose(src, i + 1)
        i++
      }
      continue
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++
      continue
    }
    if (c === '/' && src[i + 1] === '*') {
      i = src.indexOf('*/', i + 2)
      if (i < 0) return -1
      i++
      continue
    }
    if (c === '{' || c === '(' || c === '[') depth++
    else if (c === '}' || c === ')' || c === ']') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

const HAS_COLOR = /(^|[^\w])color\s*:|[{,]\s*color\s*[,}]/

/** Style names (per file) whose StyleSheet entry sets `color`, and every defined name. */
export function parseStyleKeys(src: string): { withColor: Set<string>; all: Set<string> } {
  const withColor = new Set<string>()
  const all = new Set<string>()
  const re = /StyleSheet\.create\(/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const open = m.index + m[0].length - 1
    const close = matchClose(src, open)
    if (close < 0) continue
    const body = src.slice(open + 1, close)
    // body is `{ key: {...}, key2: {...} }` (possibly a conditional / spread; best effort).
    const objStart = body.indexOf('{')
    if (objStart < 0) continue
    const objEnd = matchClose(body, objStart)
    const inner = body.slice(objStart + 1, objEnd < 0 ? undefined : objEnd)
    let i = 0
    while (i < inner.length) {
      const km = /([A-Za-z_$][\w$]*|'[^']+'|"[^"]+")\s*:\s*/y
      km.lastIndex = i
      // advance to the next top-level key
      const rest = inner.slice(i)
      const km2 = /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*([A-Za-z_$][\w$]*|'[^']+'|"[^"]+")\s*:\s*/.exec(rest)
      if (!km2) {
        const next = rest.search(/,\s*[A-Za-z_$'"]/)
        if (next < 0) break
        i += next + 1
        continue
      }
      const name = km2[1].replace(/^['"]|['"]$/g, '')
      const valStart = i + km2[0].length
      let valEnd: number
      if (inner[valStart] === '{') {
        valEnd = matchClose(inner, valStart)
        if (valEnd < 0) break
        const val = inner.slice(valStart, valEnd + 1)
        all.add(name)
        if (HAS_COLOR.test(val)) withColor.add(name)
        i = valEnd + 1
      } else {
        // not an object literal (a reference or call): skip to the next top-level comma
        let j = valStart
        while (j < inner.length && inner[j] !== ',') {
          if ('{(['.includes(inner[j])) j = matchClose(inner, j)
          j++
        }
        all.add(name)
        i = j + 1
      }
      void km
    }
  }
  return { withColor, all }
}

interface Tag {
  name: 'Text' | 'TextInput'
  closing: boolean
  selfClosing: boolean
  start: number
  attrs: string
}

function scanTags(src: string): Tag[] {
  const out: Tag[] = []
  const re = /(?<![\w.])<(\/?)(TextInput|Text)(?=[\s>/])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const name = m[2] as 'Text' | 'TextInput'
    if (m[1]) {
      out.push({ name, closing: true, selfClosing: false, start: m.index, attrs: '' })
      continue
    }
    // find the end of the opening tag: first `>` outside braces/strings
    let i = m.index + m[0].length
    while (i < src.length) {
      const c = src[i]
      if (c === '{') {
        i = matchClose(src, i)
        if (i < 0) break
      } else if (c === '"' || c === "'") {
        i = src.indexOf(c, i + 1)
        if (i < 0) break
      } else if (c === '>') break
      i++
    }
    if (i < 0 || i >= src.length) continue
    out.push({
      name,
      closing: false,
      selfClosing: src[i - 1] === '/',
      start: m.index,
      attrs: src.slice(m.index + m[0].length, i),
    })
    re.lastIndex = i
  }
  return out
}

function styleAttr(attrs: string): string | null {
  const m = /(^|\s)style\s*=\s*/.exec(attrs)
  if (!m) return null
  const at = m.index + m[0].length
  if (attrs[at] === '{') {
    const end = matchClose(attrs, at)
    return attrs.slice(at + 1, end < 0 ? undefined : end)
  }
  return attrs.slice(at)
}

/** Whether a style expression resolves a color. `null` = cannot tell (style passed in from elsewhere). */
function expressionHasColor(
  expr: string,
  styleKeys: { withColor: Set<string>; all: Set<string> },
  src: string,
  depth = 0,
): boolean | null {
  if (HAS_COLOR.test(expr)) return true
  // A local variable holding a style (`const field = [styles.input, { color }]`): look at its initializer.
  if (depth < 2) {
    for (const id of expr.matchAll(/(?<![\w.$])([A-Za-z_$][\w$]*)(?![\w$.(:])/g)) {
      const name = id[1]
      if (['true', 'false', 'null', 'undefined'].includes(name)) continue
      const def = new RegExp(`\\b(?:const|let)\\s+${name}\\s*(?::[^=]+)?=\\s*`).exec(src)
      if (!def) continue
      const at = def.index + def[0].length
      const end = '{[('.includes(src[at]) ? matchClose(src, at) : src.indexOf('\n', at)
      if (end < 0) continue
      if (expressionHasColor(src.slice(at, end + 1), styleKeys, src, depth + 1) === true) return true
    }
  }
  const refs = [...expr.matchAll(/\b[A-Za-z_$][\w$]*\.([A-Za-z_$][\w$]*)\b/g)].map((r) => r[1])
  if (refs.some((r) => styleKeys.withColor.has(r))) return true
  // `style={style}` / `style={props.style}`: a style handed in by the caller.
  const looksLocal = refs.some((r) => styleKeys.all.has(r))
  return looksLocal ? false : null
}

export function findColorlessText(src: string): { sites: TextSite[]; unresolved: TextSite[] } {
  const styleKeys = parseStyleKeys(src)
  const tags = scanTags(src)
  const lineOf = (idx: number) => src.slice(0, idx).split('\n').length
  const sites: TextSite[] = []
  const unresolved: TextSite[] = []
  const stack: boolean[] = [] // open <Text> elements: does each resolve a color?

  for (const t of tags) {
    if (t.closing) {
      if (t.name === 'Text') stack.pop()
      continue
    }
    const expr = styleAttr(t.attrs)
    // `color=...` is not a Text prop, but spreading props could carry a style: treat spreads as unresolved.
    const spread = /\{\s*\.\.\./.test(t.attrs)
    let has: boolean | null = expr === null ? false : expressionHasColor(expr, styleKeys, src)
    if (has === false && spread) has = null
    const inherited = t.name === 'Text' && stack.some(Boolean)
    if (!has && !inherited) {
      const site: TextSite = {
        line: lineOf(t.start),
        tag: t.name,
        reason: expr === null ? 'no style prop' : has === null ? 'style comes from outside the file' : 'style has no color',
      }
      ;(has === null ? unresolved : sites).push(site)
    }
    if (t.name === 'Text' && !t.selfClosing) stack.push(has !== false || inherited)
  }
  return { sites, unresolved }
}
